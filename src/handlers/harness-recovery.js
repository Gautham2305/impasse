// @ts-check
/**
 * DEVELOPMENT-ONLY live checks for jobs, budget and keys (L6, L10, L14, L15).
 * Run against an isolated store namespace; the same function runs locally on the
 * memory store in tests, but only the live run is evidence (A7).
 * No LLM call is made: the budget checks exercise reservation storage only.
 */
import { enqueue, claim, complete, fail } from '../store/jobs.js';
import { reserve, settle, sweepReservations, SWEEP_AFTER_MS, BUDGET_KEY } from '../store/budget.js';
import { ensureKeyring, rotateKey, KEYRING_KEY } from '../services/keyring.js';

const settled = async (/** @type {Promise<any>[]} */ ps) => (await Promise.allSettled(ps)).map((o) => (o.status === 'fulfilled' ? { ok: true, v: o.value } : { ok: false, code: o.reason?.code ?? o.reason?.name }));
const tally = (/** @type {any[]} */ rs) => rs.reduce((m, r) => ((m[r.ok ? 'OK' : r.code] = (m[r.ok ? 'OK' : r.code] ?? 0) + 1), m), /** @type {Record<string, number>} */ ({}));

/** @param {any} store @param {{sleep:(ms:number)=>Promise<void>}} o */
export async function recoveryChecks(store, { sleep }) {
  /** @type {Record<string, any>} */
  const r = {};

  // L6: the same job enqueued 5 times concurrently -> exactly one job.
  const enq = await settled(Array.from({ length: 5 }, () => enqueue(store, { key: 'dup:1', type: 'sync', payload: { issueId: '1' }, now: Date.now() })));
  r.l6 = { created: enq.filter((x) => x.ok && x.v.created).length, codes: tally(enq) };
  r.l6.pass = r.l6.created === 1;

  // Concurrent claims of one job -> one owner.
  await enqueue(store, { key: 'claim:1', type: 'sync', payload: {}, now: Date.now() });
  const cl = await settled(Array.from({ length: 6 }, () => claim(store, 'claim:1', { now: Date.now(), leaseMs: 60_000 })));
  r.claims = { owners: cl.filter((x) => x.ok && x.v).length, codes: tally(cl) };
  r.claims.pass = r.claims.owners === 1;

  // L15: expired lease is reclaimed with a higher fence; the late worker's commit fails atomically.
  await enqueue(store, { key: 'lease:1', type: 'sync', payload: {}, now: Date.now() });
  const w1 = /** @type {any} */ (await claim(store, 'lease:1', { now: Date.now(), leaseMs: 800 }));
  const early = await claim(store, 'lease:1', { now: Date.now(), leaseMs: 800 });
  await sleep(1200);
  const w2 = /** @type {any} */ (await claim(store, 'lease:1', { now: Date.now(), leaseMs: 60_000 }));
  const resultOp = (/** @type {string} */ v) => ({ op: 'set', entity: 'settings', key: 'lease-result', value: { version: 1, v } });
  const late = await complete(store, w1, [resultOp('stale')], { now: Date.now() }).then(() => 'COMMITTED', (e) => e?.code ?? e?.name);
  const afterLate = await store.get('settings', 'lease-result');
  await complete(store, w2, [resultOp('fresh')], { now: Date.now() });
  const lateFail = await fail(store, w1, { now: Date.now(), error: 'late' });
  const fin = await store.get('settings', 'lease-result');
  const job = await store.get('job', 'lease:1');
  r.l15 = { earlyReclaim: early ? 'GRANTED' : 'REFUSED', fences: [w1?.fence, w2?.fence], lateCommit: late, staleWritten: Boolean(afterLate), lateFailure: lateFail, final: fin?.v, jobState: job?.state };
  r.l15.pass = !early && w2?.fence === w1?.fence + 1 && late === 'FENCED' && !afterLate && lateFail === 'FENCED' && fin?.v === 'fresh' && job?.state === 'SUCCEEDED';

  // L10: 20 concurrent reservations against a $0.01 cap never exceed it.
  const cap = 10_000;
  const rs = await settled(Array.from({ length: 20 }, (_, i) => reserve(store, { worstMicros: 777, capMicros: cap, now: Date.now() + i, purpose: 'l10', enabled: true })));
  const b = await store.get('budget', BUDGET_KEY);
  const ok = rs.filter((x) => x.ok).length;
  r.l10 = { capMicros: cap, granted: ok, reservedMicros: b?.reservedMicros, spentMicros: b?.spentMicros, codes: tally(rs) };
  r.l10.pass = b.reservedMicros <= cap && b.reservedMicros === ok * 777 && ok <= Math.floor(cap / 777) && Object.keys(r.l10.codes).every((c) => ['OK', 'LLM_BUDGET_EXHAUSTED', 'BUSY_RETRY'].includes(c));

  // A3: settle and sweep racing on one reservation -> exactly one applies.
  const granted = rs.filter((x) => x.ok).map((x) => x.v.resId);
  const target = granted[0];
  const later = Date.now() + SWEEP_AFTER_MS + 1;
  const [s1, sw] = await Promise.all([settle(store, target, { actualMicros: 100, now: later, mode: 'SETTLED' }), sweepReservations(store, { now: later })]);
  const res = await store.get('budget_res', target);
  const b2 = await store.get('budget', BUDGET_KEY);
  r.settleSweep = { settleApplied: s1.applied, swept: sw, resState: res?.state, chargedMicros: res?.chargedMicros, spentMicros: b2?.spentMicros, reservedMicros: b2?.reservedMicros };
  // The sweep also settles every other open reservation (all older than the sweep horizon), so spent = all charges.
  r.settleSweep.pass = res && ['SETTLED', 'SWEPT'].includes(res.state) && (s1.applied ? res.state === 'SETTLED' : res.state === 'SWEPT') && b2.reservedMicros === 0
    && b2.spentMicros === (res.state === 'SETTLED' ? 100 + 777 * (granted.length - 1) : 777 * granted.length);

  // L14: concurrent key initialization -> one keyring, every caller sees the same active kid.
  const inits = await settled(Array.from({ length: 6 }, () => ensureKeyring(store, { now: Date.now() })));
  const ring = await store.get('settings', KEYRING_KEY);
  const kids = new Set(inits.filter((x) => x.ok).map((x) => x.v.active));
  // Concurrent rotations: versions stay contiguous; every listed key still present.
  const rots = await settled(Array.from({ length: 4 }, () => rotateKey(store, { now: Date.now() })));
  const ring2 = await store.get('settings', KEYRING_KEY);
  r.l14 = { initCodes: tally(inits), distinctActiveSeen: kids.size, ringVersion: ring?.version, rotationCodes: tally(rots), versionAfterRotations: ring2?.version, keysAfter: Object.keys(ring2?.keys ?? {}).length };
  r.l14.pass = inits.every((x) => x.ok) && kids.size === 1 && kids.has(ring.active) && ring.version === 1
    && ring2.version >= 2 && ring2.version <= 5 && Object.keys(ring2.keys).length === ring2.version && Boolean(ring2.keys[ring2.active]);

  r.pass = [r.l6, r.claims, r.l15, r.l10, r.settleSweep, r.l14].every((x) => x.pass);
  return r;
}

