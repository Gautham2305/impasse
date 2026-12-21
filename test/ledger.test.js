// Ledger invariants L1–L5 and A1 under random interleavings (in-memory CE double).
// NOTE (A7): this exercises our logic against documented semantics; it is not
// evidence that Forge provides them. S1/L1 live are the evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { mutate, readHead, snapshot, detailOp } from '../src/store/ledger.js';
import { acceptCheck } from '../src/domain/components.js';
import { touchedEvents } from '../src/domain/ids.js';
import { findNegativeCycle } from '../src/domain/solver.js';
import { compile } from '../src/domain/compile.js';
import { atlasModel } from '../src/fixtures/atlas.js';
import { rng } from './helpers.js';

const noSleep = async () => {};
const detail = (c, rev) => ({ ...c, rev, src: c.src ?? null });
const toHead = (c, rev) => {
  const { owner, source, label, ...rest } = c;
  return { ...rest, rev, src: null };
};

async function seed(store, model, { resolved = true } = {}) {
  const m = structuredClone(model);
  if (resolved) {
    m.commitments.find((c) => c.id === 'c:sample-legal:policy').value = 7;
    m.commitments.find((c) => c.id === 'jl:sample-2').value = -2;
  }
  await mutate(store, async () => ({
    model: { events: m.events, commitments: m.commitments.map((c) => toHead(c, 1)) },
    ops: m.commitments.map((c) => detailOp(detail(c, 1), null)),
    journal: { type: 'SOURCE_SYNC', actor: 'app' },
  }), { sleep: noSleep });
}

/** Authoritative accept of a change set (A1): adds and value edits. */
async function accept(store, actor, { add = [], edit = [] }) {
  return mutate(store, async (state) => {
    const byId = new Map(state.commitments.map((c) => [c.id, c]));
    const ops = [];
    const touched = new Set();
    for (const c of add) {
      if (byId.has(c.id)) return { abort: { status: 'DUPLICATE' }, journal: { type: 'X', actor } };
      const h = toHead(c, 1);
      byId.set(c.id, h);
      ops.push(detailOp(detail(c, 1), null));
      touchedEvents(c).forEach((e) => touched.add(e));
    }
    for (const { id, value } of edit) {
      const cur = byId.get(id);
      const next = { ...cur, value, rev: cur.rev + 1 };
      byId.set(id, next);
      const d = (await store.get('commitment', id));
      if (!d || d.rev !== cur.rev) throw new Error('detail drift');
      ops.push(detailOp({ ...d, value, rev: cur.rev + 1 }, cur.rev));
      touchedEvents(cur).forEach((e) => touched.add(e));
    }
    const model = { events: state.events, commitments: [...byId.values()] };
    const check = acceptCheck(model, touched);
    if (!check.ok) return { abort: { status: 'CONFLICTED', reason: check.reason, proof: check.verdict.proofs[0]?.edges.map((e) => e.cid) }, journal: { type: 'X', actor } };
    return { model, ops, journal: { type: 'ACCEPT', actor }, result: { status: 'ACCEPTED' } };
  }, { sleep: noSleep });
}

async function invariants(store) {
  const head = await readHead(store);
  const journal = store.dump('journal').map((j) => j.value.version).sort((a, b) => a - b);
  assert.deepEqual(journal, Array.from({ length: head.version }, (_, i) => i + 1), 'L4: journal contiguous');
  for (const c of head.commitments) {
    const d = await store.get('commitment', c.id);
    assert.equal(d.rev, c.rev, `L2: ${c.id}`);
  }
  return head;
}

