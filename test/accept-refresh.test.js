// §5.5 step 2: before accept, every commitment in the affected components is
// re-read — including ones the proposal does not edit. A change found there
// is recorded first, so accept decides on current source values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { propose, approvalView, approve } from '../src/services/negotiation.js';
import { applyUpdates } from '../src/services/sync.js';

test('an unedited estimate that changed at the source is picked up before accept', async () => {
  const w = world();
  await seedAtlas(w);
  const seen = [];
  const withRefresh = (who) => {
    const d = w.deps(who);
    return {
      ...d,
      refreshSources: async (cids) => {
        seen.push(...cids);
        // Engineering re-estimated PLAT-101 from 12 to 16 days in Jira meanwhile.
        if (cids.includes('j:10101:est')) await applyUpdates(d, [{ cid: 'j:10101:est', value: 16, fingerprint: 'est16', sourceVersion: Date.UTC(2026, 11, 16) }]);
      },
    };
  };
  const p = await propose(w.deps('sample-sales'), 'sample-sales', {
    scopeId: 'scope:atlas',
    changes: [{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }],
  });
  for (const who of ['sample-legal', 'sample-marketing']) {
    const d = withRefresh(who);
    const view = await approvalView(d, who, p.proposalId);
    const r = await approve(d, who, { proposalId: p.proposalId, bindingHash: view.bindingHash, decision: 'approve' });
    if (who === 'sample-marketing') {
      assert.notEqual(r.state, 'ACCEPTED', 'must not accept on the stale estimate');
      assert.ok(['CONFLICTED', 'PENDING_APPROVAL'].includes(r.state), r.state);
    }
  }
  assert.ok(seen.includes('j:10101:est'), 'unedited commitments in the component are re-read');
  assert.ok(seen.includes('j:10188:due'), 'the promise is re-read');
  assert.ok(!seen.some((c) => c.startsWith('j:10112')) || seen.includes('jl:sample-4'), 'only connected components');
});
