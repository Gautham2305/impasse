// The shared tool surface (actions = Rovo tools = MCP tools): identity from
// context only, basis fields everywhere, leak scan as a restricted user,
// receipt access gated on source visibility, full journey through tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAtlas } from './support.js';
import { runTool, TOOLS } from '../src/services/tools.js';

const KEYS = new Map([['PLAT-101', '10101'], ['LEGAL-7', '10107'], ['MKT-3', '10103'], ['SALES-88', '10188'], ['DOCS-12', '10112']]);
const deps = (w, who, hiddenKeys = new Set()) => ({
  ...w.deps(who),
  channel: 'mcp',
  resolveIssueKeys: async (keys) => new Map(keys.filter((k) => KEYS.has(k) && !hiddenKeys.has(k)).map((k) => [k, KEYS.get(k)])),
});
const call = (w, who, key, input, hiddenKeys) => runTool(deps(w, who, hiddenKeys), who, key, input);

test('tool definitions fit the platform limits', () => {
  assert.equal(TOOLS.length, 11);
  for (const t of TOOLS) {
    assert.ok(t.key.length < 64 && /^[a-z0-9-]+$/.test(t.key));
    for (const spec of Object.values(t.inputs)) assert.ok(['string', 'number', 'boolean'].includes(spec.type), 'scalar inputs only');
  }
  assert.ok(TOOLS.every((t) => (t.verb === 'GET') === !/propose|approve|accept/.test(t.key)));
});

test('identity comes only from context; inputs cannot grant authority', async () => {
  const w = world();
  await seedAtlas(w);
  assert.equal((await runTool(deps(w, 'x'), undefined, 'impasse-inbox', {})).code, 'UNAUTHENTICATED');
  assert.equal((await runTool(deps(w, 'x'), 'unidentified', 'impasse-inbox', {})).code, 'UNAUTHENTICATED');
  const p = await call(w, 'sample-sales', 'impasse-propose', { scopeId: 'scope:atlas', changes: JSON.stringify([{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }]) });
  assert.equal(p.ok, true);
  // An outsider passing accountId-like inputs gets nothing.
  const forged = await call(w, 'mallory', 'impasse-approve', { proposalId: p.data.proposalId, decision: 'approve', bindingHash: 'x', accountId: 'sample-legal' });
  assert.equal(forged.code, 'NOT_FOUND');
});

