// @ts-check
/**
 * DEVELOPMENT-ONLY live checks on the bundled or a generated model (L2, L12),
 * run in an isolated store namespace on the real Forge store. The same functions
 * run locally on the memory store in tests; only the live run is evidence (A7).
 */
import { seedSample } from '../fixtures/seed.js';
import { propose, approvalView, approve, accept } from '../services/negotiation.js';
import { applyUpdates } from '../services/sync.js';
import { scopeStatus } from '../services/status.js';
import { readHead } from '../store/ledger.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';

const S2_DEADLINE = 'x:s2:eng-done';

/**
 * L2: two scopes share the Legal approval. A change proposed in scope 1 that
 * holds for scope 1 but breaks scope 2's commitment is rejected, naming it.
 * @param {(principal:string)=>any} deps
 * @param {{withS2?:boolean}} [o] without S2 the same proposal is the control
 */
export async function overlapChecks(deps, { withS2 = true } = {}) {
  await seedSample(deps('app'), { mutateModel: (m) => {
    m.commitments.find((/** @type {any} */ c) => c.id === 'c:sample-legal:policy').value = 7;
    m.commitments.find((/** @type {any} */ c) => c.id === 'jl:sample-2').value = -2;
  } });
  if (withS2) {
    // Scope 2's own promise on the shared event: Legal approval by its current earliest date.
    await applyUpdates(deps('app'), [{ cid: S2_DEADLINE, commitment: { kind: 'DEADLINE', subject: { event: 'e:10107:f' }, value: '2027-01-27', strength: 'HARD', status: 'CONFIRMED', owner: { accountId: 's2-owner' }, src: 'i:10107' }, fingerprint: 's2', sourceVersion: 1 }]);
    await deps('app').store.transact([{ op: 'set', entity: 'scope', key: 'scope:s2', value: { id: 'scope:s2', rev: 1, ownerId: 's2-owner', name: 'Compliance release', members: ['j:10101:start', 'j:10101:est', 'c:sample-legal:policy', S2_DEADLINE], definition: { projects: [], pages: [] }, lastReceiptHash: null } }]);
  }
  // Scope 1 relaxes its review from 7 to 9 days and pays for it by moving the launch.
  const p = await propose(deps('sample-sales'), 'sample-sales', { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 9 }, { op: 'edit', cid: 'j:10188:due', value: '2027-02-10' }] });
  let out;
  for (const who of /** @type {string[]} */ (p.requiredApprovers)) {
    const v = await approvalView(deps(who), who, p.proposalId);
    out = await approve(deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
  }
  const rec = await deps('app').store.get('proposal', /** @type {string} */ (p.proposalId));
  const head = await readHead(deps('app').store);
  const review = head.commitments.find((c) => c.id === 'c:sample-legal:policy')?.value;
  const named = JSON.stringify(rec.conflict ?? {}).includes(S2_DEADLINE) || JSON.stringify(out ?? {}).includes(S2_DEADLINE);
  const holds = analyze(compile(head)).feasibility === 'HOLDS';
  const pass = withS2
    ? rec.state === 'CONFLICTED' && named && review === 7 && holds
    : rec.state === 'ACCEPTED' && review === 9 && holds;
  return { pass, withS2, state: rec.state, namesScope2Commitment: named, review, approvers: p.requiredApprovers?.length };
}

/** Nearest-rank percentile. @param {number[]} xs @param {number} p */
export const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil((p / 100) * xs.length) - 1)];

/**
 * A connected plan of `n` issues: chains of 20 hanging off a common first issue,
 * each with a three-day estimate and a roomy deadline on its last issue.
 * @param {number} n
 */
