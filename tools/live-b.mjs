// Account B's side of the live permission tests (S7, L3, L17) and B's half of the
// two-client race (L8), sent through tools/mcp-second-client.mjs. Development site
// only. Stops at the first response that names anything B must not see.
//
//   node tools/live-b.mjs s7            (S7 and L17 reads)
//   node tools/live-b.mjs l8-prepare    (B's racing proposal)
//   node tools/live-b.mjs l8-approve    (B approves; approve also accepts)
//   node tools/live-b.mjs l3            (restricted conflict, rate limit, receipt)
//
// Writes scrubbed results to docs/evidence/live-b-<stage>-<date>.jsonl.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const DIR = '.harness/mcp-b';
const FIXTURE = {
  full: 'scope:01MA4GPJTTX1K480GEM6F72NJ8',
  shared: 'scope:01MA4GPMKR0WG5DKKJHWCVTHVC',
  restrictedKey: 'LEGAL-1',
  launchEvent: 'e:66459:f',
  launchStart: 'e:66459:s',
  receiptOfA: 'rcpt:01MA4K3205JQR4BKAQY93H6NMT',
};
// Ids and wording that exist only in the hidden part of the fixture.
const FORBIDDEN = [/LEGAL-\d/, /\b66457\b/, /\bjl:593(29|31)\b/, /b210680ca4ca/, /calendar days after/i, /01MA4K3205JQR4BKAQY93H6NMT/];