const agentA = { id: 'a:agentA', kind: 'DURATION', subject: { task: '10112' }, value: 7, strength: 'HARD', status: 'CONFIRMED' };
const agentB = { id: 'a:agentB', kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10112:s' }, value: 2, strength: 'HARD', status: 'CONFIRMED' };

test('two-agent race: each holds alone, exactly one is accepted, the loser gets a proof naming the winner', async () => {
  const r = rng(77);
  let aWins = 0;
  let bWins = 0;
  for (let i = 0; i < 200; i++) {
    const store = createMemoryStore();
    await seed(store, atlasModel());
    store.hooks.beforeTransact = async () => {
      for (let k = r.int(0, 4); k > 0; k--) await new Promise((res) => setImmediate(res));
    };
    const extra = r.chance(0.5)
      ? [accept(store, 'other', { add: [{ id: `a:other${i}`, kind: 'DEADLINE', subject: { event: 'e:10188:f' }, value: '2027-03-01', strength: 'HARD', status: 'CONFIRMED' }] })]
      : [];
    const [ra, rb] = await Promise.all([accept(store, 'agentA', { add: [agentA] }), accept(store, 'agentB', { add: [agentB] }), ...extra]);
    const statuses = [ra.result.status, rb.result.status].sort();
    assert.deepEqual(statuses, ['ACCEPTED', 'CONFLICTED'], `iteration ${i}`);
    const loser = ra.result.status === 'CONFLICTED' ? ra.result : rb.result;
    const winnerId = ra.result.status === 'ACCEPTED' ? 'a:agentA' : 'a:agentB';
    assert.ok(loser.proof.includes(winnerId), 'proof names the first agent');
    if (winnerId === 'a:agentA') aWins++;
    else bWins++;
    const head = await invariants(store);
    const g = compile({ events: head.events, commitments: head.commitments });
    assert.equal(findNegativeCycle(g.nodes, g.edges), null, 'L3: ledger stays feasible');
  }
  assert.ok(aWins > 0 && bWins > 0, 'both orderings exercised');
});

test('A1: a resolution of an already-impossible component is accepted; a partial one is refused', async () => {
  const store = createMemoryStore();
  await seed(store, atlasModel(), { resolved: false }); // IMPOSSIBLE by 5 days
  const partial = await accept(store, 'legal', { edit: [{ id: 'c:sample-legal:policy', value: 7 }] });
  assert.equal(partial.result.status, 'CONFLICTED');
  const full = await accept(store, 'legal', { edit: [{ id: 'c:sample-legal:policy', value: 7 }, { id: 'jl:sample-2', value: -2 }] });
  assert.equal(full.result.status, 'ACCEPTED');
  await invariants(store);
});

test('an unrelated infeasible component never blocks an accept elsewhere', async () => {
  const store = createMemoryStore();
  await seed(store, atlasModel());
  // A separate broken component arrives through source sync (no feasibility gate).
  await mutate(store, async (state) => {
    const ev = [{ id: 'e:999:s', kind: 'start', task: '999', label: 'X starts' }, { id: 'e:999:f', kind: 'finish', task: '999', label: 'X' }];
    const add = [
      { id: 'j:999:start', kind: 'RELEASE', subject: { event: 'e:999:s' }, value: '2027-05-10', strength: 'HARD', status: 'CONFIRMED' },
      { id: 'j:999:due', kind: 'DEADLINE', subject: { event: 'e:999:f' }, value: '2027-05-01', strength: 'HARD', status: 'CONFIRMED' },
    ];
    return { model: { events: [...state.events, ...ev], commitments: [...state.commitments, ...add.map((c) => toHead(c, 1))] }, ops: add.map((c) => detailOp(detail(c, 1), null)), journal: { type: 'SOURCE_SYNC', actor: 'app' } };
  }, { sleep: noSleep });
  const r = await accept(store, 'agentA', { add: [agentA] });
  assert.equal(r.result.status, 'ACCEPTED');
});

test('L2 is enforced by construction: a head change without its detail write is a programming error', async () => {
  const store = createMemoryStore();
  await seed(store, atlasModel());
  await assert.rejects(
    mutate(store, async (state) => ({
      model: { events: state.events, commitments: state.commitments.map((c) => (c.id === 'j:10101:est' ? { ...c, value: 13, rev: c.rev + 1 } : c)) },
      journal: { type: 'X', actor: 't' },
    }), { sleep: noSleep }),
    /detail record \(L2\)/,
  );
  await assert.rejects(
    mutate(store, async (state) => ({ model: { events: state.events, commitments: state.commitments.slice(1) }, journal: { type: 'X', actor: 't' } }), { sleep: noSleep }),
    /removed from head/,
  );
});

test('bounded retries end in BUSY_RETRY; no partial writes', async () => {
  const store = createMemoryStore();
  await seed(store, atlasModel());
  let interfere = true;
  store.hooks.beforeTransact = async (ops) => {
    if (interfere && ops[0].key === 'head' && ops.length === 2) {
      interfere = false;
      await mutate(store, async () => ({ journal: { type: 'NOOP', actor: 'x' } }), { sleep: noSleep });
      interfere = true;
    }
  };
  await assert.rejects(mutate(store, async () => ({ journal: { type: 'NOOP', actor: 'y' } }), { retries: 3, sleep: noSleep }), (e) => e.code === 'BUSY_RETRY');
  store.hooks.beforeTransact = undefined;
  await invariants(store);
});

test('seqlock snapshot: consistent details, STATE_CHANGING on persistent drift', async () => {
  const store = createMemoryStore();
  await seed(store, atlasModel());
  const { details } = await snapshot(store, ['j:10101:est', 'jl:sample-2']);
  assert.equal(details.get('j:10101:est').rev, 1);
  // Corrupt a detail behind the head's back (cannot happen through mutate).
  const d = await store.get('commitment', 'j:10101:est');
  await store.transact([{ op: 'set', entity: 'commitment', key: d.id, value: { ...d, rev: 9 } }]);
  await assert.rejects(snapshot(store, ['j:10101:est']), (e) => e.code === 'STATE_CHANGING');
});

test('capacity is enforced on measured stored bytes, compressed head (A6.4, 2026-12-21)', async () => {
  const store = createMemoryStore();
  const events = [];
  const commitments = [];
  // Summaries of 8 words from a 3,000-word vocabulary: compresses about like real summaries, far worse than templated ones.
  let a = 7;
  const rnd = () => ((a = (Math.imul(a, 1103515245) + 12345) >>> 0) / 4294967296);
  const vocab = Array.from({ length: 3000 }, () => Array.from({ length: 3 + Math.floor(rnd() * 8) }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rnd() * 26)]).join(''));
  const summary = () => Array.from({ length: 8 }, () => vocab[Math.floor(rnd() * vocab.length)]).join(' ');
  for (let t = 0; t < 6000; t++) {
    const id = String(100000 + t);
    events.push({ id: `e:${id}:s`, kind: 'start', task: id, lane: 'Engineering', label: summary() }, { id: `e:${id}:f`, kind: 'finish', task: id, lane: 'Engineering', label: summary() });
    commitments.push({ id: `j:${id}:due`, kind: 'DEADLINE', subject: { event: `e:${id}:f` }, value: '2027-06-01', strength: 'HARD', status: 'CONFIRMED', rev: 1, src: `i:${id}` });
    commitments.push({ id: `c:2934857${t}:3f2a1b4c-9d8e-4f7a-b6c5-${String(t).padStart(12, '0')}`, kind: 'PRECEDENCE', subject: { from: `e:${id}:f`, to: `e:${id}:s` }, value: -1, strength: 'NEGOTIABLE', flex: 3, cost: 1, status: 'CONFIRMED', rev: 1, src: `p:2934857${t}` });
  }
  const { headRecord, headLoad } = await import('../src/store/ledger.js');
  const fits = (k) => headLoad(headRecord({ events: events.slice(0, k), commitments: commitments.slice(0, k) }, 1, 1e12)) <= 1;
  let lo = 0;
  let hi = commitments.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  console.log(`measured capacity: ${lo} commitments with ${lo} events (mixed Jira / Confluence ids, varied summaries)`);
  assert.ok(lo >= 3000, 'documented floor: ≥ 3,000 commitments per installation (schema 1 held about 1,100)');
  let over = lo + 1;
  while (fits(over)) over++;
  await assert.rejects(
    mutate(store, async () => ({ model: { events: events.slice(0, over), commitments: commitments.slice(0, over) }, ops: [], journal: { type: 'X', actor: 't' } }), { sleep: noSleep }),
    (e) => e.code === 'CAPACITY',
  );
  assert.equal((await readHead(store)).version, 0, 'refused write left nothing behind');
});

