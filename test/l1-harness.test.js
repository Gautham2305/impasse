// The L1 live-test logic itself, run against the in-memory store. This checks
// the harness, not Forge: the Forge result comes only from the live run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { _l1 } from '../src/handlers/harness.js';

test('L1 harness: 20 concurrent pairwise-conflicting accepts → one kind wins, ledger feasible, journal contiguous', async () => {
  const stores = new Map();
  _l1.setStoreFactory((ns) => { if (!stores.has(ns)) stores.set(ns, createMemoryStore()); return stores.get(ns); });
  const props = await _l1.prepare('l1-test');
  assert.equal(props.length, 20);
  const results = await Promise.all(props.map((p) => _l1.accept('l1-test', p)));
  const inv = await _l1.invariants('l1-test', props, results.map((r) => r.code));
  assert.equal(inv.pass, true, JSON.stringify(inv));
  assert.equal(inv.accepted, 10);
});

test('L1 invariants reject write skew (both kinds accepted)', async () => {
  const stores = new Map();
  _l1.setStoreFactory((ns) => { if (!stores.has(ns)) stores.set(ns, createMemoryStore()); return stores.get(ns); });
  const props = await _l1.prepare('l1-skew');
  const fake = props.map(() => 'OK');
  const inv = await _l1.invariants('l1-skew', props, fake);
  assert.equal(inv.pass, false);
});
