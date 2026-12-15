// @ts-check
/** Fixed-window rate limits (§6.4): CAS counters keyed by bucket/principal/window. */
import { hashOf } from '../domain/canonical.js';
import { TxnConflictError } from './errors.js';

/**
 * @param {any} store
 * @param {{bucket:string, principal:string, limit:number, windowMs:number, now:number}} o
 * @returns {Promise<{allowed:boolean, remaining:number}>}
 */
export async function hit(store, { bucket, principal, limit, windowMs, now }) {
  const window = Math.floor(now / windowMs);
  const key = `rl:${bucket}:${hashOf(principal).slice(0, 20)}:${window}`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = await store.get('ratelimit', key);
    const count = cur ? cur.count : 0;
    if (count >= limit) return { allowed: false, remaining: 0 };
    try {
      await store.transact([
        {
          op: 'set',
          entity: 'ratelimit',
          key,
          value: { version: (cur?.version ?? 0) + 1, count: count + 1, expiresAt: (window + 1) * windowMs },
          ttlSeconds: Math.ceil((2 * windowMs) / 1000),
          cond: cur ? [{ attr: 'version', op: 'equalTo', value: cur.version }] : [{ attr: 'version', op: 'notExists' }],
        },
      ]);
      return { allowed: true, remaining: limit - count - 1 };
    } catch (err) {
      if (!(err instanceof TxnConflictError)) throw err;
    }
  }
  return { allowed: false, remaining: 0 }; // fail closed under contention
}
