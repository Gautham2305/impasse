import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { recoveryChecks, negotiationChecks } from '../src/handlers/harness-recovery.js';
import { world } from './support.js';

test('live recovery checks pass on the memory store (harness self-test; not live evidence)', async () => {
  const r = await recoveryChecks(createMemoryStore(), { sleep: (ms) => new Promise((res) => setTimeout(res, ms)) });
  assert.ok(r.pass, JSON.stringify(r));
});

test('live negotiation checks pass in process (harness self-test; not live evidence)', async () => {
  const w = world();
  const r = await negotiationChecks((p) => w.deps(p));
  assert.ok(r.pass, JSON.stringify(r));
});
