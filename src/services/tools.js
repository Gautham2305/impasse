// @ts-check
/**
 * The tool surface (blueprint §11): one definition per tool, shared by Forge
 * actions (Rovo + rovo:mcp) and UI resolvers. Inputs are scalars; complex
 * inputs are JSON strings ≤ 8 KB validated here. The principal is passed in
 * from context.accountId by the handler — never from inputs.
 *
 * Every response: {ok, code, summary, data, basis, authoritative}.
 */
import { ImpasseError } from '../store/errors.js';
import { needsConsent } from '../authz/oracle.js';
import { listScopes, scopeStatus, checkCommitment, simulate } from './status.js';
import { propose, accept, approve, approvalView } from './negotiation.js';
import { getReceipt, verifyReceiptJson } from './receiptview.js';
import { inbox } from './inbox.js';
import { CALLER_VISIBLE, AUTHORITATIVE } from './view.js';

export const MAX_JSON_INPUT = 8 * 1024;
const ANON = new Set(['', 'unidentified', 'anonymous']);

/** @param {any} v @param {string} name */
function str(v, name, { max = 200, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new ImpasseError('INVALID_INPUT', `${name} is required.`);
    return null;
  }
  if (typeof v !== 'string' || v.length > max) throw new ImpasseError('INVALID_INPUT', `${name} must be text of up to ${max} characters.`);
  return v.trim();
}

/** @param {any} v @param {string} name */
function jsonInput(v, name, { required = true } = {}) {
  const s = str(v, name, { max: MAX_JSON_INPUT, required });
  if (s === null) return null;
  try {
    return JSON.parse(s);
  } catch {
    throw new ImpasseError('INVALID_INPUT', `${name} must be valid JSON.`);
  }
}

/** Issue key + point → event id, resolved as the caller (deps.resolveIssueKeys is asUser). */
async function eventFor(/** @type {any} */ deps, /** @type {string} */ key, /** @type {string} */ point) {
  const k = String(key ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(k)) throw new ImpasseError('INVALID_INPUT', 'Use an issue key like PLAT-101.');
  const ids = await deps.resolveIssueKeys([k]);
  const id = ids.get(k);
  if (!id) throw new ImpasseError('NOT_FOUND', `Issue ${k} not found.`);
  return `e:${id}:${point === 'start' ? 's' : 'f'}`;
}

/** Build a candidate commitment from agent-friendly scalar inputs. */
async function candidateFrom(/** @type {any} */ deps, /** @type {any} */ i) {
  const kind = String(i.kind ?? '').toUpperCase();
  if (kind === 'DEADLINE' || kind === 'RELEASE') {
    return { kind, subject: { event: await eventFor(deps, i.issueKey, i.point ?? (kind === 'RELEASE' ? 'start' : 'finish')) }, value: str(i.date, 'date', { max: 10 }) };
  }
  if (kind === 'PRECEDENCE') {
    return { kind, subject: { from: await eventFor(deps, i.fromIssueKey, 'finish'), to: await eventFor(deps, i.issueKey, i.point ?? 'start') }, value: Number(i.days ?? 0) };
  }
  if (kind === 'DURATION') return { kind, subject: { task: (await eventFor(deps, i.issueKey, 'start')).split(':')[1] }, value: Number(i.days) };
  throw new ImpasseError('INVALID_INPUT', 'kind must be DEADLINE, RELEASE, PRECEDENCE or DURATION.');
}

/** @typedef {{key:string, verb:'GET'|'CREATE'|'UPDATE', description:string, inputs:Record<string, {type:'string'|'number'|'boolean', required?:boolean, description:string}>, run:(deps:any, principal:string, input:any)=>Promise<{summary:string, data:any, basis?:any}>}} Tool */