import { seedSample } from '../fixtures/seed.js';
import { propose, approvalView, approve } from '../services/negotiation.js';
import { applyUpdates } from '../services/sync.js';
import { readHead } from '../store/ledger.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';
import { getReceipt } from '../services/receiptview.js';

const RESOLVE = [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }];

/**
 * L4 (stale approval) and the ledger part of the A1 journey: Atlas starts IMPOSSIBLE,
 * a resolution is approved by both owners after a material rebase, accepted, and HOLDS.
 * Sources here are the bundled sample, not live Jira/Confluence (that is L13).
 * @param {(principal:string)=>any} deps
 */
export async function negotiationChecks(deps) {
  /** @type {Record<string, any>} */
  const r = {};
  await seedSample(deps('app'));
  const before = analyze(compile(await readHead(deps('app').store))).feasibility;
  const view = (/** @type {string} */ who, /** @type {string} */ id) => approvalView(deps(who), who, id);

  // Non-material change elsewhere keeps an approval.
  const p0 = await propose(deps('sample-sales'), 'sample-sales', { changes: RESOLVE });
  const a0 = await view('sample-legal', p0.proposalId);
  await approve(deps('sample-legal'), 'sample-legal', { proposalId: p0.proposalId, bindingHash: a0.bindingHash, decision: 'approve' });
  await applyUpdates(deps('app'), [{ cid: 'j:777:due', commitment: { kind: 'DEADLINE', subject: { event: 'e:777:f' }, value: '2027-09-01', strength: 'HARD', status: 'CONFIRMED', src: 'i:777', owner: { accountId: 'x' } }, event: [{ id: 'e:777:s', kind: 'start', task: '777', label: 'x' }, { id: 'e:777:f', kind: 'finish', task: '777', label: 'x' }], fingerprint: 'f', sourceVersion: 1 }]);
  const a0b = await view('sample-legal', p0.proposalId);
  r.nonMaterialKept = a0b.bindingHash === a0.bindingHash;

  // Material change: Engineering estimate 12 -> 11 invalidates Legal's approval of p0.
  await applyUpdates(deps('app'), [{ cid: 'j:10101:est', value: 11, fingerprint: 'fp2', sourceVersion: 2 }]);
  const mv = await view('sample-marketing', p0.proposalId);
  const afterMkt = await approve(deps('sample-marketing'), 'sample-marketing', { proposalId: p0.proposalId, bindingHash: mv.bindingHash, decision: 'approve' });
  const staleTry = await approve(deps('sample-legal'), 'sample-legal', { proposalId: p0.proposalId, bindingHash: a0.bindingHash, decision: 'approve' });
  const a1 = await view('sample-legal', p0.proposalId);
  const final = await approve(deps('sample-legal'), 'sample-legal', { proposalId: p0.proposalId, bindingHash: a1.bindingHash, decision: 'approve' });
  const after = analyze(compile(await readHead(deps('app').store))).feasibility;
  const rc = final.receiptId ? /** @type {any} */ (await getReceipt(deps('sample-legal'), 'sample-legal', final.receiptId).catch((/** @type {any} */ e) => ({ error: e?.code ?? e?.name }))) : null;
  r.l4 = { stateAfterOtherApproval: afterMkt.state, staleApprovalCode: staleTry.code ?? staleTry.state, bindingChanged: a1.bindingHash !== a0.bindingHash, finalState: final.state, nonMaterialKept: r.nonMaterialKept };
  r.l4.pass = r.nonMaterialKept && afterMkt.state === 'PENDING_APPROVAL' && staleTry.code === 'BINDING_CHANGED' && r.l4.bindingChanged && final.state === 'ACCEPTED';
  r.journey = { before, after, receiptId: Boolean(final.receiptId), receiptValid: rc?.valid ?? null, receiptStatus: rc?.status ? { integrity: rc.status.integrity, math: rc.status.math, authorization: rc.status.authorization, freshness: rc.status.freshness, lifecycle: rc.status.lifecycle } : (rc?.error ?? null) };
  r.journey.pass = before === 'IMPOSSIBLE' && after === 'HOLDS' && r.journey.receiptId && r.journey.receiptValid === true;
  r.pass = r.l4.pass && r.journey.pass;
  return r;
}
