// The source pickers' search state: "no matches" is only ever said about the text it
// answers. Regression for the live defect of 2026-12-22, where PLAT-33542 showed
// "No matches you can open" while its own search was still running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSearch, issueKeyIn } from '../static/app/src/search.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** A source whose answers are released by hand, in any order. */
function rig(o = {}) {
  const calls = [];
  const states = [];
  const s = createSearch({
    run: (query) => new Promise((resolve, reject) => calls.push({ query, resolve, reject })),
    toItems: (d) => d, onState: (x) => states.push(x), debounceMs: 0, ...o,
  });
  return { s, calls, states, last: () => states.at(-1) };
}
const ok = (data) => ({ ok: true, data });

test('typing a full key after a partial one shows "searching", never the partial key\'s empty result', async () => {
  const { s, calls, states, last } = rig();
  s.set('PLAT-3354'); await tick(2);
  calls[0].resolve(ok([])); await tick();
  assert.deepEqual(last(), { status: 'empty', query: 'PLAT-3354' });
  s.set('PLAT-33542');
  assert.deepEqual(last(), { status: 'pending', query: 'PLAT-33542' }, 'at once, before the request is even sent');
  await tick(2);
  assert.equal(last().status, 'pending');
  calls[1].resolve(ok(['PLAT-33542'])); await tick();
  assert.deepEqual(last(), { status: 'results', query: 'PLAT-33542', items: ['PLAT-33542'] });
  assert.ok(!states.some((x) => x.status === 'empty' && x.query === 'PLAT-33542'));
});

test('a slow answer to older text never replaces the newer one', async () => {
  const { s, calls, last } = rig();
  s.set('PLAT-3'); await tick(2);
  s.set('PLAT-33543'); await tick(2);
  calls[1].resolve(ok(['PLAT-33543'])); await tick();
  calls[0].resolve(ok([])); await tick();
  assert.deepEqual(last(), { status: 'results', query: 'PLAT-33543', items: ['PLAT-33543'] });
});

test('clearing or closing the picker drops answers still in flight', async () => {
  const { s, calls, last } = rig({ minChars: 2 });
  s.set('PLAT'); await tick(2);
  s.set('P');
  assert.equal(last().status, 'idle');
  calls[0].resolve(ok(['PLAT-1'])); await tick();
  assert.equal(last().status, 'idle');
  s.set('PLAT'); await tick(2);
  s.stop();
  calls[1].resolve(ok(['PLAT-1'])); await tick();
  assert.equal(last().status, 'pending', 'nothing is reported after stop');
});

test('a failed request is an error, an unreachable source is unavailable; neither is "no matches"', async () => {
  const { s, calls, last } = rig({ unavailable: (d) => (d.available === false ? 'Confluence is down' : null), toItems: (d) => d.pages });
  s.set('plan'); await tick(2);
  calls[0].resolve({ ok: false, summary: 'Jira didn’t answer this search. Try again.' }); await tick();
  assert.deepEqual(last(), { status: 'error', query: 'plan', message: 'Jira didn’t answer this search. Try again.' });
  s.set('plan', { now: true });
  assert.equal(last().status, 'pending', 'retrying shows progress');
  calls[1].reject(new Error('network')); await tick();
  assert.equal(last().status, 'error');
  s.set('plan', { now: true });
  calls[2].resolve(ok({ available: false, pages: [] })); await tick();
  assert.deepEqual(last(), { status: 'unavailable', query: 'plan', message: 'Confluence is down' });
});

test('quick typing sends one request, for the final text', async () => {
  const { s, calls } = rig({ debounceMs: 5 });
  for (const t of ['P', 'PL', 'PLA', 'PLAT']) s.set(t);
  await tick(20);
  assert.deepEqual(calls.map((c) => c.query), ['PLAT']);
});

test('a complete key is recognised alone, in lower case, or in a Jira link', () => {
  assert.equal(issueKeyIn(' plat-33542 '), 'PLAT-33542');
  assert.equal(issueKeyIn('https://example.atlassian.net/browse/PLAT-33542?focused=1'), 'PLAT-33542');
  for (const t of ['PLAT-', 'PLAT', 'launch 2027', '33542', '']) assert.equal(issueKeyIn(t), null);
});
