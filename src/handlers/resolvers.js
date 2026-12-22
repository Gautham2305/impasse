// @ts-check
/**
 * UI resolvers (global page, issue panel, admin page, macro). Every tool is
 * also available here under its key; UI-only functions follow.
 */
import ResolverModule from '@forge/resolver';
// CJS interop: the Forge bundler yields the class, plain Node ESM yields the exports object.
const Resolver = /** @type {any} */ (ResolverModule).default ?? ResolverModule;
import { TOOLS, runTool } from '../services/tools.js';
import { makeDeps, accountIdOf, log } from './deps.js';
import { ImpasseError } from '../store/errors.js';
import { needsConsent } from '../authz/oracle.js';
import { discoverPreview, createScope } from '../services/discover.js';
import { scopeStatus, analysesOverview } from '../services/status.js';
import { findProjects, findIssues, findPages, pageTitles } from '../services/pickers.js';
import { pollOnOpen } from '../services/worker.js';
import { approvalView, withdraw, propose } from '../services/negotiation.js';
import { relaxedValue } from '../domain/compile.js';
import { readHead } from '../store/ledger.js';
import { visibleModel } from '../services/view.js';
import { sampleStatus, sampleSimulate } from '../services/sample.js';
import { macroStatus, issueCommitments } from '../services/surfaces.js';
import { applyToJira } from '../services/writeback.js';
import { confirmReading, declareLever, markPromise, listUnreadable, releaseSource } from '../services/commitments.js';
import { getReceipt, scopeReceipts } from '../services/receiptview.js';
import { publicKeys, rotateKey } from '../services/keyring.js';
import { asUserIsAdmin } from '../adapters/jira.js';
import { retryDead } from '../store/jobs.js';
import { BUDGET_KEY } from '../store/budget.js';

const resolver = new Resolver();

/** Wrap a UI function with the same identity and error rules as tools. */
const ui = (/** @type {string} */ name, /** @type {(deps:any, who:string, input:any, ctx:any)=>Promise<any>} */ fn) =>
  resolver.define(name, async (/** @type {any} */ req) => {
    const who = accountIdOf(req.context);
    if (!who) return { ok: false, code: 'UNAUTHENTICATED', summary: 'Sign in to use Impasse.' };
    try {
      return { ok: true, code: 'OK', data: await fn(makeDeps({ accountId: who, channel: 'ui' }), who, req.payload ?? {}, req.context ?? {}) };
    } catch (err) {
      if (needsConsent(err)) throw err; // the platform shows "Allow access"
      if (err instanceof ImpasseError) return { ok: false, code: err.code, summary: err.message };
      log({ event: 'resolver_error', fn: name, name: /** @type {any} */ (err)?.name });
      return { ok: false, code: 'INTERNAL', summary: 'Something went wrong. Check the current state before trying again.' };
    }
  });

for (const t of TOOLS) {
  resolver.define(t.key, async (/** @type {any} */ req) => {
    const who = accountIdOf(req.context);
    return runTool(makeDeps({ accountId: who, channel: 'ui' }), who, t.key, req.payload ?? {});
  });
}