/** @type {Tool[]} */
export const TOOLS = [
  {
    key: 'impasse-list-scopes',
    verb: 'GET',
    description: 'List the commitment scopes (for example a product launch) that the user can fully view.',
    inputs: {},
    run: async (deps, who) => {
      const scopes = await listScopes(deps, who);
      return { summary: scopes.length ? `${scopes.length} scope${scopes.length === 1 ? '' : 's'}.` : 'No scopes you can view.', data: { scopes }, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-scope-status',
    verb: 'GET',
    description: 'Whether the commitments in a scope can all hold. Returns the verdict, the earliest provable date for the promise, and the proof if impossible. Covers only commitments the user can view.',
    inputs: { scopeId: { type: 'string', required: true, description: 'Scope id from impasse-list-scopes, like scope:01J...' } },
    run: async (deps, who, i) => {
      const s = await scopeStatus(deps, who, str(i.scopeId, 'scopeId', { max: 40 }) ?? '');
      return { summary: s.verdict.headline, data: { scope: s.scope, verdict: s.verdict }, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-explain',
    verb: 'GET',
    description: 'Explain a verdict line by line: each commitment in the proof with its source, or what sets the earliest date when it holds.',
    inputs: { scopeId: { type: 'string', required: true, description: 'Scope id' } },
    run: async (deps, who, i) => {
      const s = await scopeStatus(deps, who, str(i.scopeId, 'scopeId', { max: 40 }) ?? '');
      return { summary: s.verdict.headline, data: { proofs: s.verdict.proofs, earliestSetBy: s.verdict.earliestSetBy ?? null, dependsOnUnconfirmed: s.verdict.dependsOnUnconfirmed, missingSources: s.verdict.missingSources }, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-resolutions',
    verb: 'GET',
    description: 'Ways out of an impossible scope: move the promise to the earliest provable date, relax one negotiable commitment, or a proven-cheapest combination.',
    inputs: { scopeId: { type: 'string', required: true, description: 'Scope id' } },
    run: async (deps, who, i) => {
      const s = await scopeStatus(deps, who, str(i.scopeId, 'scopeId', { max: 40 }) ?? '');
      return { summary: s.options.length ? `${s.options.length} way${s.options.length === 1 ? '' : 's'} out.` : 'Nothing to resolve.', data: { options: s.options }, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-check-commitment',
    verb: 'GET',
    description: 'Pre-flight check before promising: would a new date or dependency hold together with existing commitments? Nothing is recorded.',
    inputs: {
      kind: { type: 'string', required: true, description: 'DEADLINE (finish by date), RELEASE (start no earlier than date), PRECEDENCE (days after another issue finishes) or DURATION' },
      issueKey: { type: 'string', required: true, description: 'Issue the commitment is about, like SALES-88' },
      date: { type: 'string', required: false, description: 'YYYY-MM-DD for DEADLINE or RELEASE' },
      fromIssueKey: { type: 'string', required: false, description: 'For PRECEDENCE: the issue that must finish first' },
      days: { type: 'number', required: false, description: 'For PRECEDENCE or DURATION: whole days' },
    },
    run: async (deps, who, i) => {
      const r = await checkCommitment(deps, who, await candidateFrom(deps, i));
      return { summary: r.headline, data: r, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-simulate',
    verb: 'GET',
    description: 'What-if: relax negotiable commitments by some days and see whether the scope would hold. Nothing is recorded.',
    inputs: {
      scopeId: { type: 'string', required: true, description: 'Scope id' },
      relax: { type: 'string', required: true, description: 'JSON object of commitment id to days, like {"c:9001:ab12":3}' },
    },
    run: async (deps, who, i) => {
      const r = await simulate(deps, who, str(i.scopeId, 'scopeId', { max: 40 }) ?? '', jsonInput(i.relax, 'relax'));
      return { summary: r.headline, data: r, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-verify-receipt',
    verb: 'GET',
    description: 'Check an agreement receipt: integrity, proof, approvals, whether its sources are still current, and lifecycle. Valid only when all five pass.',
    inputs: {
      receiptId: { type: 'string', required: false, description: 'Receipt id like rcpt:01J...' },
      receiptJson: { type: 'string', required: false, description: 'Or a full receipt JSON to check its integrity and math only' },
    },
    run: async (deps, who, i) => {
      if (i.receiptId) {
        const r = await getReceipt(deps, who, str(i.receiptId, 'receiptId', { max: 40 }) ?? '');
        return { summary: r.statusLine, data: r, basis: AUTHORITATIVE };
      }
      if (typeof i.receiptJson !== 'string') throw new ImpasseError('INVALID_INPUT', 'Give a receiptId or receiptJson.');
      const r = await verifyReceiptJson(deps, i.receiptJson);
      return { summary: r.integrity === 'VALID' && r.math === 'PROVEN' ? 'Integrity and math check out.' : 'This receipt does not check out.', data: r, basis: { basis: 'supplied_json', authoritative: false } };
    },
  },
  {
    key: 'impasse-inbox',
    verb: 'GET',
    description: 'Proposals waiting for the user’s approval, with the exact changes, consequences they can view, and the binding code to approve.',
    inputs: {},
    run: async (deps, who) => {
      const items = await inbox(deps, who);
      return { summary: items.length ? `${items.length} waiting for you.` : 'Nothing needs your approval.', data: { items }, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-propose',
    verb: 'CREATE',
    description: 'Propose changes to negotiable commitments or add a new commitment. Owners of changed commitments must approve before it is accepted.',
    inputs: {
      scopeId: { type: 'string', required: false, description: 'Scope id the proposal belongs to' },
      changes: { type: 'string', required: true, description: 'JSON array: [{"op":"edit","cid":"...","value":7}] or [{"op":"add","commitment":{...}}]' },
      assumptions: { type: 'string', required: false, description: 'JSON array of plain-language assumptions' },
      idempotencyKey: { type: 'string', required: false, description: 'Any unique string; repeating it returns the same proposal' },
      declaredAgent: { type: 'string', required: false, description: 'Optional self-declared agent name (unverified label)' },
    },
    run: async (deps, who, i) => {
      const r = await propose(deps, who, {
        scopeId: str(i.scopeId, 'scopeId', { max: 40, required: false }),
        changes: jsonInput(i.changes, 'changes'),
        assumptions: jsonInput(i.assumptions, 'assumptions', { required: false }) ?? [],
        idempotencyKey: str(i.idempotencyKey, 'idempotencyKey', { max: 80, required: false }) ?? undefined,
        declaredAgent: str(i.declaredAgent, 'declaredAgent', { max: 60, required: false }),
        channel: deps.channel,
      });
      return { summary: r.preview ? `Proposed. ${r.preview.headline}` : 'Proposed.', data: r, basis: CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-approve',
    verb: 'UPDATE',
    description: 'Approve or decline a proposal you must approve. Approving binds to the exact version you reviewed (bindingHash from impasse-inbox).',
    inputs: {
      proposalId: { type: 'string', required: true, description: 'Proposal id' },
      decision: { type: 'string', required: true, description: 'approve or decline' },
      bindingHash: { type: 'string', required: false, description: 'Required to approve: the bindingHash you reviewed' },
    },
    run: async (deps, who, i) => {
      const decision = String(i.decision ?? '').toLowerCase();
      if (decision !== 'approve' && decision !== 'decline') throw new ImpasseError('INVALID_INPUT', 'decision must be approve or decline.');
      const r = await approve(deps, who, { proposalId: str(i.proposalId, 'proposalId', { max: 40 }) ?? '', bindingHash: str(i.bindingHash, 'bindingHash', { max: 80, required: decision === 'approve' }) ?? undefined, decision, channel: deps.channel });
      return { summary: r.summary ?? `Proposal ${String(r.state).toLowerCase().replace('_', ' ')}.`, data: r, basis: r.receiptId || r.state === 'CONFLICTED' || r.code === 'CONFLICTED_RESTRICTED' ? AUTHORITATIVE : CALLER_VISIBLE };
    },
  },
  {
    key: 'impasse-accept',
    verb: 'UPDATE',
    description: 'Accept an approved proposal. Impasse checks it against the full ledger; if it would break any commitment it is refused with a proof when you may see it.',
    inputs: { proposalId: { type: 'string', required: true, description: 'Proposal id' } },
    run: async (deps, who, i) => {
      const r = await accept(deps, who, { proposalId: str(i.proposalId, 'proposalId', { max: 40 }) ?? '', channel: deps.channel });
      return { summary: r.summary ?? (r.state === 'ACCEPTED' ? 'Accepted. Receipt issued.' : `Not accepted: ${String(r.code)}.`), data: r, basis: AUTHORITATIVE };
    },
  },
];

export const TOOL_BY_KEY = new Map(TOOLS.map((t) => [t.key, t]));

/** Uniform invocation with error mapping; logs carry codes only. */
export async function runTool(/** @type {any} */ deps, /** @type {string|undefined|null} */ accountId, /** @type {string} */ key, /** @type {any} */ input) {
  const tool = TOOL_BY_KEY.get(key);
  if (!tool) return { ok: false, code: 'NOT_FOUND', summary: 'Unknown tool.' };
  if (!accountId || ANON.has(String(accountId))) return { ok: false, code: 'UNAUTHENTICATED', summary: 'Sign in to use Impasse.' };
  try {
    const out = await tool.run(deps, String(accountId), input ?? {});
    const failed = out.data && out.data.ok === false;
    return { ok: !failed, code: failed ? out.data.code : 'OK', summary: out.summary, data: out.data, ...(out.basis ?? {}) };
  } catch (err) {
    if (err instanceof ImpasseError) return { ok: false, code: err.code, summary: err.message };
    if (needsConsent(err)) {
      // In the UI the platform turns this error into its "Allow access" prompt.
      if (deps.channel === 'ui') throw err;
      return { ok: false, code: 'CONSENT_REQUIRED', summary: 'Impasse needs your permission first: open Impasse in Jira, choose Allow access, then try again.' };
    }
    deps.log?.({ event: 'tool_error', tool: key, name: /** @type {any} */ (err)?.name, code: /** @type {any} */ (err)?.code });
    return { ok: false, code: 'INTERNAL', summary: 'Something went wrong. Check the current state before trying again.' };
  }
}