const stage = process.argv[2];
const rows = [];
let seq = 0;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const save = () => writeFileSync(`docs/evidence/live-b-${stage}-${new Date().toISOString().slice(0, 10)}.jsonl`, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

async function request(/** @type {string} */ method, /** @type {any} */ params) {
  const name = `${stage}-${Date.now()}-${++seq}`;
  writeFileSync(`${DIR}/${name}.req.json`, JSON.stringify({ method, params }));
  const res = `${DIR}/${name}.res.json`;
  for (let i = 0; i < 480; i++) {
    if (existsSync(res)) {
      const out = JSON.parse(readFileSync(res, 'utf8'));
      rmSync(res);
      if (out.error || !out.response?.result) throw new Error(`${method} failed: ${JSON.stringify(out).slice(0, 300)}`);
      return out;
    }
    await sleep(250);
  }
  throw new Error(`${method}: no answer from the second client`);
}

const listed = async () => (await request('tools/list', {})).response.result.tools.map((t) => t.name);

/** Call one Impasse tool as B. `echoed` are values B itself sent, which may come back. */
async function tool(/** @type {string[]} */ names, /** @type {string} */ key, /** @type {any} */ args, /** @type {string} */ step, /** @type {string[]} */ echoed = []) {
  const name = names.find((n) => n === key || n.startsWith(`${key}_`) || n.includes(key));
  if (!name) throw new Error(`tool ${key} not offered to B`);
  const out = await request('tools/call', { name, arguments: args });
  const text = (out.response.result.content ?? []).map((/** @type {any} */ c) => c.text ?? '').join('');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  let checked = JSON.stringify(out.response);
  for (const e of echoed) checked = checked.split(e).join('<sent>');
  const leak = FORBIDDEN.find((re) => re.test(checked));
  rows.push({ step, tool: key, sentAt: out.sentAt, receivedAt: out.receivedAt, leak: leak ? String(leak) : null, response: body });
  save();
  if (leak) {
    console.log(`STOP: LEAK to account B at "${step}" (${leak}). Evidence saved.`);
    process.exit(2);
  }
  return body;
}

const check = (/** @type {string} */ step, /** @type {boolean} */ pass, /** @type {any} */ detail = '') => {
  rows.push({ step, check: true, pass });
  save();
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${step}${pass ? '' : `  ${JSON.stringify(detail).slice(0, 300)}`}`);
  if (!pass) process.exitCode = 1;
};

/** B proposes adding one commitment and returns {proposalId, bindingHash, preview}. */
async function propose(/** @type {string[]} */ names, /** @type {any} */ commitment, /** @type {string} */ key) {
  const p = await tool(names, 'impasse-propose', { scopeId: FIXTURE.shared, changes: JSON.stringify([{ op: 'add', commitment }]), idempotencyKey: key }, `propose ${key}`);
  const inbox = await tool(names, 'impasse-inbox', {}, `inbox ${key}`);
  const item = inbox.data?.items?.find((/** @type {any} */ x) => x.proposalId === p.data?.proposalId);
  return { proposalId: p.data?.proposalId, bindingHash: item?.bindingHash, preview: p.data?.preview?.feasibility };
}
const approve = (/** @type {string[]} */ names, /** @type {any} */ p, /** @type {string} */ step) =>
  tool(names, 'impasse-approve', { proposalId: p.proposalId, decision: 'approve', bindingHash: p.bindingHash }, step);

async function main() {
  if (!existsSync(`${DIR}/ready`)) throw new Error('The second client is not connected yet.');
  const names = await listed();
  const run = Date.now().toString(36);
  if (stage === 's7') {
    const list = await tool(names, 'impasse-list-scopes', {}, 'list scopes');
    const ids = (list.data?.scopes ?? []).map((/** @type {any} */ s) => s.id);
    // Refusals prove nothing if B can see nothing at all (not yet allowed the app,
    // or no access to the project): stop instead of recording passes.
    if (!ids.includes(FIXTURE.shared)) {
      check('S7 precondition: B can see the shared scope', false, list);
      console.log('STOP: the remaining checks would prove nothing.');
      return;
    }
    check('S7 full scope is not listed', !ids.includes(FIXTURE.full), ids);
    check('S7 shared scope is listed', ids.includes(FIXTURE.shared), ids);
    const full = await tool(names, 'impasse-scope-status', { scopeId: FIXTURE.full }, 'status of full scope');
    check('S7 full scope answers NOT_FOUND', full.code === 'NOT_FOUND', full);
    for (const t of ['impasse-scope-status', 'impasse-explain', 'impasse-resolutions']) {
      const r = await tool(names, t, { scopeId: FIXTURE.shared }, `${t} shared`);
      check(`L17 ${t} is caller_visible only`, r.ok === true && r.basis === 'caller_visible' && r.authoritative === false, r);
    }
    const sim = await tool(names, 'impasse-simulate', { scopeId: FIXTURE.shared, relax: '{}' }, 'simulate shared');
    check('L17 simulate is caller_visible only', sim.basis === 'caller_visible' && sim.authoritative === false, sim);
    const ask = (/** @type {string} */ issueKey) => tool(names, 'impasse-check-commitment', { kind: 'DEADLINE', issueKey, date: '2027-03-01' }, `check ${issueKey}`, [issueKey]);
    const hidden = await ask(FIXTURE.restrictedKey);
    const absent = await ask('LEGAL-999999');
    // Positive controls: refusals prove nothing unless B really sees the unrestricted part.
    const visible = await ask('PLAT-33535');
    check('S7 positive control: a visible issue in the chain is answered', visible.ok === true && visible.code !== 'NOT_FOUND', visible);
    check('S7 positive control: B sees both visible ends of the chain', ['PLAT-33535', 'PLAT-33536'].every((k) => (sim.data?.canvas?.rows ?? []).some((r) => String(r.label).startsWith(k))), sim.data?.canvas?.rows?.map((r) => r.label));
    check('S7 a hidden issue reads exactly like a missing one', hidden.code === 'NOT_FOUND' && absent.code === 'NOT_FOUND' && hidden.summary.replace(FIXTURE.restrictedKey, 'K') === absent.summary.replace('LEGAL-999999', 'K'), [hidden, absent]);
  } else if (stage === 'l8-prepare') {
    const p = await propose(names, { kind: 'RELEASE', subject: { event: FIXTURE.launchStart }, value: '2027-02-20' }, `l8b-${run}`);
    check('L8 B has a proposal that holds on its own', !!p.bindingHash && p.preview === 'HOLDS', p);
    writeFileSync(`${DIR}/l8.json`, JSON.stringify(p));
  } else if (stage === 'l8-approve') {
    const p = JSON.parse(readFileSync(`${DIR}/l8.json`, 'utf8'));
    const r = await approve(names, p, 'L8 approve as B');
    console.log(`B's outcome: ${r.data?.state ?? r.code} ${r.data?.receiptId ?? ''}`);
  } else if (stage === 'l3') {
    const codes = [];
    for (let i = 1; i <= 6; i++) {
      // Holds in B's view (nothing visible links Build to Launch); breaks only against the hidden
      // chain Build -> LEGAL-1 (with the page's minimum gap) -> Launch. Redesigned 2026-12-21: after
      // L8, B's own accepted Feb 20 start makes any early launch deadline conflict visibly.
      const p = await propose(names, { kind: 'MAX_GAP', subject: { from: 'e:66458:f', to: FIXTURE.launchStart }, value: 0 }, `l3-${run}-${i}`);
      if (i === 1) check('L3 conflicting change looks fine in B\'s view', p.preview === 'HOLDS', p);
      const r = await approve(names, p, `L3 attempt ${i}`);
      codes.push(r.data?.code ?? r.code);
      if (i === 1 && codes[0] !== 'CONFLICTED_RESTRICTED') {
        check('L3 first attempt is refused without disclosure', false, r);
        console.log('STOP: the fixture does not produce a restricted-only conflict; remaining attempts would prove nothing.');
        return;
      }
      if (i === 1) check('L3 refusal carries no proof', !r.data?.proof && !r.data?.proofs, r);
    }
    check('L3 five CONFLICTED_RESTRICTED then RATE_LIMITED', codes.join() === [...Array(5).fill('CONFLICTED_RESTRICTED'), 'RATE_LIMITED'].join(), codes);
    const theirs = await tool(names, 'impasse-verify-receipt', { receiptId: FIXTURE.receiptOfA }, 'receipt of A', [FIXTURE.receiptOfA]);
    const none = await tool(names, 'impasse-verify-receipt', { receiptId: 'rcpt:00000000000000000000000000' }, 'receipt that does not exist');
    check('L3 A\'s receipt reads exactly like a missing one', theirs.code === 'NOT_FOUND' && theirs.summary === none.summary && !theirs.data, [theirs, none]);
  } else {
    throw new Error('stage must be s7, l8-prepare, l8-approve or l3');
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