test('head schema 1 is still read; the next write stores schema 2 with the same graph hash (2026-12-21)', async () => {
  const { encodeModel, headRecord } = await import('../src/store/ledger.js');
  const { hashOf } = await import('../src/domain/canonical.js');
  const store = createMemoryStore();
  const model = { events: [{ id: 'e:1:s', kind: 'start', task: '1', label: 'A' }, { id: 'e:1:f', kind: 'finish', task: '1', label: 'A' }], commitments: [{ id: 'j:1:due', kind: 'DEADLINE', subject: { event: 'e:1:f' }, value: '2027-01-01', strength: 'HARD', status: 'CONFIRMED', rev: 1, src: 'i:1' }] };
  const encoded = encodeModel(model);
  await store.transact([{ op: 'set', entity: 'ledger', key: 'head', value: { version: 4, schemaVersion: 1, ...encoded, graphHash: hashOf(encoded), updatedAt: 1 }, cond: [] }]);
  const old = await readHead(store);
  assert.equal(old.version, 4);
  assert.deepEqual(old.commitments.map((c) => c.id), ['j:1:due']);
  await mutate(store, async (s) => ({ model: { events: s.events, commitments: s.commitments }, ops: [], journal: { type: 'X', actor: 't' } }), { sleep: noSleep });
  const raw = await store.get('ledger', 'head');
  assert.equal(raw.schemaVersion, 2);
  assert.equal(raw.version, 5);
  assert.equal(raw.graphHash, old.graphHash, 'hash is over the uncompressed model, unchanged by the encoding');
  assert.equal(raw.graphHash, headRecord(model, 5, 2).record.graphHash);
  // The fast path equals canonical JSON on a realistic model, including negative values, nulls, -0 and escapes.
  const { generate } = await import('./generalization/generate.js');
  const { mapIssues } = await import('../src/domain/sourcemap.js');
  const ds = generate({ name: 'h', items: 120, projects: 3, seed: 31, promise: 'slack' });
  const m = mapIssues(ds.issues, { startFieldId: ds.startFieldId });
  const big = { events: [...m.events, { id: 'e:9:s', kind: 'start', task: '9', label: 'quote " back\\slash \u2028 é' }], commitments: [...m.updates.filter((u) => !u.absent).map((u) => ({ ...u.commitment, id: u.cid, rev: 1, src: null })), { id: 'c:x', kind: 'PRECEDENCE', subject: { from: 'e:9:s', to: 'e:9:s' }, value: -0, strength: 'HARD', status: 'CONFIRMED', rev: 2 }] };
  assert.equal(headRecord(big, 1, 1).record.graphHash, hashOf(encodeModel(big)));
  assert.throws(() => headRecord({ events: [], commitments: [{ ...big.commitments[0], value: 1.5 }] }, 1, 1), /safe integers/);
  assert.deepEqual(await readHead(store).then((h) => h.commitments), old.commitments);
});
