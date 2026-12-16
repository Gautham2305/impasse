import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { issueCommitments, macroStatus, macroCid } from '../src/services/surfaces.js';

test('issue panel lists the visible commitments on an issue, with their scope verdicts', async () => {
  const w = world();
  await seedAtlas(w);
  const r = await issueCommitments(w.deps('viewer'), 'viewer', '10107');
  assert.ok(r.commitments.length >= 2);
  assert.ok(r.commitments.some((c) => /Legal approval/.test(c.text)));
  assert.equal(r.basis, 'caller_visible');
});

test('issue panel discloses nothing about an issue the caller cannot view (D0)', async () => {
  const w = world({ hidden: { outsider: new Set(['i:10107']) } });
  await seedAtlas(w);
  const r = await issueCommitments(w.deps('outsider'), 'outsider', '10107');
  assert.deepEqual(r.commitments, []);
  assert.deepEqual(r.scopes, []);
  assert.deepEqual(r.approvals, []);
});

test('macro status: unknown instance is not recorded; bad page id rejected', async () => {
  const w = world();
  await seedAtlas(w);
  assert.equal((await macroStatus(w.deps('viewer'), 'viewer', { pageId: '9001', localId: 'nope' })).recorded, false);
  assert.equal((await macroStatus(w.deps('viewer'), 'viewer', { pageId: 'x', localId: 'a' })).recorded, false);
  assert.match(macroCid('9001', 'abc'), /^c:9001:[0-9a-f]{12}$/);
});
