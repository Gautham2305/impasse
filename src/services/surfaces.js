// @ts-check
/**
 * Reads for the small product surfaces (Confluence macro, Jira issue panel).
 * Caller-visible only (rule D0): hidden commitments and scopes are absent.
 */
import { compile } from '../domain/compile.js';
import { statement } from '../domain/explain.js';
import { sha256Hex } from '../domain/canonical.js';
import { touchedEvents } from '../domain/ids.js';
import { readHead } from '../store/ledger.js';
import { visibleModel, membersOf, CALLER_VISIBLE } from './view.js';
import { listScopes, scopeStatus } from './status.js';
import { inbox } from './inbox.js';

/** The commitment id discovery assigns to a macro instance (domain/sourcemap.js). */
export const macroCid = (/** @type {string} */ pageId, /** @type {string} */ localId) => `c:${pageId}:${sha256Hex(localId).slice(0, 12)}`;

/** Verdicts of the visible scopes that contain any of `cids` (at most 5 scopes). */
async function scopesWith(/** @type {any} */ deps, /** @type {string} */ who, /** @type {Set<string>} */ cids) {
  const out = [];
  const head = await readHead(deps.store);
  for (const s of await listScopes(deps, who)) {
    if (out.length >= 5) break;
    const full = await deps.store.get('scope', s.id);
    if (!full?.members || ![...membersOf(full, head)].some((m) => cids.has(m))) continue;
    const st = await scopeStatus(deps, who, s.id);
    out.push({ id: s.id, name: s.name, feasibility: st.verdict.feasibility, headline: st.verdict.headline });
  }
  return out;
}

/** @param {any} deps @param {string} who @param {{pageId:string, localId:string}} at */
export async function macroStatus(deps, who, at) {
  if (!/^\d{1,20}$/.test(String(at.pageId ?? '')) || !at.localId) return { recorded: false, scopes: [], ...CALLER_VISIBLE };
  const cid = macroCid(String(at.pageId), String(at.localId));
  const head = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, who, head, { onlyCids: new Set([cid]) });
  const c = vm.model.commitments.find((/** @type {any} */ x) => x.id === cid);
  if (!c) return { recorded: false, scopes: [], ...CALLER_VISIBLE };
  const g = compile(vm.model);
  const e = g.edges.find((/** @type {any} */ x) => x.cid === cid);
  return { recorded: true, cid, text: e ? statement(g, e) : null, status: c.status, scopes: await scopesWith(deps, who, new Set([cid])), ...CALLER_VISIBLE };
}

/** @param {any} deps @param {string} who @param {string} issueId */
export async function issueCommitments(deps, who, issueId) {
  if (!/^\d{1,20}$/.test(String(issueId ?? ''))) return { commitments: [], scopes: [], approvals: [], ...CALLER_VISIBLE };
  const evs = new Set([`e:${issueId}:s`, `e:${issueId}:f`]);
  const head = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, who, head);
  const mine = vm.model.commitments.filter((/** @type {any} */ c) => touchedEvents(c).some((ev) => evs.has(ev)));
  const g = compile(vm.model);
  const commitments = mine.map((/** @type {any} */ c) => {
    const e = g.edges.find((/** @type {any} */ x) => x.cid === c.id);
    return { cid: c.id, text: e ? statement(g, e) : c.id, strength: c.strength, flex: c.flex ?? 0, status: c.status };
  });
  const cids = new Set(mine.map((/** @type {any} */ c) => c.id));
  const approvals = (await inbox(deps, who))
    .filter((/** @type {any} */ a) => a.changes.some((/** @type {any} */ ch) => cids.has(ch.cid)))
    .map((/** @type {any} */ a) => ({ proposalId: a.proposalId, revision: a.revision, state: a.state, changes: a.changes, bindingHash: a.bindingHash, bindingCode: a.bindingCode, notice: a.notice, includesChangesYouCannotView: a.includesChangesYouCannotView, canApprove: a.canApprove, cannotApproveReason: a.cannotApproveReason ?? null, preview: a.preview ? { feasibility: a.preview.feasibility, headline: a.preview.headline } : null }));
  return { commitments, scopes: cids.size ? await scopesWith(deps, who, cids) : [], approvals, ...CALLER_VISIBLE };
}
