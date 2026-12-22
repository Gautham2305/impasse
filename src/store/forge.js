// @ts-check
/**
 * Live Custom Entity Store adapter (@forge/kvs). Same port as memory.js.
 *
 * The exact error code Forge returns for a failed transaction condition is not
 * documented; spike S1 records it in docs/VERIFICATION.md. Until then the
 * classifier below is conservative: only errors that look like condition
 * failures become TxnConflictError (retried); everything else propagates.
 */
import { kvs, Filter, FilterConditions, WhereConditions } from '@forge/kvs';
import { ENTITIES, LIMITS, sizeOf } from './entities.js';
import { TxnConflictError, StoreLimitError } from './errors.js';

/** @param {import('./memory.js').Cond[]} conds */
function toFilter(conds) {
  /** @type {any} */
  let f = new Filter();
  for (const c of conds) {
    const clause = c.op === 'equalTo' || c.op === 'notEqualTo' ? FilterConditions[c.op](/** @type {any} */ (c.value)) : FilterConditions[c.op]();
    f = f.and(c.attr, clause);
  }
  return f;
}

/** @param {any} err */
/**
 * Measured live (S1, 2026-12-15, dev site): a failed transaction condition, a
 * failed check op and a lost concurrent CAS all raise ForgeKvsError with
 * code CONDITIONAL_CHECK_FAILED and status 400. Status 400 alone is generic,
 * so only the exact code is a conflict; anything else propagates as an error.
 * Measured live (L1, 2026-12-16): concurrent transactions on the same keys
 * within one invocation can also fail with code TRANSACTION_CONFLICT. Every
 * Impasse write is guarded by a compare-and-swap (head version, record rev,
 * notExists), so retrying after reloading is safe whether or not the platform
 * applied anything: a re-run either commits once or finds its own result.
 * @param {any} err
 */
export function isConditionFailure(err) {
  return err?.code === 'CONDITIONAL_CHECK_FAILED' || err?.code === 'TRANSACTION_CONFLICT';
}

/** @param {string} entity @param {string} attr */
function indexFor(entity, attr) {
  const def = /** @type {any} */ (ENTITIES)[entity];
  if (!def?.indexes.includes(attr)) throw new Error(`no index on ${entity}.${attr}`);
  return attr; // simple index: its name is the attribute
}

/**
 * Stored shape: the declared typed attributes (for conditions and indexes)
 * plus the whole record in one `any` attribute `d`. Nothing relies on the
 * store keeping undeclared fields.
 * @param {string} entity @param {any} value
 */
export function encode(entity, value) {
  const def = /** @type {any} */ (ENTITIES)[entity];
  if (!def) throw new Error(`unknown entity ${entity}`);
  /** @type {Record<string, unknown>} */
  const out = { d: value };
  for (const attr of Object.keys(def.attrs)) if (value?.[attr] !== undefined && value[attr] !== null) out[attr] = value[attr];
  return out;
}

/** @param {any} stored */
export const decode = (stored) => (stored === null || stored === undefined ? undefined : stored.d);

/** Key isolation for live tests: every key gets `<ns>:` (CE keys allow only [a-zA-Z0-9:._ -#], measured 2026-12-16); index results are filtered to the namespace. */
export const nsKey = (/** @type {string|undefined} */ ns, /** @type {string} */ key) => (ns ? `${ns}:${key}` : key);
export const fromNsKey = (/** @type {string|undefined} */ ns, /** @type {string} */ key) => (ns ? (key.startsWith(`${ns}:`) ? key.slice(ns.length + 1) : null) : key);

