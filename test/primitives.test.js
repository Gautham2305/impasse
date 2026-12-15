import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, hashOf, shortCode } from '../src/domain/canonical.js';
import { ulid, touchedEvents } from '../src/domain/ids.js';
import { componentIndex, acceptCheck } from '../src/domain/components.js';
import { compile } from '../src/domain/compile.js';
import { atlasModel } from '../src/fixtures/atlas.js';
import { createMemoryStore } from '../src/store/memory.js';
import { hit } from '../src/store/ratelimit.js';

test('canonical JSON: key order, integers only, stable hashes', () => {
  assert.equal(canonicalize({ b: 1, a: [true, null, 'x'], c: undefined }), '{"a":[true,null,"x"],"b":1}');
  assert.equal(hashOf({ x: 1, y: 2 }), hashOf({ y: 2, x: 1 }));
  for (const bad of [1.5, NaN, Infinity, () => 1, 10n]) assert.throws(() => canonicalize({ v: bad }));
  assert.match(shortCode(hashOf('x')), /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
});

test('ulids are 26 chars and time-ordered', () => {
  const a = ulid(1000);
  const b = ulid(2000);
  assert.equal(a.length, 26);
  assert.ok(a.slice(0, 10) < b.slice(0, 10));
});

test('components: Atlas is one component; a separate task is another; z never joins them', () => {
  const m = atlasModel();
  m.events.push({ id: 'e:9:s', kind: 'start', task: '9', label: 'x' }, { id: 'e:9:f', kind: 'finish', task: '9', label: 'x' });
  m.commitments.push({ id: 'z1', kind: 'DEADLINE', subject: { event: 'e:9:f' }, value: '2027-02-01', strength: 'HARD', status: 'CONFIRMED' });
  const idx = componentIndex(compile(m));
  assert.equal(new Set(idx.compOf.values()).size, 2);
  assert.equal(idx.compOf.get('e:10101:f'), idx.compOf.get('e:10188:f'));
  assert.notEqual(idx.compOf.get('e:9:f'), idx.compOf.get('e:10188:f'));
  assert.deepEqual(touchedEvents({ kind: 'DURATION', subject: { task: '7' } }), ['e:7:s', 'e:7:f']);
  const chk = acceptCheck(m, ['e:9:f']);
  assert.ok(chk.ok, 'unrelated component accepted although Atlas is impossible');
  const bad = acceptCheck(m, ['e:10188:f']);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'IMPOSSIBLE');
});

test('rate limit: fixed window, concurrent hits never exceed the limit', async () => {
  const store = createMemoryStore();
  const res = await Promise.all(Array.from({ length: 12 }, () => hit(store, { bucket: 'restricted', principal: 'acct-1', limit: 5, windowMs: 3600_000, now: 10 })));
  assert.ok(res.filter((r) => r.allowed).length <= 5);
  const next = await hit(store, { bucket: 'restricted', principal: 'acct-1', limit: 5, windowMs: 3600_000, now: 3600_000 + 10 });
  assert.ok(next.allowed, 'new window');
});
