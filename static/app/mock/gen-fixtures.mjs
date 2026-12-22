// Fixtures for the local UI preview, produced by the real services on the sample
// plan in memory. Nothing here touches Atlassian; it is not evidence of Forge behaviour.
//   node static/app/mock/gen-fixtures.mjs
import { writeFileSync } from 'node:fs';
import { world, seedAtlas } from '../../../test/support.js';
import { scopeStatus, analysesOverview } from '../../../src/services/status.js';
import { sampleStatus } from '../../../src/services/sample.js';
import { runTool } from '../../../src/services/tools.js';
import { propose, approvalView, approve } from '../../../src/services/negotiation.js';
import { getReceipt, scopeReceipts } from '../../../src/services/receiptview.js';
import { addToIndex } from '../../../src/services/discover.js';

const w = world();
await seedAtlas(w);
await addToIndex(w.store, 'scope:atlas');
const me = 'sample-sales';
const scope = await scopeStatus(w.deps(me), me, 'scope:atlas');
const list = await runTool(w.deps(me), me, 'impasse-list-scopes', {});
const analyses = await analysesOverview(w.deps(me), me);
const rowStatus = await runTool(w.deps(me), me, 'impasse-scope-status', { scopeId: 'scope:atlas' });
const prop = await propose(w.deps(me), me, { scopeId: 'scope:atlas', changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }], assumptions: [] });
const first = prop.requiredApprovers[0];
const inbox = await runTool(w.deps(first), first, 'impasse-inbox', {});
let accepted = null;
for (const who of prop.requiredApprovers) {
  const view = await approvalView(w.deps(who), who, prop.proposalId);
  accepted = await approve(w.deps(who), who, { proposalId: prop.proposalId, bindingHash: view.bindingHash, decision: 'approve' });
}
const receipt = accepted?.receiptId ? await getReceipt(w.deps(me), me, accepted.receiptId) : null;
if (!receipt) throw new Error(`no receipt: ${JSON.stringify(accepted)}`);

const ok = (/** @type {any} */ data) => ({ ok: true, code: 'OK', data });
writeFileSync(new URL('./fixtures.json', import.meta.url), JSON.stringify({
  'sample-status': ok(await sampleStatus()),
  analyses: ok(analyses),
  'impasse-scope-status': rowStatus,
  'scope-full': ok(scope),
  'impasse-list-scopes': list,
  'impasse-inbox': inbox,
  receipt: ok(receipt),
  'scope-receipts': ok(await scopeReceipts(w.deps(me), me, 'scope:atlas')),
}, null, 1));
console.log('fixtures written');