ui('sample-status', async () => sampleStatus());
ui('sample-simulate', async (_d, _w, i) => sampleSimulate(i.relax ?? {}));
ui('scope-full', async (d, who, i) => {
  const scopeId = String(i.scopeId ?? '');
  const view = await scopeStatus(d, who, scopeId); // NOT_FOUND here: nothing is queued
  if (d.push) await pollOnOpen(d, scopeId, d.push).catch(() => log({ event: 'open_poll_failed' }));
  return view;
});
ui('discover-preview', async (d, _who, i) => {
  const p = await discoverPreview(d, i);
  return { counts: p.counts, projects: p.projects, attention: p.attention.slice(0, 20), invalid: p.invalid.slice(0, 20) };
});
ui('create-scope', async (d, who, i) => createScope(d, who, i));
// Home page and guided creation. Pickers are read-only and as the user (see services/pickers.js).
ui('analyses', async (d, who) => analysesOverview(d, who));
ui('find-projects', async (d, _who, i) => findProjects(d.pickers, i.query));
ui('find-issues', async (d, _who, i) => findIssues(d.pickers, i.query));
ui('find-pages', async (d, _who, i) => findPages(d.pickers, i.query));
ui('page-titles', async (d, _who, i) => pageTitles(d.pickers, i.ids));
/** Turn what-if lever positions into a proposal (values computed server-side from visible commitments). */
ui('propose-relax', async (d, who, i) => {
  const relax = i.relax && typeof i.relax === 'object' ? i.relax : {};
  const entries = Object.entries(relax).filter(([, days]) => days !== 0);
  if (entries.length === 0) throw new ImpasseError('INVALID_INPUT', 'Move at least one lever first.');
  if (entries.length > 12) throw new ImpasseError('INVALID_INPUT', 'A proposal can change at most 12 commitments.');
  const vm = await visibleModel(d.oracle, who, await readHead(d.store));
  const byId = new Map(vm.model.commitments.map((/** @type {any} */ c) => [c.id, c]));
  const changes = entries.map(([cid, days]) => {
    const c = byId.get(cid);
    if (!c) throw new ImpasseError('NOT_FOUND', 'Commitment not found.');
    if (!Number.isSafeInteger(days) || /** @type {number} */ (days) < 0 || /** @type {number} */ (days) > 365) throw new ImpasseError('INVALID_INPUT', 'Days must be a whole number from 0 to 365.');
    return { op: 'edit', cid, value: relaxedValue(c, /** @type {number} */ (days)) };
  });
  return propose(d, who, { scopeId: String(i.scopeId ?? '') || undefined, changes, assumptions: [], idempotencyKey: typeof i.idempotencyKey === 'string' ? i.idempotencyKey.slice(0, 80) : undefined });
});
// Location comes from the product context, never from the payload.
ui('macro-status', async (d, who, _i, ctx) => macroStatus(d, who, { pageId: String(ctx.extension?.content?.id ?? ''), localId: String(ctx.localId ?? '') }));
ui('issue-commitments', async (d, who, _i, ctx) => issueCommitments(d, who, String(ctx.extension?.issue?.id ?? '')));
// Owner actions: confirm or dismiss a reading; declare a lever (owner only, rev bump).
ui('confirm-reading', async (d, who, i) => confirmReading(d, who, { cid: String(i.cid ?? ''), decision: i.decision }));
ui('declare-lever', async (d, who, i) => declareLever(d, who, { cid: String(i.cid ?? ''), strength: i.strength, flex: i.flex === undefined ? undefined : Number(i.flex), cost: i.cost === undefined ? undefined : Number(i.cost) }));
ui('mark-promise', async (d, who, i) => markPromise(d, who, { cid: String(i.cid ?? ''), promise: i.promise === true }));
// Recovery after a missed delete event (owner, or a Jira admin for ownerless ones).
ui('unreadable-commitments', async (d, who) => listUnreadable(d, who));
ui('release-source', async (d, who, i) => releaseSource(d, who, { cid: String(i.cid ?? ''), confirm: i.confirm === true }));
// Receipts and "Apply to Jira" (synchronous, as the clicking user: A5).
ui('receipt', async (d, who, i) => getReceipt(d, who, String(i.receiptId ?? '')));
ui('scope-receipts', async (d, who, i) => scopeReceipts(d, who, String(i.scopeId ?? '')));
ui('apply-to-jira', async (d, who, i) => applyToJira(d, who, { receiptId: String(i.receiptId ?? '') }));
ui('approval-view', async (d, who, i) => approvalView(d, who, String(i.proposalId ?? '')));
ui('withdraw', async (d, who, i) => withdraw(d, who, String(i.proposalId ?? '')));

/** Admin-only, checked as the user against Jira's ADMINISTER permission. */
const admin = (/** @type {string} */ name, /** @type {(deps:any, who:string, input:any)=>Promise<any>} */ fn) =>
  ui(name, async (d, who, i) => {
    if (!(await asUserIsAdmin())) throw new ImpasseError('FORBIDDEN', 'Only Jira administrators can do this.');
    return fn(d, who, i);
  });

admin('admin-overview', async (d) => {
  const [keys, budget, dead] = await Promise.all([publicKeys(d.store), d.store.get('budget', BUDGET_KEY), d.store.query('job', { attr: 'state', equals: 'DEAD', limit: 50 })]);
  const head = await d.store.get('ledger', 'head');
  return {
    keys,
    llm: budget ? { capMicros: budget.capMicros, spentMicros: budget.spentMicros, reservedMicros: budget.reservedMicros, killed: !!budget.killed } : null,
    deadJobs: dead.map((/** @type {any} */ j) => ({ key: j.key, type: j.value.type, attempt: j.value.attempt })),
    ledger: head ? { version: head.version, bytes: Buffer.byteLength(JSON.stringify(head), 'utf8') } : null,
  };
});
admin('admin-rotate-key', async (d) => rotateKey(d.store, { now: d.now() }));
admin('admin-retry-job', async (d, _w, i) => ({ retried: await retryDead(d.store, String(i.key ?? ''), { now: d.now() }) }));

export const handler = resolver.getDefinitions();