/** @param {{log?: (x:any)=>void, ns?: string}} [opts] */
export function createForgeStore({ log = (/** @type {any} */ _x) => {}, ns = undefined } = {}) {
  if (ns !== undefined && !/^[a-z0-9]{1,40}$/.test(ns)) throw new Error('bad namespace');
  const k = (/** @type {string} */ key) => nsKey(ns, key);
  return {
    kind: 'forge',
    /** @param {string} entity @param {string} key */
    async get(entity, key) {
      return decode(await kvs.entity(entity).get(k(key)));
    },
    /**
     * Up to 25 records in one batch request, which Forge meters by total size
     * instead of per record. A key the batch does not return is read on its own,
     * so a missing record and a failed item are told apart there.
     * @param {string} entity @param {string[]} keys
     */
    async getMany(entity, keys) {
      if (keys.length === 0) return [];
      const res = await kvs.batchGet([...new Set(keys)].map((key) => ({ entityName: entity, key: k(key) })));
      const found = new Map((res.successfulKeys ?? []).map((/** @type {any} */ r) => [r.key, decode(r.value)]));
      return Promise.all(keys.map((key) => found.get(k(key)) ?? this.get(entity, key)));
    },
    /** @param {import('./memory.js').TxnOp[]} ops */
    async transact(ops) {
      if (ops.length === 0) return;
      if (ops.length > LIMITS.forgeTxnOps) throw new StoreLimitError(`transaction has ${ops.length} operations`);
      let total = 0;
      /** @type {any} */
      let t = kvs.transact();
      for (const op of ops) {
        const entity = { entityName: op.entity, ...(op.cond && op.cond.length ? { conditions: toFilter(op.cond) } : {}) };
        if (op.op === 'set') {
          const stored = encode(op.entity, op.value);
          const bytes = sizeOf(stored);
          if (bytes > LIMITS.forgeObjectBytes) throw new StoreLimitError(`${op.entity} record is ${bytes} bytes`);
          total += bytes;
          const ttl = /** @type {any} */ (op).ttlSeconds;
          t = t.set(k(op.key), stored, entity, ttl ? { ttl: { unit: 'SECONDS', value: ttl } } : undefined);
        } else if (op.op === 'delete') t = t.delete(k(op.key), entity);
        else t = t.check(k(op.key), entity);
      }
      if (total > LIMITS.forgeTxnBytes) throw new StoreLimitError(`transaction payload ${total} bytes`);
      try {
        await t.execute();
      } catch (err) {
        if (isConditionFailure(err)) {
          log({ event: 'txn_condition_failed', code: /** @type {any} */ (err).code, status: /** @type {any} */ (err).responseDetails?.status });
          throw new TxnConflictError('transaction condition failed');
        }
        throw err;
      }
    },
    /** @param {string} entity @param {{attr:string, equals:any, limit?:number}} q */
    async query(entity, q) {
      const res = await kvs
        .entity(entity)
        .query()
        .index(indexFor(entity, q.attr))
        .where(WhereConditions.equalTo(q.equals))
        .limit(Math.min(q.limit ?? 100, 100))
        .getMany();
      return res.results
        .map((/** @type {any} */ r) => ({ key: fromNsKey(ns, r.key), value: decode(r.value) }))
        .filter((/** @type {any} */ r) => r.key !== null);
    },
    /** One page of an entity's records whose key starts with `prefix`, by its built-in key index. @param {string} entity @param {string} prefix @param {string} [cursor] */
    async list(entity, prefix, cursor) {
      let q = kvs.entity(entity).query().index('by-key').where(WhereConditions.beginsWith(k(prefix))).limit(50);
      if (cursor) q = q.cursor(cursor);
      const res = await q.getMany();
      return {
        rows: res.results.map((/** @type {any} */ r) => ({ key: fromNsKey(ns, r.key), value: decode(r.value) })).filter((/** @type {any} */ r) => r.key !== null),
        cursor: res.nextCursor,
      };
    },
    /** @param {string} key @param {string} value */
    setSecret: (key, value) => kvs.setSecret(k(key), value),
    /** @param {string} key */
    getSecret: async (key) => /** @type {string|undefined} */ (await kvs.getSecret(k(key))),
    /** @param {string} key */
    deleteSecret: (key) => kvs.deleteSecret(k(key)),
  };
}
