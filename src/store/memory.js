// @ts-check
/**
 * In-memory Custom Entity Store double for tests.
 *
 * Models the documented semantics: all-or-nothing transactions of ≤ 25
 * operations, unique keys per transaction, per-operation conditions on typed
 * attributes (equalTo / notEqualTo / exists / notExists), strongly consistent
 * get, object and payload size limits. Index queries are served from the same
 * map (the real index is eventually consistent; decisions never read it).
 *
 * THIS IS NOT EVIDENCE OF FORGE GUARANTEES (A7). Live spike S1 and live test
 * L1 are the only evidence for real atomicity.
 */
import { ENTITIES, LIMITS, sizeOf } from './entities.js';
import { TxnConflictError, StoreLimitError } from './errors.js';

/**
 * @typedef {{attr:string, op:'equalTo'|'notEqualTo'|'exists'|'notExists', value?:unknown}} Cond
 * @typedef {{op:'set', entity:string, key:string, value:Record<string, unknown>, cond?:Cond[]}
 *   | {op:'delete', entity:string, key:string, cond?:Cond[]}
 *   | {op:'check', entity:string, key:string, cond:Cond[]}} TxnOp
 */

/** @param {string} entity @param {string} attr */
function assertTyped(entity, attr) {
  const def = /** @type {any} */ (ENTITIES)[entity];
  if (!def) throw new Error(`unknown entity ${entity}`);
  if (!def.attrs[attr]) throw new Error(`condition on untyped attribute ${entity}.${attr}`);
}

/** @param {string} entity @param {Record<string, unknown>} value */
function assertTypes(entity, value) {
  const def = /** @type {any} */ (ENTITIES)[entity];
  if (!def) throw new Error(`unknown entity ${entity}`);
  for (const [attr, type] of Object.entries(def.attrs)) {
    const v = /** @type {any} */ (value[attr]);
    if (v === undefined) continue;
    // Forge CE integers are 32-bit signed [D]; timestamps must be float.
    if (type === 'integer' && !(Number.isSafeInteger(v) && v >= -2147483648 && v <= 2147483647)) throw new Error(`${entity}.${attr} must be a 32-bit integer`);
    if (type === 'float' && !(typeof v === 'number' && Number.isFinite(v))) throw new Error(`${entity}.${attr} must be a number`);
    if (type === 'string' && v === '') throw new Error(`${entity}.${attr} must not be empty`);
    if (type === 'string' && typeof v !== 'string') throw new Error(`${entity}.${attr} must be a string`);
  }
}

/** @param {Record<string, unknown>|undefined} cur @param {Cond[]} conds */
function holds(cur, conds) {
  for (const c of conds) {
    const v = cur ? cur[c.attr] : undefined;
    switch (c.op) {
      case 'notExists':
        if (v !== undefined) return false;
        break;
      case 'exists':
        if (v === undefined) return false;
        break;
      case 'equalTo':
        if (v === undefined || v !== c.value) return false;
        break;
      case 'notEqualTo':
        if (v === undefined || v === c.value) return false;
        break;
      default:
        throw new Error(`unsupported condition ${/** @type {any} */ (c).op}`);
    }
  }
  return true;
}