export function scaleModel(n) {
  const events = [];
  const commitments = [];
  const add = (/** @type {string} */ id, /** @type {string} */ kind, /** @type {any} */ subject, /** @type {any} */ value, /** @type {string[]} */ tasks) =>
    commitments.push({ id, kind, subject, value, strength: 'HARD', status: 'CONFIRMED', owner: { accountId: 'scale-owner' }, src: tasks.map((t) => `i:${t}`).join(','), source: { type: 'jira-field', label: id } });
  for (let i = 0; i < n; i++) {
    const id = String(20000 + i);
    events.push({ id: `e:${id}:s`, label: `Issue ${id} starts`, kind: 'start', task: id }, { id: `e:${id}:f`, label: `Issue ${id}`, kind: 'finish', task: id });
    add(`j:${id}:est`, 'DURATION', { task: id }, 3, [id]);
    if (i > 0) {
      const prev = String(20000 + (i % 20 === 1 ? 0 : i - 1));
      add(`jl:${id}`, 'PRECEDENCE', { from: `e:${prev}:f`, to: `e:${id}:s` }, 0, [prev, id]);
    }
    if (i % 20 === 0 || i === n - 1) add(`j:${id}:due`, 'DEADLINE', { event: `e:${id}:f` }, '2027-12-31', [id]);
  }
  add('j:20000:start', 'RELEASE', { event: 'e:20000:s' }, '2027-01-04', ['20000']);
  return { events, commitments };
}

/**
 * L12: timings on the Forge runtime for a plan of `n` issues. Visibility is a
 * static double, so product permission calls are NOT included in these times.
 * @param {(principal:string)=>any} deps
 * @param {{n?:number, rounds?:number, clock?:()=>number, pauseMs?:number, phase?:(p:Record<string, unknown>)=>void}} [o]
 */
export async function performanceChecks(deps, { n = 200, rounds = 20, clock = () => Date.now(), pauseMs = 0, phase = (/** @type {Record<string, unknown>} */ _p) => {} } = {}) {
  // Forge meters reads and writes per minute, so measured phases can be spaced out.
  const pause = () => new Promise((r) => setTimeout(r, pauseMs));
  const app = deps('app');
  const m = scaleModel(n);
  const updates = m.commitments.map((c, i) => ({ cid: c.id, commitment: c, fingerprint: 'f', sourceVersion: 1, event: i === 0 ? m.events : [] }));
  const t0 = clock();
  for (let i = 0; i < updates.length; i += 17) await applyUpdates(app, updates.slice(i, i + 17));
  const seedMs = clock() - t0;
  phase({ step: 'seed', ms: seedMs });
  await pause();
  await app.store.transact([{ op: 'set', entity: 'scope', key: 'scope:scale', value: { id: 'scope:scale', rev: 1, ownerId: 'scale-owner', name: 'Scale', members: m.commitments.map((c) => c.id), definition: { projects: [], pages: [] }, lastReceiptHash: null } }]);
  const head = await readHead(app.store);
  const time = async (/** @type {number} */ k, /** @type {(i:number)=>Promise<any>} */ fn) => {
    const xs = [];
    for (let i = 0; i < k; i++) {
      const s = clock();
      await fn(i);
      xs.push(clock() - s);
    }
    return { n: k, p50: percentile(xs, 50), p95: percentile(xs, 95), max: Math.max(...xs) };
  };
  const analyzeMs = await time(rounds, async () => analyze(compile(head)));
  phase({ step: 'analyze', ...analyzeMs });
  const statusMs = await time(Math.min(rounds, 10), async () => scopeStatus(deps('scale-owner'), 'scale-owner', 'scope:scale'));
  phase({ step: 'scope status', ...statusMs });
  await pause();
  let accepted = 0;
  const acceptMs = await time(rounds, async (i) => {
    const who = `agent-${i}`;
    const p = await propose(deps(who), who, { changes: [{ op: 'add', commitment: { kind: 'DEADLINE', subject: { event: `e:${20001 + i}:f` }, value: '2027-12-30' } }], channel: 'mcp' });
    const r = await accept(deps(who), who, { proposalId: /** @type {string} */ (p.proposalId), channel: 'mcp' });
    if (r.code === 'OK') accepted++;
  });
  return {
    issues: n, commitments: head.commitments.length, seedMs, analyzeMs, scopeStatusMs: statusMs, proposeAndAcceptMs: acceptMs, accepted,
    targets: { analyzeP95: 3000, acceptP95: 2000 },
    pass: analyzeMs.p95 <= 3000 && acceptMs.p95 <= 2000 && accepted === rounds,
  };
}