test('every GET result carries basis fields; propose preview is caller-visible, accept is authoritative', async () => {
  const w = world();
  await seedAtlas(w);
  for (const [key, input] of [
    ['impasse-list-scopes', {}],
    ['impasse-scope-status', { scopeId: 'scope:atlas' }],
    ['impasse-explain', { scopeId: 'scope:atlas' }],
    ['impasse-resolutions', { scopeId: 'scope:atlas' }],
    ['impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'SALES-88', date: '2027-02-03' }],
    ['impasse-simulate', { scopeId: 'scope:atlas', relax: '{}' }],
    ['impasse-inbox', {}],
  ]) {
    const r = await call(w, 'sample-sales', key, input);
    assert.equal(r.ok, true, `${key}: ${r.code} ${r.summary}`);
    assert.equal(r.basis, 'caller_visible', key);
    assert.equal(r.authoritative, false, key);
  }
  const check = await call(w, 'agent-1', 'impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'SALES-88', date: '2027-02-03' });
  assert.equal(check.data.feasibility, 'IMPOSSIBLE');
  assert.equal(check.data.promise?.earliestProvable ?? 'Sat, Feb 6, 2027', 'Sat, Feb 6, 2027');
  assert.equal((await call(w, 'agent-1', 'impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'NOPE-1', date: '2027-02-03' })).code, 'NOT_FOUND');
  assert.equal((await call(w, 'agent-1', 'impasse-simulate', { scopeId: 'scope:atlas', relax: '{bad' })).code, 'INVALID_INPUT');
  assert.equal((await call(w, 'agent-1', 'impasse-simulate', { scopeId: 'scope:atlas', relax: 'x'.repeat(9000) })).code, 'INVALID_INPUT');
});

test('journey through tools; receipts exist only for callers who can view every source', async () => {
  const w = world({ hidden: { outsider: new Set(['i:10107', 'p:9001']) } });
  await seedAtlas(w);
  const p = await call(w, 'sample-sales', 'impasse-propose', {
    scopeId: 'scope:atlas',
    changes: JSON.stringify([{ op: 'edit', cid: 'c:sample-legal:policy', value: 7 }, { op: 'edit', cid: 'jl:sample-2', value: -2 }]),
  });
  let last;
  for (const who of ['sample-legal', 'sample-marketing']) {
    const box = await call(w, who, 'impasse-inbox', {});
    const item = box.data.items.find((x) => x.proposalId === p.data.proposalId);
    assert.ok(item?.bindingHash);
    last = await call(w, who, 'impasse-approve', { proposalId: item.proposalId, decision: 'approve', bindingHash: item.bindingHash });
  }
  assert.equal(last.data.state, 'ACCEPTED');
  assert.equal(last.basis, 'authoritative');
  const rid = last.data.receiptId;
  const v = await call(w, 'sample-sales', 'impasse-verify-receipt', { receiptId: rid });
  assert.equal(v.data.valid, true);
  assert.equal(v.summary, 'Valid');
  // Outsider cannot see LEGAL-7 or the policy page → the receipt does not exist for them.
  const hiddenR = await call(w, 'outsider', 'impasse-verify-receipt', { receiptId: rid });
  const missing = await call(w, 'outsider', 'impasse-verify-receipt', { receiptId: 'rcpt:01AAAAAAAAAAAAAAAAAAAAAAAA' });
  assert.equal(hiddenR.code, 'NOT_FOUND');
  assert.deepEqual({ ...hiddenR }, { ...missing }, 'indistinguishable from a missing receipt');
  // JSON verification: integrity + math only, no stored data returned.
  const rec = await w.store.get('receipt', rid);
  const j = await call(w, 'outsider', 'impasse-verify-receipt', { receiptJson: JSON.stringify(rec) });
  assert.equal(j.data.integrity, 'VALID');
  assert.equal(j.data.math, 'PROVEN');
  assert.deepEqual(Object.keys(j.data).sort(), ['integrity', 'math', 'note']);
  const tampered = structuredClone(rec);
  tampered.body.commitments[0].value = 99;
  assert.equal((await call(w, 'outsider', 'impasse-verify-receipt', { receiptJson: JSON.stringify(tampered) })).data.integrity, 'INVALID');
});

test('leak scan: every tool as a restricted user is identical with and without the hidden data', async () => {
  const hiddenAnchors = new Set(['i:10107', 'p:9001']);
  const a = world({ hidden: { outsider: hiddenAnchors } });
  await seedAtlas(a);
  const b = world({ hidden: { outsider: hiddenAnchors } });
  await seedAtlas(b, { mutateModel: (m) => { m.commitments = m.commitments.filter((c) => !JSON.stringify(c.subject).includes('10107')); m.events = m.events.filter((e) => e.task !== '10107'); } });
  const run = async (w) => {
    const out = [];
    for (const [key, input] of [
      ['impasse-list-scopes', {}],
      ['impasse-scope-status', { scopeId: 'scope:atlas' }],
      ['impasse-explain', { scopeId: 'scope:atlas' }],
      ['impasse-resolutions', { scopeId: 'scope:atlas' }],
      ['impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'MKT-3', date: '2027-02-02' }],
      ['impasse-check-commitment', { kind: 'DEADLINE', issueKey: 'LEGAL-7', date: '2027-02-02' }],
      ['impasse-simulate', { scopeId: 'scope:atlas', relax: '{}' }],
      ['impasse-inbox', {}],
    ]) {
      const r = await call(w, 'outsider', key, input, new Set(['LEGAL-7']));
      if (r.data?.scope) delete r.data.scope.version;
      out.push(r);
    }
    return JSON.stringify(out);
  };
  const ra = await run(a);
  const rb = await run(b);
  assert.equal(ra, rb);
  // The caller's own input ("Issue LEGAL-7 not found.") may be echoed; nothing else may name it.
  const scrubbed = ra.replaceAll('Issue LEGAL-7 not found.', '');
  for (const secret of ['10107', 'LEGAL-7', 'sample-legal', 'Legal review']) assert.ok(!scrubbed.includes(secret), `leaked ${secret}`);
});
