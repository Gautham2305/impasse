// @ts-check
/**
 * DEVELOPMENT-ONLY live check of personal data reporting and erasure, in an isolated store
 * namespace. The people are the two accounts Atlassian publishes for this test (one active,
 * one closed). The site's own accounts are only reported and counted here, never erased.
 */
import { seedSample } from '../fixtures/seed.js';
import { propose, approvalView, approve } from '../services/negotiation.js';
import { applyUpdates } from '../services/sync.js';
import { getReceipt } from '../services/receiptview.js';
import { runPrivacyReport, storedAccounts } from '../services/privacy.js';
import { readHead } from '../store/ledger.js';
import { compile } from '../domain/compile.js';
import { analyze } from '../domain/solver.js';

export const ACTIVE = '5be24ad8b1653240376955d2';
export const CLOSED_TEST = '5be24ba3f91c106033269289';
const TEST = new Set([ACTIVE, CLOSED_TEST]);
const LEGAL = 'c:sample-legal:policy';
const OVERLAP = 'jl:sample-2';

/** @param {(principal:string)=>any} deps @param {{report:(a:any[])=>Promise<any[]>, site?:any}} o */
export async function privacyChecks(deps, { report, site }) {
  const d = deps('app');
  const store = d.store;
  const agree = async (/** @type {string} */ proposer, /** @type {any[]} */ changes, /** @type {string[]} */ people) => {
    const p = await propose(deps(proposer), proposer, { changes });
    let last = /** @type {any} */ (null);
    for (const who of people) {
      const v = await approvalView(deps(who), who, p.proposalId);
      last = await approve(deps(who), who, { proposalId: p.proposalId, bindingHash: v.bindingHash, decision: 'approve' });
    }
    return last?.receiptId;
  };
  const open = (/** @type {string} */ id) => getReceipt(deps(ACTIVE), ACTIVE, id).then((/** @type {any} */ r) => (r.valid ? 'VALID' : r.statusLine), (/** @type {any} */ e) => e?.code ?? e?.name);

  await seedSample(d);
  await applyUpdates(d, [{ cid: LEGAL, ownerId: CLOSED_TEST, fingerprint: 'fp:l', sourceVersion: 2 }, { cid: OVERLAP, ownerId: ACTIVE, fingerprint: 'fp:o', sourceVersion: 2 }]);
  await applyUpdates(d, [{ cid: 'j:777:due', commitment: { kind: 'DEADLINE', subject: { event: 'e:777:f' }, value: '2027-09-01', strength: 'NEGOTIABLE', flex: 5, cost: 1, status: 'CONFIRMED', src: 'i:777', owner: { accountId: ACTIVE } }, event: [{ id: 'e:777:s', kind: 'start', task: '777', label: 'x' }, { id: 'e:777:f', kind: 'finish', task: '777', label: 'x' }], fingerprint: 'f', sourceVersion: 1 }]);
  const shared = await agree(ACTIVE, [{ op: 'edit', cid: LEGAL, value: 7 }, { op: 'edit', cid: OVERLAP, value: -2 }], [CLOSED_TEST, ACTIVE]);
  const own = await agree(ACTIVE, [{ op: 'edit', cid: 'j:777:due', value: '2027-09-02' }], [ACTIVE]);
  const pending = await propose(deps(ACTIVE), ACTIVE, { changes: [{ op: 'edit', cid: LEGAL, value: 6 }] });
  const verdict = async () => analyze(compile(await readHead(store))).feasibility;
  const before = { shared: await open(shared), own: await open(own), verdict: await verdict() };

  /** @type {any[]} */
  let answers = [];
  const run = await runPrivacyReport({ ...d, reportPersonalData: async (/** @type {any[]} */ a) => (answers = await report(a.filter((x) => TEST.has(x.accountId)))) });
  const { holders } = await storedAccounts(d);
  const after = { shared: await open(shared), own: await open(own), verdict: await verdict(), pending: (await store.get('proposal', pending.proposalId)).state };
  // Jira still names the closed account: the ID must not come back, and nobody may approve for it.
  await applyUpdates(d, [{ cid: LEGAL, ownerId: CLOSED_TEST, fingerprint: 'fp:l2', sourceVersion: 3 }]);
  const owner = (await store.get('commitment', LEGAL)).owner?.accountId ?? null;
  const change = await propose(deps(ACTIVE), ACTIVE, { changes: [{ op: 'edit', cid: LEGAL, value: 5 }] }).then(() => 'PROPOSED', (/** @type {any} */ e) => e?.code);

  /** @type {any} */
  const r = { statuses: { active: answers.find((x) => x.accountId === ACTIVE)?.status ?? 'current', closed: answers.find((x) => x.accountId === CLOSED_TEST)?.status ?? 'current' }, run, before, after, closedIdLeft: holders.has(CLOSED_TEST), activeKept: holders.has(ACTIVE), ownerAfterResync: owner, changeWithoutOwner: change };
  r.pass = r.statuses.closed === 'closed' && r.statuses.active !== 'closed' && before.shared === 'VALID' && before.own === 'VALID' && after.shared === 'ERASED' && after.own === 'VALID'
    && after.verdict === before.verdict && after.pending === 'WITHDRAWN' && !r.closedIdLeft && r.activeKept && owner === null && change === 'INVALID_INPUT';
  if (site) {
    const s = await storedAccounts({ store: site, sleep: d.sleep });
    const a = await report([...s.holders.keys()].map((accountId) => ({ accountId, updatedAt: new Date(s.oldest ?? Date.now()).toISOString() })));
    r.site = { accounts: s.holders.size, closed: a.filter((x) => x.status === 'closed').length, updated: a.filter((x) => x.status === 'updated').length };
  }
  return r;
}
