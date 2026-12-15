// @ts-check
/**
 * DEVELOPMENT-ONLY spike harness (blueprint §14.2: S1, S9; A7 evidence).
 *
 * Invoked through a STATIC web trigger, so it returns only fixed outputs and
 * keeps the app Runs-on-Atlassian eligible. Results are written to the
 * function log as one JSON line per check: ids, codes, sizes, timings only.
 * Read them with `forge logs -e development`.
 *
 * Gates (both required, fail closed):
 *  - env IMPASSE_DEV_HARNESS === '1' (set only in development);
 *  - header x-impasse-harness equals env IMPASSE_HARNESS_KEY (encrypted variable).
 * The module is omitted from production manifests (tools/gen-manifest.mjs).
 *
 * Every key it writes is under settings/job `spike:<run>:*` and is deleted at the end.
 */
import { kvs, Filter, FilterConditions, WhereConditions } from '@forge/kvs';
import { generateKeyPairSync, sign, verify, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { createForgeStore, isConditionFailure, encode } from '../store/forge.js';
import { ensureKeyring, signHash, verifySignature } from '../services/keyring.js';

const out = (/** @type {Record<string, unknown>} */ o) => console.log(JSON.stringify({ harness: true, ...o }));

/** Shape of an error, without message bodies that might echo data. */
const shape = (/** @type {any} */ e) => e && ({
  name: e.name,
  code: e.code,
  status: e.responseDetails?.status ?? e.status,
  messageHash: createHash('sha256').update(String(e.message ?? '')).digest('hex').slice(0, 12),
  messageHead: String(e.message ?? '').slice(0, 120),
});

const cond = (attr, c) => ({ entityName: 'settings', conditions: new Filter().and(attr, c) });

/** @param {any} request */
export function authorized(request, env = process.env) {
  if (env.IMPASSE_DEV_HARNESS !== '1' || !env.IMPASSE_HARNESS_KEY) return false;
  const got = Buffer.from(String(request?.headers?.['x-impasse-harness']?.[0] ?? ''));
  const want = Buffer.from(env.IMPASSE_HARNESS_KEY);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function timed(name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    out({ check: name, ok: true, ms: Date.now() - t0, ...r });
    return r;
  } catch (e) {
    out({ check: name, ok: false, ms: Date.now() - t0, error: shape(e) });
    return undefined;
  }
}

const tryExec = async (/** @type {any} */ t) => {
  try {
    await t.execute();
    return { committed: true };
  } catch (e) {
    return { committed: false, error: shape(e), classifiedAsCondition: isConditionFailure(e) };
  }
};

export async function s1(run) {
  const k = (s) => `spike:${run}:${s}`;
  const S = kvs.entity('settings');
  await timed('S1.create_notExists', async () => tryExec(kvs.transact().set(k('a'), { version: 1, d: 'x' }, cond('version', FilterConditions.notExists()))));
  await timed('S1.failed_equalTo_rolls_back_whole_txn', async () => {
    const r = await tryExec(kvs.transact()
      .set(k('b'), { version: 1, d: 'should-not-exist' }, { entityName: 'settings' })
      .set(k('a'), { version: 2, d: 'x' }, cond('version', FilterConditions.equalTo(99))));
    const b = await S.get(k('b'));
    return { ...r, sideWritePresent: b !== null && b !== undefined };
  });
  await timed('S1.notExists_on_existing_fails', async () => tryExec(kvs.transact().set(k('a'), { version: 5, d: 'x' }, cond('version', FilterConditions.notExists()))));
  await timed('S1.check_op_failure_rolls_back', async () => {
    const r = await tryExec(kvs.transact()
      .check(k('a'), cond('version', FilterConditions.equalTo(99)))
      .set(k('c'), { version: 1, d: 'should-not-exist' }, { entityName: 'settings' }));
    const c = await S.get(k('c'));
    return { ...r, sideWritePresent: c !== null && c !== undefined };
  });
  await timed('S1.equalTo_success_cas', async () => {
    const r = await tryExec(kvs.transact().set(k('a'), { version: 2, d: 'x' }, cond('version', FilterConditions.equalTo(1))));
    const a = await S.get(k('a'));
    return { ...r, versionAfter: a?.version };
  });
  for (const kib of [200, 230, 250]) {
    await timed(`S1.any_attr_${kib}KiB_in_txn`, async () => {
      const d = 'x'.repeat(kib * 1024);
      const r = await tryExec(kvs.transact().set(k(`big${kib}`), { version: 1, d }, { entityName: 'settings' }));
      const back = r.committed ? await S.get(k(`big${kib}`)) : null;
      return { ...r, serializedBytes: Buffer.byteLength(JSON.stringify({ version: 1, d })), readBackLength: back?.d?.length };
    });
  }
  await timed('S1.concurrent_cas_20', async () => {
    await kvs.transact().set(k('ctr'), { version: 1, d: 0 }, { entityName: 'settings' }).execute();
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      tryExec(kvs.transact().set(k('ctr'), { version: 2, d: i }, cond('version', FilterConditions.equalTo(1))))));
    const winners = results.filter((r) => r.committed).length;
    const codes = [...new Set(results.filter((r) => !r.committed).map((r) => `${r.error?.code}/${r.error?.status}/${r.classifiedAsCondition}`))];
    return { winners, losers: results.length - winners, loserShapes: codes };
  });
  await timed('S1.store_adapter_cas_via_TxnConflictError', async () => {
    const store = createForgeStore();
    await store.transact([{ op: 'set', entity: 'settings', key: k('st'), value: { version: 1 }, cond: [{ attr: 'version', op: 'notExists' }] }]);
    let conflict = null;
    try {
      await store.transact([{ op: 'set', entity: 'settings', key: k('st'), value: { version: 3 }, cond: [{ attr: 'version', op: 'equalTo', value: 2 }] }]);
    } catch (e) {
      conflict = /** @type {any} */ (e).name;
    }
    const v = await store.get('settings', k('st'));
    return { conflictErrorName: conflict, roundTripVersion: v?.version };
  });
  await timed('S1.index_query_visibility', async () => {
    const state = `SPIKE${run}`.slice(0, 40);
    await kvs.transact().set(k('job'), encode('job', { key: k('job'), state, jobVersion: 1, fence: 0, nextAt: Date.now() }), { entityName: 'job' }).execute();
    const q = async () => (await kvs.entity('job').query().index('state').where(WhereConditions.equalTo(state)).limit(10).getMany()).results.length;
    const immediate = await q();
    await new Promise((r) => setTimeout(r, 2000));
    const after2s = await q();
    await kvs.entity('job').delete(k('job'));
    return { immediate, after2s };
  });
  for (const s of ['a', 'b', 'c', 'ctr', 'st', 'big200', 'big230', 'big250']) await S.delete(k(s)).catch(() => {});
}

