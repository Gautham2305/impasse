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
import { Queue } from '@forge/events';
import { generateKeyPairSync, sign, verify, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { createForgeStore, isConditionFailure, encode } from '../store/forge.js';
import { ensureKeyring, signHash, verifySignature } from '../services/keyring.js';
import { createOracle, staticBackend } from '../authz/oracle.js';
import { seedSample } from '../fixtures/seed.js';
import { propose, accept } from '../services/negotiation.js';
import { readHead } from '../store/ledger.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';
import { versionKey } from '../domain/ids.js';
import { recoveryChecks, negotiationChecks } from './harness-recovery.js';
import { privacyChecks } from './harness-privacy.js';
import { reportPersonalData } from '../adapters/privacy.js';
import { liveCommentCheck } from '../services/notify.js';
import { capacityTiming } from './harness-capacity.js';
import { searchDiagnosis, siteProjects, deptChange, l13Journey, l16Prepare, l16Verify, l16LockProbe, l16VerifyRefused, unfamiliarData, l5Race, l7Writeback, l11Fallback, s7Prepare, atlasPrepare } from './harness-live.js';
import { overlapChecks, performanceChecks } from './harness-scenarios.js';
import { inventory } from './harness-inventory.js';
import { refreshSources } from '../services/fingerprint.js';

const out = (/** @type {Record<string, unknown>} */ o) => console.log(JSON.stringify({ harness: true, ...o }));

/** Shape of an error, without message bodies that might echo data. */
const shape = (/** @type {any} */ e) => e && ({
  name: e.name,
  code: e.code,
  status: e.responseDetails?.status ?? e.status,
  messageHash: createHash('sha256').update(String(e.message ?? '')).digest('hex').slice(0, 12),
  messageHead: String(e.message ?? '').slice(0, 120),
});

const cond = (attr, c) => /** @type {any} */ ({ entityName: 'settings', conditions: new Filter().and(attr, c) });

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

/* ---------- L1: concurrent accepts through the real ledger code path ---------- */
// Atlas after resolution, so the Docs branch has 3 days of slack. Two kinds of
// agent additions each hold alone; any X together with any Y needs 4 > 3 days.
const L1_PREP = (/** @type {any} */ m) => {
  m.commitments.find((/** @type {any} */ c) => c.id === 'c:sample-legal:policy').value = 7;
  m.commitments.find((/** @type {any} */ c) => c.id === 'jl:sample-2').value = -2;
};
const L1_X = { op: 'add', commitment: { kind: 'DURATION', subject: { task: '10112' }, value: 7 } };
const L1_Y = { op: 'add', commitment: { kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10112:s' }, value: 2 } };
const L1_N = 20;

/** Store factory, replaceable in tests (one store per namespace). */
let makeStore = (/** @type {string} */ ns) => createForgeStore({ ns });
/** The project the developer named for throwaway test data. */
const TEST_PROJECT = 'PLAT';
/** Owned by the second test account since the two-client live test (21 Dec 2026). */
const SECOND_ACCOUNT_CID = 'a:01MAC7GR1ZGBYGXVKWB38HV7TM';
export const _l1 = { setStoreFactory: (/** @type {any} */ f) => { makeStore = f; }, prepare: (/** @type {string} */ ns) => l1Prepare(ns), accept: (/** @type {string} */ ns, /** @type {any} */ p) => l1Accept(l1Deps(ns), p), invariants: (/** @type {string} */ ns, /** @type {any[]} */ props, /** @type {any[]} */ codes) => l1Invariants(ns, props, codes) };

function l1Deps(/** @type {string} */ ns) {
  const store = makeStore(ns);
  const oracle = createOracle(staticBackend({}));
  return (/** @type {string} */ principal) => ({ store, oracle, principal, now: () => Date.now(), sleep: (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)) });
}

async function l1Prepare(/** @type {string} */ ns) {
  const deps = l1Deps(ns);
  await seedSample(deps('app'), { mutateModel: L1_PREP });
  const props = [];
  for (let i = 0; i < L1_N; i++) {
    const who = `agent-${i}`;
    const type = i % 2 ? 'Y' : 'X';
    const r = await propose(deps(who), who, { changes: [type === 'X' ? L1_X : L1_Y], channel: 'mcp' });
    props.push({ who, type, id: r.proposalId });
  }
  await deps('app').store.transact([{ op: 'set', entity: 'settings', key: 'l1:props', value: { version: 1, props } }]);
  return props;
}

/** Final-state invariants: one kind won, the other lost, ledger feasible, journal contiguous. */
async function l1Invariants(/** @type {string} */ ns, /** @type {any[]} */ props, /** @type {any[]} */ codes) {
  const deps = l1Deps(ns);
  const store = deps('app').store;
  const head = await readHead(store);
  const v = analyze(compile(head));
  let contiguous = true;
  for (let n = 1; n <= head.version; n++) if (!(await store.get('journal', `jrn:${versionKey(n)}`))) { contiguous = false; break; }
  const next = await store.get('journal', `jrn:${versionKey(head.version + 1)}`);
  const won = new Set(props.filter((_p, i) => codes[i] === 'OK').map((p) => p.type));
  const hist = codes.reduce((/** @type {any} */ a, c) => ((a[c] = (a[c] ?? 0) + 1), a), {});
  const accepted = codes.filter((c) => c === 'OK').length;
  const pass = won.size === 1 && accepted === L1_N / 2 && (hist.CONFLICTED ?? 0) === L1_N / 2 && v.feasibility === 'HOLDS' && contiguous && !next;
  return { pass, winningKind: [...won].join(''), accepted, codes: hist, headVersion: head.version, journalContiguous: contiguous, journalBeyondHead: !!next, ledgerFeasible: v.feasibility };
}

/** Accept, retrying only BUSY_RETRY (bounded), as a participant would. */
async function l1Accept(/** @type {(p:string)=>any} */ deps, /** @type {any} */ p) {
  for (let round = 0; round < 6; round++) {
    // BUSY_RETRY may be returned or thrown (ImpasseError); both mean "try again".
    const r = /** @type {any} */ (await accept(deps(p.who), p.who, { proposalId: p.id, channel: 'mcp' }).catch((/** @type {any} */ e) => ({ code: e?.code === 'BUSY_RETRY' ? 'BUSY_RETRY' : `THROW:${e?.code ?? e?.name}` })));
    if (r.code !== 'BUSY_RETRY') return { code: r.code, receiptId: r.receiptId ?? null, rounds: round + 1 };
    await new Promise((res) => setTimeout(res, 200 + Math.random() * 400));
  }
  return { code: 'BUSY_RETRY', receiptId: null, rounds: 6 };
}

/** One invocation: 20 accepts under Promise.all, then 20 duplicate accepts of one winner. */
async function l1(/** @type {string} */ run) {
  const ns = `l1${run}`;
  const t0 = Date.now();
  try {
    const props = await l1Prepare(ns);
    const deps = l1Deps(ns);
    const results = await Promise.all(props.map((p) => l1Accept(deps, p)));
    const inv = await l1Invariants(ns, props, results.map((r) => r.code));
    const wi = results.findIndex((r) => r.code === 'OK');
    const dup = wi < 0 ? [] : await Promise.all(Array.from({ length: L1_N }, () => accept(deps(props[wi].who), props[wi].who, { proposalId: props[wi].id }).catch((/** @type {any} */ e) => ({ code: e?.name }))));
    const sameReceipt = dup.length > 0 && dup.every((/** @type {any} */ d) => d.code === 'OK' && d.receiptId === results[wi].receiptId);
    const after = await l1Invariants(ns, props, results.map((r) => r.code));
    out({ check: 'l1_single_invocation', ok: inv.pass && sameReceipt && after.headVersion === inv.headVersion, ms: Date.now() - t0, ns, ...inv, maxRounds: Math.max(...results.map((r) => r.rounds)), duplicateAccepts: dup.length, duplicateSameReceipt: sameReceipt, headVersionUnchangedByDuplicates: after.headVersion === inv.headVersion });
  } catch (e) {
    out({ check: 'l1_single_invocation', ok: false, ms: Date.now() - t0, ns, error: shape(e) });
  }
}

/** Across invocations: prep, then one web-trigger invocation per accept, then check. */
async function l1x(/** @type {string} */ step, /** @type {string} */ run, /** @type {number} */ k) {
  const ns = `l1x${run}`;
  const t0 = Date.now();
  try {
    if (step === 'prep') {
      const props = await l1Prepare(ns);
      out({ check: 'l1x_prep', ok: true, ms: Date.now() - t0, ns, proposals: props.length });
    } else if (step === 'go') {
      const deps = l1Deps(ns);
      const { props } = await deps('app').store.get('settings', 'l1:props');
      const r = await l1Accept(deps, props[k]);
      out({ check: 'l1x_accept', ok: true, ms: Date.now() - t0, ns, k, kind: props[k].type, code: r.code, rounds: r.rounds });
    } else if (step === 'check') {
      const deps = l1Deps(ns);
      const { props } = await deps('app').store.get('settings', 'l1:props');
      const codes = [];
      for (const p of props) {
        const pr = await deps('app').store.get('proposal', p.id);
        codes.push(pr?.state === 'ACCEPTED' ? 'OK' : pr?.state === 'CONFLICTED' ? 'CONFLICTED' : pr?.state ?? 'MISSING');
      }
      const inv = await l1Invariants(ns, props, codes);
      out({ check: 'l1_across_invocations', ok: inv.pass, ms: Date.now() - t0, ns, ...inv });
    }
  } catch (e) {
    out({ check: `l1x_${step}`, ok: false, ms: Date.now() - t0, ns, error: shape(e) });
  }
}

/** Consumer for long harness steps. Pushed only by the gated web trigger; re-checks the env gate. */
export async function devHarnessWork(/** @type {any} */ event, /** @type {any} */ context) {
  if (process.env.IMPASSE_DEV_HARNESS !== '1') return;
  const which = String(event?.body?.which ?? '');
  const run = String(event?.body?.run ?? '');
  if (!/^[a-z0-9]{4,16}$/.test(run)) return;
  if (which === 'inv') {
    // Each installation has its own storage, so this reports the one that ran it.
    const installProduct = String(context?.installContext ?? '').split('::')[0];
    const installationId = String(context?.installation?.ari?.installationId ?? context?.installation ?? '').split('/').pop();
    const i = await inventory(createForgeStore({}));
    out({ check: 'inventory', run, installProduct, installationId, ledger: i.ledger, keys: i.keys, counts: i.counts });
    for (const sc of i.scopes) out({ check: 'inventory_scope', run, ...sc });
    for (const p of i.proposals) out({ check: 'inventory_proposal', run, ...p });
    for (const r of i.receipts) out({ check: 'inventory_receipt', run, ...r });
    out({ check: 'inventory_end', run, installProduct });
  }
  // Re-read every source of an earlier live run's ledger: what is unreadable now, and did anything leave force?
  if (which === 'disc' && /^[a-z0-9]{6,40}$/.test(String(event?.body?.ns ?? ''))) {
    await timed('live_source_availability', async () => {
      const store = createForgeStore({ ns: event.body.ns });
      const before = await readHead(store);
      const r = await refreshSources({ store, now: () => Date.now(), sleep: (ms) => new Promise((res) => setTimeout(res, ms)) }, before.commitments.map((c) => c.id));
      const after = await readHead(store);
      const onPage = (/** @type {any} */ c) => (c.src ?? '').split(',').some((a) => a.startsWith('p:'));
      const gone = (/** @type {any} */ h) => h.commitments.filter((c) => c.status === 'SOURCE_DELETED').length;
      return {
        run, commitments: after.commitments.length, onPage: after.commitments.filter(onPage).length,
        unavailable: r.unavailable.length, unavailableOnPage: after.commitments.filter((c) => onPage(c) && r.unavailable.includes(c.id)).length,
        sourceDeletedBefore: gone(before), sourceDeletedAfter: gone(after),
      };
    });
  }
  if (which === 'l1') await l1(run);
  if (which === 'l1x-prep') await l1x('prep', run, 0);
  if (which === 'priv') await timed('live_privacy', () => privacyChecks(l1Deps(`priv${run}`), { report: reportPersonalData, site: createForgeStore({}) }));
  if (which === 'rec') await timed('live_recovery', () => recoveryChecks(makeStore(`rec${run}`), { sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }));
  if (which === 'neg') await timed('live_negotiation', () => negotiationChecks(l1Deps(`neg${run}`)));
  if (which === 'srch') await timed('live_search_diagnosis', () => searchDiagnosis(String(event?.body?.issue ?? '')));
  if (which === 'l2') {
    await timed('live_l2_control', () => overlapChecks(l1Deps(`l2c${run}`), { withS2: false }));
    await timed('live_l2_overlap', () => overlapChecks(l1Deps(`l2${run}`)));
  }
  if (which === 'l12') await timed('live_l12_performance', () => performanceChecks(l1Deps(`l12${run}`), { pauseMs: 65_000, phase: (p) => out({ check: 'live_l12_phase', run, ...p }) }));
  if (which === 'l5' || which === 'l7' || which === 'l11') {
    const fn = which === 'l5' ? l5Race : which === 'l7' ? l7Writeback : l11Fallback;
    const t0 = Date.now();
    const r = await fn(makeStore(`${which}${run}`), run, { projectKey: TEST_PROJECT });
    for (const s of r.steps) out({ check: `live_${which}_step`, run, ...s });
    out({ check: `live_${which}`, ms: Date.now() - t0, run, ok: r.ok, stepsRun: r.steps.length });
  }
  if (which === 'head') {
    // Read-only: the real ledger's version and latest journal entry types (no content).
    const store = createForgeStore({});
    const head = await readHead(store);
    const types = [];
    for (let n = Math.max(1, head.version - 7); n <= head.version; n++) types.push(`${n}:${(await store.get('journal', `jrn:${versionKey(n)}`))?.type ?? 'missing'}`);
    out({ check: 'live_ledger_head', run, version: head.version, at: new Date().toISOString(), latest: types });
  }
  if (which === 'atlas') {
    const store = createForgeStore({});
    // The second test account is the recorded owner of an earlier live test commitment.
    const b = (await store.get('commitment', SECOND_ACCOUNT_CID))?.owner?.accountId ?? null;
    const a = String(event?.body?.assignee ?? '');
    const r = await atlasPrepare(store, { take: String(event?.body?.ns ?? ''), mode: event?.body?.mode === 'ready' ? 'ready' : 'sources', projectKey: TEST_PROJECT, projects: event?.body?.projects ?? null, a, b: b && b !== a ? b : null });
    for (const s of r.steps) out({ check: 'live_atlas_step', run, ...s });
    const { steps, ...summary } = r;
    out({ check: 'live_atlas', run, stepsRun: steps.length, ...summary });
  }
  if (which === 'dchg') out({ check: 'live_dept_change', run, ...(await deptChange(createForgeStore({}), { take: String(event?.body?.ns ?? ''), days: Number(event?.body?.days), push: async (/** @type {string} */ key, delay = 0) => { await new Queue({ key: 'impasse-work' }).push({ body: { key }, ...(delay > 0 ? { delayInSeconds: Math.min(delay, 900) } : {}) }); } })) });
  if (which === 'proj') out({ check: 'live_projects', run, projects: await siteProjects() });
  if (which === 's7p') {
    const r = await s7Prepare(createForgeStore({}), run, { projectKey: TEST_PROJECT, restrictedKey: 'LEGAL-1', ...(event?.body?.ns === 'legal' ? { spaceName: 'Legal Restricted' } : {}) });
    for (const s of r.steps) out({ check: 'live_s7_prep_step', run, ...s });
    const { steps, ...summary } = r;
    out({ check: 'live_s7_prep', stepsRun: steps.length, ...summary });
  }
  if (which === 'l13' || which === 'l16p') {
    const t0 = Date.now();
    const r = which === 'l13'
      ? await l13Journey(makeStore(`l13${run}`), run, { projectKey: TEST_PROJECT })
      : await l16Prepare(createForgeStore({}), run, { projectKey: TEST_PROJECT, assignee: String(event?.body?.assignee ?? ''), push: async (key) => { await new Queue({ key: 'impasse-work' }).push({ body: { key } }); } });
    const name = which === 'l13' ? 'live_l13' : 'live_l16_prep';
    // One line per step (receipt exports on their own lines) keeps every log line small.
    for (const s of r.steps) {
      const { export: exp, ...rest } = s;
      out({ check: `${name}_step`, run, ...rest });
      if (exp) out({ check: `${name}_export`, run, step: s.step, export: exp });
    }
    const { steps, ...summary } = r;
    out({ check: name, ms: Date.now() - t0, stepsRun: steps.length, ...summary });
  }
  if (which === 'capt') await capacityTiming(out, run);
  if (which === 'ufam') await unfamiliarData(out, run);
  if (which === 'l16w') {
    const r = await l16LockProbe(run, { projectKey: TEST_PROJECT });
    for (const s of r.steps) out({ check: 'live_l16_lock_probe_step', run, ...s });
    const { steps, ...summary } = r;
    out({ check: 'live_l16_lock_probe', stepsRun: steps.length, ...summary });
  }
  if (which === 'l16r') {
    const r = await l16VerifyRefused(createForgeStore({}), { proposalId: String(event?.body?.proposalId ?? ''), issueKey: String(event?.body?.issue ?? ''), original: String(event?.body?.expected ?? '') });
    for (const s of r.steps) out({ check: 'live_l16_refused_step', run, ...s });
    out({ check: 'live_l16_refused', run, ok: r.ok, stepsRun: r.steps.length });
  }
  if (which === 'l16v') {
    const t0 = Date.now();
    const r = await l16Verify(createForgeStore({}), { proposalId: String(event?.body?.proposalId ?? ''), issueKey: String(event?.body?.issue ?? ''), expected: String(event?.body?.expected ?? '') });
    for (const s of r.steps) out({ check: 'live_l16_verify_step', run, ...s });
    out({ check: 'live_l16_verify', ms: Date.now() - t0, run, ok: r.ok, stepsRun: r.steps.length });
  }
  if (which === 'ntf') await timed('live_notify_comments', () => liveCommentCheck(makeStore(`ntf${run}`), run, /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(String(event?.body?.issue ?? '')) ? String(event.body.issue) : undefined));
}

/** Static web trigger handler: returns only an outputKey. */
export async function devHarness(request) {
  if (!authorized(request)) return { outputKey: 'not-found' };
  const q = (/** @type {string} */ n) => String(request?.queryParameters?.[n]?.[0] ?? '');
  const which = q('spike') || 'all';
  const run = /^[a-z0-9]{4,16}$/.test(q('run')) ? q('run') : Date.now().toString(36);
  out({ check: 'start', run, which, runtime: process.version, arch: process.arch });
  if (which === 'all' || which === 's1') await s1(run);
  if (which === 'all' || which === 's9') await s9(run);
  // Long steps run on a consumer (300 s); web-trigger functions keep the 25 s default.
  const issue = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(q('issue')) ? q('issue') : '';
  if (['disc', 'inv', 'l1', 'l1x-prep', 'rec', 'neg', 'ntf', 'srch', 'l13', 'l2', 'l5', 'l7', 'l11', 'l12', 's7p', 'head', 'proj', 'dchg', 'l16w', 'capt', 'ufam', 'priv'].includes(which)) await new Queue({ key: 'impasse-harness' }).push({ body: { which, run, issue, ns: q('ns'), days: q('days') } });
  if (which === 'l16v' || which === 'l16r') {
    const proposalId = /^prop:[0-9A-Z]{26}$/.test(q('prop')) ? q('prop') : '';
    const expected = /^\d{4}-\d{2}-\d{2}$/.test(q('expected')) ? q('expected') : '';
    await new Queue({ key: 'impasse-harness' }).push({ body: { which, run, issue, proposalId, expected } });
  }
  if (which === 'l16p' || which === 'atlas') {
    // The developer's account id comes in the POST body (never the URL) and is never logged.
    let assignee = '';
    /** @type {Record<string, string>|null} */
    let projects = null;
    try {
      const sent = JSON.parse(String(request?.body ?? '{}'));
      assignee = String(sent?.assignee ?? '');
      projects = sent?.projects && typeof sent.projects === 'object' ? sent.projects : null;
    } catch {
      assignee = '';
    }
    if (/^[0-9A-Za-z:_-]{10,128}$/.test(assignee)) await new Queue({ key: 'impasse-harness' }).push({ body: { which, run, assignee, projects, ns: q('ns'), mode: q('mode') } });
    else out({ check: which === 'atlas' ? 'live_atlas' : 'live_l16_prep', ok: false, run, error: 'NO_ASSIGNEE' });
  }
  if (which === 'l1x-go' || which === 'l1x-check') await l1x(which.slice(4), run, Math.max(0, Math.min(L1_N - 1, Number(q('k')) || 0)));
  out({ check: 'end', run });
  return { outputKey: 'accepted' };
}