export function createMemoryStore() {
  /** @type {Map<string, string>} */
  const data = new Map();
  const k = (/** @type {string} */ entity, /** @type {string} */ key) => `${entity}\u0000${key}`;
  const stats = { transactions: 0, conflicts: 0, gets: 0 };
  /** @type {Map<string, string>} */
  const secrets = new Map();
  /** @type {{beforeTransact?: (ops: TxnOp[]) => Promise<void>|void}} */
  const hooks = {};

  /** @param {string} entity @param {string} key */
  const read = (entity, key) => {
    const raw = data.get(k(entity, key));
    return raw === undefined ? undefined : JSON.parse(raw);
  };

  return {
    kind: 'memory',
    stats,
    hooks,
    /** @param {string} entity @param {string} key */
    async get(entity, key) {
      stats.gets++;
      await Promise.resolve();
      return read(entity, key);
    },
    /** @param {TxnOp[]} ops */
    async transact(ops) {
      if (hooks.beforeTransact) await hooks.beforeTransact(ops);
      await Promise.resolve();
      if (ops.length === 0) return;
      if (ops.length > LIMITS.forgeTxnOps) throw new StoreLimitError(`transaction has ${ops.length} operations (max ${LIMITS.forgeTxnOps})`);
      const keys = new Set();
      let total = 0;
      for (const op of ops) {
        if (op.key.length > LIMITS.forgeKeyChars) throw new StoreLimitError('key too long');
        // Conservative: a key string may appear once per transaction, across entities.
        if (keys.has(op.key)) throw new Error(`duplicate key in transaction: ${op.key}`);
        keys.add(op.key);
        for (const c of op.cond || []) assertTyped(op.entity, c.attr);
        if (op.op === 'check' && !(op.cond && op.cond.length)) throw new Error('check requires conditions');
        if (op.op === 'set') {
          assertTypes(op.entity, op.value);
          const bytes = sizeOf(op.value);
          if (bytes > LIMITS.forgeObjectBytes) throw new StoreLimitError(`${op.entity}/${op.key} is ${bytes} bytes`);
          total += bytes;
        }
      }
      if (total > LIMITS.forgeTxnBytes) throw new StoreLimitError(`transaction payload ${total} bytes`);
      stats.transactions++;
      for (const op of ops) {
        if (op.cond && op.cond.length && !holds(read(op.entity, op.key), op.cond)) {
          stats.conflicts++;
          throw new TxnConflictError(`condition failed on ${op.entity}/${op.key}`);
        }
      }
      for (const op of ops) {
        if (op.op === 'set') data.set(k(op.entity, op.key), JSON.stringify(op.value));
        else if (op.op === 'delete') data.delete(k(op.entity, op.key));
      }
    },
    /**
     * Listing query on one typed attribute (eventually consistent in Forge).
     * @param {string} entity @param {{attr:string, equals:unknown, limit?:number}} q
     */
    async query(entity, q) {
      await Promise.resolve();
      const prefix = `${entity}\u0000`;
      const out = [];
      for (const [key, raw] of [...data.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (!key.startsWith(prefix)) continue;
        const value = JSON.parse(raw);
        if (value[q.attr] === q.equals) out.push({ key: key.slice(prefix.length), value });
        if (q.limit && out.length >= q.limit) break;
      }
      return out;
    },
    /** One page of an entity's records whose key starts with `start`, in key order. @param {string} entity @param {string} start @param {string} [cursor] */
    async list(entity, start, cursor) {
      await Promise.resolve();
      const prefix = `${entity}\u0000`;
      const keys = [...data.keys()].filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length)).sort().filter((x) => x.startsWith(start)).filter((x) => cursor === undefined || x > cursor);
      const page = keys.slice(0, 5);
      return { rows: page.map((key) => ({ key, value: read(entity, key) })), cursor: keys.length > 5 ? page[4] : undefined };
    },
    /** kvs.setSecret / getSecret / deleteSecret equivalents. @param {string} key @param {string} value */
    async setSecret(key, value) {
      await Promise.resolve();
      secrets.set(key, value);
    },
    /** @param {string} key */
    async getSecret(key) {
      await Promise.resolve();
      return secrets.get(key);
    },
    /** @param {string} key */
    async deleteSecret(key) {
      await Promise.resolve();
      secrets.delete(key);
    },
    secretKeys: () => [...secrets.keys()],
    /** Raw dump for invariant checks in tests. @param {string} entity */
    dump(entity) {
      const prefix = `${entity}\u0000`;
      return [...data.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, raw]) => ({ key: key.slice(prefix.length), value: JSON.parse(raw) }));
    },
  };
}