export async function s9(run) {
  await timed('S9.ed25519_node_crypto', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const msg = Buffer.from('impasse');
    const sig = sign(null, msg, privateKey);
    return { verifies: verify(null, msg, publicKey, sig), tamperedVerifies: verify(null, Buffer.from('impassf'), publicKey, sig) };
  });
  await timed('S9.secret_roundtrip', async () => {
    const key = `spike:${run}:secret`;
    const val = randomBytes(32).toString('base64');
    await kvs.setSecret(key, val);
    const back = await kvs.getSecret(key);
    await kvs.deleteSecret(key);
    const gone = await kvs.getSecret(key);
    return { equal: back === val, deletedReadsAs: gone === undefined ? 'undefined' : gone === null ? 'null' : 'other' };
  });
  await timed('S9.concurrent_keyring_init_5', async () => {
    const store = createForgeStore();
    const rings = await Promise.all(Array.from({ length: 5 }, () => ensureKeyring(store, { now: Date.now() })));
    const actives = [...new Set(rings.map((r) => r?.active))];
    const hash = createHash('sha256').update(`spike:${run}`).digest('hex');
    const s = await signHash(store, hash);
    const ok = await verifySignature(store, { ...s, contentHash: hash });
    const bad = await verifySignature(store, { ...s, contentHash: hash.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) });
    return { distinctActiveKids: actives.length, alg: s.alg, verifies: ok.ok, tamperedVerifies: bad.ok, tamperedReason: bad.reason };
  });
}

/** Static web trigger handler: returns only an outputKey. */
export async function devHarness(request) {
  if (!authorized(request)) return { outputKey: 'not-found' };
  const run = Date.now().toString(36);
  const which = String(request?.queryParameters?.spike?.[0] ?? 'all');
  out({ check: 'start', run, which, runtime: process.version, arch: process.arch });
  if (which === 'all' || which === 's1') await s1(run);
  if (which === 'all' || which === 's9') await s9(run);
  out({ check: 'end', run });
  return { outputKey: 'accepted' };
}
