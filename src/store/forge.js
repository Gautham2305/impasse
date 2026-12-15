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
export function isConditionFailure(err) {
  const code = String(err?.code ?? '');
  const status = err?.responseDetails?.status;
  return /CONDITION|CONFLICT|PRECONDITION|TRANSACTION_CANCEL/i.test(code) || status === 409 || status === 412;
}

/** @param {string} entity @param {string} attr */
function indexFor(entity, attr) {
  const def = /** @type {any} */ (ENTITIES)[entity];
  const idx = def?.indexes.find((/** @type {string[]} */ i) => i[1] === attr);
  if (!idx) throw new Error(`no index on ${entity}.${attr}`);
  return idx[0];
}

export function createForgeStore({ log = (/** @type {any} */ _x) => {} } = {}) {
  return {
    kind: 'forge',
    /** @param {string} entity @param {string} key */
    async get(entity, key) {
      const v = await kvs.entity(entity).get(key);
      return v === null ? undefined : v;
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
          const bytes = sizeOf(op.value);
          if (bytes > LIMITS.forgeObjectBytes) throw new StoreLimitError(`${op.entity} record is ${bytes} bytes`);
          total += bytes;
          const ttl = /** @type {any} */ (op).ttlSeconds;
          t = t.set(op.key, op.value, entity, ttl ? { ttl: { unit: 'SECONDS', value: ttl } } : undefined);
        } else if (op.op === 'delete') t = t.delete(op.key, entity);
        else t = t.check(op.key, entity);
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
      return res.results.map((/** @type {any} */ r) => ({ key: r.key, value: r.value }));
    },
    /** @param {string} key @param {string} value */
    setSecret: (key, value) => kvs.setSecret(key, value),
    /** @param {string} key */
    getSecret: async (key) => /** @type {string|undefined} */ (await kvs.getSecret(key)),
    /** @param {string} key */
    deleteSecret: (key) => kvs.deleteSecret(key),
  };
}
