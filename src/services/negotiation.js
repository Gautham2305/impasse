// @ts-check
/**
 * Negotiation: propose → approve → accept (blueprint §7, §5.5 as amended by A1/A4).
 *
 * - Approvals bind to a per-approver hash of {proposal, revision, changes,
 *   assumptions, consequences_a}. A rebase is material for approver a exactly
 *   when that hash changes; such approvals are invalidated, never carried.
 * - Every proposal transition is a CAS on stateVersion.
 * - Accept (A1): accepted iff every z-free component touched by the change is
 *   feasible in the post-change ledger (whatever its state before) AND every
 *   required approval is bound to the current hash AND the caller is the
 *   proposer or a required approver. Unrelated components are not consulted.
 * - Disclosure (A4): previews are caller-visible and say so; the only
 *   full-ledger output is the authoritative accept outcome. A conflict whose
 *   proof is not entirely visible to the caller is CONFLICTED_RESTRICTED with
 *   no numbers, ids, owners or counts, rate-limited per (principal, component).
 */
import { getMany } from '../store/many.js';
import { statement } from '../domain/explain.js';
import { notifyTargets, notifyKey } from './notify.js';
import { enqueueOp } from '../store/jobs.js';
import { ulid, touchedEvents } from '../domain/ids.js';
import { hashOf, shortCode } from '../domain/canonical.js';
import { compile } from '../domain/compile.js';
import { validateCommitment, InvalidCommitmentError } from '../domain/model.js';
import { acceptCheck, affectedGraph, cidsInComponentsOf } from '../domain/components.js';
import { analyze, schedule } from '../domain/solver.js';
import { summarize } from '../domain/explain.js';
import { formatDate } from '../domain/dates.js';
import { readHead, mutate, snapshot } from '../store/ledger.js';
import { detailOp } from '../store/ledger.js';
import { ImpasseError, TxnConflictError } from '../store/errors.js';
import { hit } from '../store/ratelimit.js';
import { visibleModel, CALLER_VISIBLE, AUTHORITATIVE } from './view.js';
import { buildReceiptBody, sealReceipt } from './receipts.js';
import { headOf } from './sync.js';

export const MAX_CHANGES = 12;
export const PROPOSAL_TTL_MS = 14 * 24 * 3600 * 1000;
export const APPROVAL_NOTICE = 'Your approval covers the whole agreement, including commitments you may not be able to view.';
const RESTRICTED_LIMIT = { limit: 5, windowMs: 3600_000 };

/**
 * @typedef {{store:any, now:()=>number, oracle:ReturnType<import('../authz/oracle.js').createOracle>,
 *   refreshSources?: (cids:string[]) => Promise<void|{unavailable?:string[]}>, sleep?: (ms:number)=>Promise<void>,
 *   push?: (key:string) => Promise<void>}} Deps
 * @typedef {{ok:boolean, code:string, [k:string]:any}} Outcome  fields depend on the code (proposalId, state, receiptId, summary, …)
 */

/** @param {string|undefined|null} principal */
function requirePrincipal(principal) {
  if (typeof principal !== 'string' || principal.length < 3 || principal === 'unidentified') {
    throw new ImpasseError('UNAUTHENTICATED', 'Sign in to use Impasse.');
  }
}

/** Domain validation errors (bad dates, numbers, ids) become INVALID_INPUT. */
const isInputError = (/** @type {any} */ err) => err instanceof InvalidCommitmentError || err?.code === "INVALID_NUMBER" || err?.code === "INVALID_DATE";

const proposalKey = (/** @type {string} */ id) => id;

/**
 * Apply a proposal's changes to a head model. Idempotent: edits already at the
 * target value and additions already present are no-ops.
 * @param {{events:any[], commitments:any[]}} model head model
 * @param {Map<string, any>} details  current detail records for edited cids
 * @param {any[]} changes
 * @param {number} now
 */
export function applyChanges(model, details, changes, now) {
  const byId = new Map(model.commitments.map((c) => [c.id, c]));
  /** @type {Set<string>} */
  const touched = new Set();
  /** @type {{detail:any, prevRev:number|null}[]} */
  const writes = [];
  for (const ch of changes) {
    if (ch.op === 'edit') {
      const cur = byId.get(ch.cid);
      if (!cur) throw new ImpasseError('CONFLICTED', 'A commitment in this proposal no longer exists.');
      touchedEvents(cur).forEach((e) => touched.add(e));
      if (cur.value === ch.value) continue;
      const d = details.get(ch.cid);
      if (!d || d.rev !== cur.rev) throw new TxnConflictError('stale detail');
      const next = { ...d, value: ch.value, rev: d.rev + 1, changedAt: now };
      writes.push({ detail: next, prevRev: d.rev });
      byId.set(ch.cid, headOf(next));
    } else {
      const c = ch.commitment;
      touchedEvents(c).forEach((e) => touched.add(e));
      if (byId.has(c.id)) continue;
      const d = { ...c, rev: 1, createdAt: now };
      writes.push({ detail: d, prevRev: null });
      byId.set(c.id, headOf(d));
    }
  }
  return { model: { events: model.events, commitments: [...byId.values()] }, touched, writes };
}

/**
 * Consequences for each required approver, computed on the FULL post-change
 * affected components (the binding covers everything); never shown unfiltered.
 * @param {any} p proposal
 * @param {{model:any, touched:Set<string>}} applied
 * @param {Map<string, string|null>} ownerOf  cid → owner accountId (current)
 */
export function bindings(p, applied, ownerOf) {
  const check = acceptCheck(applied.model, applied.touched);
  /** @type {Map<string, number>} */
  let earliest = new Map();
  if (check.ok) earliest = schedule(check.graph).earliest;
  const promises = check.ok
    ? [...check.graph.commitments.values()]
        .filter((c) => c.promise)
        .map((c) => ({ cid: c.id, earliest: formatDate(/** @type {number} */ (earliest.get(/** @type {string} */ (c.subject.event)))) }))
        .sort((a, b) => (a.cid < b.cid ? -1 : 1))
    : [];
  const deficits = check.ok ? [] : (check.verdict?.proofs ?? []).map((/** @type {any} */ pr) => pr.deficit);
  const owners = p.changes.filter((/** @type {any} */ c) => c.op === 'edit').map((/** @type {any} */ c) => [c.cid, ownerOf.get(c.cid) ?? null]);
  /** @type {Map<string, {hash:string, code:string, consequences:any}>} */
  const out = new Map();
  for (const a of p.requiredApprovers) {
    const own = p.changes
      .filter((/** @type {any} */ c) => (c.op === 'edit' ? ownerOf.get(c.cid) === a : c.commitment.owner?.accountId === a))
      .map((/** @type {any} */ c) => {
        const cid = c.op === 'edit' ? c.cid : c.commitment.id;
        const cur = applied.model.commitments.find((/** @type {any} */ x) => x.id === cid);
        const evs = cur ? touchedEvents(cur) : [];
        return { cid, value: cur?.value ?? null, earliest: check.ok ? evs.map((ev) => [ev, formatDate(/** @type {number} */ (earliest.get(ev)))]) : null };
      });
    const consequences = { components: check.components, feasible: check.ok, deficits, promises, own, owners };
    const hash = hashOf({ proposalId: p.id, revision: p.revision, changes: p.changes, assumptions: p.assumptions, consequences });
    out.set(a, { hash, code: shortCode(hash), consequences });
  }
  return { check, byApprover: out };
}

/**
 * Normalize and validate requested changes against the caller's view.
 * @param {Deps} deps @param {string} principal @param {any} state head
 * @param {any[]} raw @param {Set<string>} visibleCids @param {Set<string>} visibleEvents @param {string} proposalId
 */
function normalizeChanges(deps, principal, state, raw, visibleCids, visibleEvents, proposalId) {
  if (!Array.isArray(raw) || raw.length === 0) throw new ImpasseError('INVALID_INPUT', 'A proposal needs at least one change.');
  if (raw.length > MAX_CHANGES) throw new ImpasseError('INVALID_INPUT', `A proposal can change at most ${MAX_CHANGES} commitments.`);
  const byId = new Map(state.commitments.map((/** @type {any} */ c) => [c.id, c]));
  const eventIds = new Set(state.events.map((/** @type {any} */ e) => e.id));
  const seen = new Set();
  return raw.map((ch, i) => {
    if (ch && ch.op === 'edit') {
      const cur = byId.get(ch.cid);
      if (!cur || !visibleCids.has(ch.cid)) throw new ImpasseError('NOT_FOUND', `Change ${i + 1}: commitment not found.`);
      if (seen.has(ch.cid)) throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: commitment changed twice.`);
      seen.add(ch.cid);
      if (cur.strength !== 'NEGOTIABLE') throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: HARD commitments change only at their source.`);
      if (cur.status !== 'CONFIRMED' && cur.status !== 'UNCONFIRMED') throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: commitment is not active.`);
      try {
        const v = validateCommitment({ ...cur, value: ch.value }, eventIds);
        return { op: 'edit', cid: ch.cid, value: cur.kind === 'RELEASE' || cur.kind === 'DEADLINE' ? ch.value : v.value };
      } catch (err) {
        if (isInputError(err)) throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: ${/** @type {Error} */ (err).message}`);
        throw err;
      }
    }
    if (ch && ch.op === 'add') {
      const c = ch.commitment ?? {};
      const id = `a:${ulid(deps.now())}`;
      const commitment = {
        id,
        kind: c.kind,
        subject: c.subject,
        value: c.value,
        strength: c.strength === 'NEGOTIABLE' ? 'NEGOTIABLE' : 'HARD',
        flex: c.strength === 'NEGOTIABLE' ? c.flex ?? 0 : 0,
        cost: c.cost ?? 1,
        status: 'CONFIRMED',
        label: typeof c.label === 'string' ? c.label.slice(0, 200) : undefined,
        owner: { accountId: principal },
        source: { type: 'agent', ref: proposalId },
      };
      try {
        validateCommitment(/** @type {any} */ (commitment), eventIds);
      } catch (err) {
        if (isInputError(err)) throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: ${/** @type {Error} */ (err).message}`);
        throw err;
      }
      const evs = touchedEvents(commitment);
      if (!evs.every((ev) => visibleEvents.has(ev))) throw new ImpasseError('NOT_FOUND', `Change ${i + 1}: event not found.`);
      const tasks = [...new Set(state.events.filter((/** @type {any} */ e) => evs.includes(e.id) && e.task).map((/** @type {any} */ e) => e.task))];
      if (tasks.length === 0) throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: an added commitment must be anchored to at least one issue.`);
      return { op: 'add', commitment: { ...commitment, src: tasks.sort().map((t) => `i:${t}`).join(',') } };
    }
    throw new ImpasseError('INVALID_INPUT', `Change ${i + 1}: unknown change type.`);
  });
}

/**
 * Caller-visible preview of a change set (never authoritative).
 * @param {Deps} deps @param {string} principal @param {any} state @param {any[]} changes
 */
async function callerPreview(deps, principal, state, changes) {
  const vm = await visibleModel(deps.oracle, principal, state);
  const visibleChanges = changes.filter((c) => (c.op === 'edit' ? vm.visibleCids.has(c.cid) : true));
  const byId = new Map(vm.model.commitments.map((c) => [c.id, c]));
  for (const ch of visibleChanges) {
    if (ch.op === 'edit') byId.set(ch.cid, { ...byId.get(ch.cid), value: ch.value });
    else byId.set(ch.commitment.id, ch.commitment);
  }
  // Same reach as the accept check: a conflict elsewhere on the site is not this proposal's.
  const touched = visibleChanges.flatMap((c) => touchedEvents(c.op === 'edit' ? byId.get(c.cid) : c.commitment));
  const { graph: g } = affectedGraph({ events: vm.model.events, commitments: [...byId.values()] }, touched);
  return { ...summarize(g, analyze(g)), ...CALLER_VISIBLE };
}

/**
 * Create a proposal (state PENDING_APPROVAL).
 * @param {Deps} deps @param {string} principal
 * @param {{changes:any[], assumptions?:string[], scopeId?:string|null, channel?:string, declaredAgent?:string|null, idempotencyKey?:string}} input
 * @returns {Promise<Outcome>}
 */
export async function propose(deps, principal, input) {
  requirePrincipal(principal);
  const state = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, principal, state);
  if (vm.oracleErrors > 0) throw new ImpasseError('SOURCE_AUTH_UNAVAILABLE', "Couldn't confirm your access to the sources. Nothing was proposed.");
  const id = input.idempotencyKey ? `prop:${hashOf({ principal, k: input.idempotencyKey }).slice(0, 26)}` : `prop:${ulid(deps.now())}`;
  if (input.idempotencyKey) {
    const existing = await deps.store.get('proposal', id);
    if (existing) return { ok: true, code: 'OK', proposalId: id, state: existing.state, idempotent: true };
  }
  const changes = normalizeChanges(deps, principal, state, input.changes, vm.visibleCids, new Set(vm.model.events.map((e) => e.id)), id);
  const edits = changes.filter((c) => c.op === 'edit');
  const { details } = await snapshot(deps.store, edits.map((c) => c.cid));
  /** @type {Set<string>} */
  const approvers = new Set();
  for (const e of edits) {
    const owner = details.get(e.cid)?.owner?.accountId;
    if (!owner) throw new ImpasseError('INVALID_INPUT', 'A changed commitment has no owner to approve it.');
    approvers.add(owner);
  }
  if (approvers.size === 0) approvers.add(principal);
  const assumptions = (input.assumptions ?? []).filter((a) => typeof a === 'string').map((a) => a.slice(0, 200)).slice(0, 10);
  const now = deps.now();
  const proposal = {
    id,
    stateVersion: 1,
    state: 'PENDING_APPROVAL',
    proposerId: principal,
    revision: 1,
    baseVersion: state.version,
    scopeId: input.scopeId ?? null,
    changes,
    assumptions,
    requiredApprovers: [...approvers].sort(),
    approvals: {},
    invalidations: [],
    channel: input.channel ?? 'ui',
    declaredAgent: input.declaredAgent ?? null,
    createdAt: now,
    expiresAt: now + PROPOSAL_TTL_MS,
    receiptId: null,
    conflict: null,
  };
  /** @type {import('../store/memory.js').TxnOp[]} */
  const ops = [{ op: 'set', entity: 'proposal', key: proposalKey(id), value: proposal, cond: [{ attr: 'stateVersion', op: 'notExists' }] }];
  for (const a of proposal.requiredApprovers) {
    ops.push({ op: 'set', entity: 'approval_req', key: `apr:${id}:${hashOf(a).slice(0, 16)}`, value: { proposalId: id, approverId: a, state: 'OPEN', createdAt: now }, cond: [{ attr: 'state', op: 'notExists' }] });
  }
  // Approval notifications are queued in the same transaction (at-least-once; the sweep re-pushes).
  const notifyJobs = notifyTargets(edits, details, principal).map((issueId) => notifyKey(id, 1, issueId));
  for (const key of notifyJobs) ops.push(enqueueOp({ key, type: 'notify', payload: { proposalId: id, revision: 1, issueId: key.split(':').pop() }, now }));
  try {
    await deps.store.transact(ops);
  } catch (err) {
    if (err instanceof TxnConflictError && input.idempotencyKey) return { ok: true, code: 'OK', proposalId: id, state: 'PENDING_APPROVAL', idempotent: true };
    throw err;
  }
  for (const key of notifyJobs) await deps.push?.(key).catch(() => {});
  return {
    ok: true,
    code: 'OK',
    proposalId: id,
    state: proposal.state,
    requiredApprovers: proposal.requiredApprovers,
    preview: await callerPreview(deps, principal, state, changes),
  };
}

/** Load a proposal visible to this caller (participants only; others get NOT_FOUND). */
async function loadForParticipant(/** @type {Deps} */ deps, /** @type {string} */ principal, /** @type {string} */ proposalId) {
  const p = typeof proposalId === 'string' ? await deps.store.get('proposal', proposalKey(proposalId)) : undefined;
  if (!p || (p.proposerId !== principal && !p.requiredApprovers.includes(principal))) throw new ImpasseError('NOT_FOUND', 'Proposal not found.');
  return p;
}

/** Current bindings for a proposal against the live head. @param {Deps} deps @param {any} p */
async function currentBindings(deps, p) {
  const edits = p.changes.filter((/** @type {any} */ c) => c.op === 'edit').map((/** @type {any} */ c) => c.cid);
  const { state, details } = await snapshot(deps.store, edits);
  const applied = applyChanges(state, details, p.changes, deps.now());
  const ownerOf = new Map(edits.map((/** @type {string} */ cid) => [cid, details.get(cid)?.owner?.accountId ?? null]));
  return { state, details, applied, ...bindings(p, applied, ownerOf) };
}

/**
 * What an approver sees before approving: exact changes, assumptions, and the
 * consequences restricted to what THEY can view, plus the binding code.
 * @param {Deps} deps @param {string} principal @param {string} proposalId
 */
export async function approvalView(deps, principal, proposalId) {
  requirePrincipal(principal);
  const p = await loadForParticipant(deps, principal, proposalId);
  const b = await currentBindings(deps, p);
  const mine = b.byApprover.get(principal);
  const preview = await callerPreview(deps, principal, b.state, p.changes);
  const vm = await visibleModel(deps.oracle, principal, b.state);
  const visibleGraph = compile(vm.model);
  const visibleEvents = new Set(vm.model.events.map((/** @type {any} */ e) => e.id));
  const blind = blindOwnChanges(p, b, principal, vm, visibleEvents);
  const shownChanges = p.changes
    .filter((/** @type {any} */ c) => (c.op === 'edit' ? vm.visibleCids.has(c.cid) : touchedEvents(c.commitment).every((ev) => visibleEvents.has(ev))))
    .map((/** @type {any} */ c) => {
      if (c.op !== 'edit') return { op: 'add', kind: c.commitment.kind, subject: c.commitment.subject, value: c.commitment.value };
      const cur = vm.model.commitments.find((/** @type {any} */ x) => x.id === c.cid);
      const edge = visibleGraph.edges.find((/** @type {any} */ e) => e.cid === c.cid);
      return { op: 'edit', cid: c.cid, value: c.value, from: cur?.value ?? null, label: edge ? statement(visibleGraph, edge) : c.cid };
    });
  return {
    ok: true,
    code: 'OK',
    proposalId: p.id,
    state: p.state,
    revision: p.revision,
    changes: shownChanges,
    includesChangesYouCannotView: shownChanges.length < p.changes.length,
    assumptions: p.assumptions,
    preview,
    youMustApprove: !!mine,
    canApprove: !!mine && blind === null,
    cannotApproveReason: mine && blind ? blind.summary : null,
    bindingHash: mine && blind === null ? mine.hash : null,
    bindingCode: mine && blind === null ? mine.code : null,
    notice: APPROVAL_NOTICE,
  };
}

/**
 * Why `principal` may not approve: a change they approve as owner is one they cannot
 * view (access lost since the proposal, or never had it), or their access could not
 * be checked. Null when they can view all of it. Declining is always allowed.
 * @param {any} p @param {any} b current bindings @param {string} principal
 * @param {{visibleCids:Set<string>, oracleErrors:number}} vm @param {Set<string>} visibleEvents
 * @returns {{code:string, summary:string}|null}
 */
function blindOwnChanges(p, b, principal, vm, visibleEvents) {
  if (!p.requiredApprovers.includes(principal)) return null;
  if (vm.oracleErrors > 0) return { code: 'SOURCE_AUTH_UNAVAILABLE', summary: "Couldn't confirm your access to the sources. Nothing was approved." };
  const own = p.changes.filter((/** @type {any} */ c) =>
    c.op === 'edit' ? b.details.get(c.cid)?.owner?.accountId === principal : (c.commitment.owner?.accountId ?? p.proposerId) === principal,
  );
  const hidden = own.filter((/** @type {any} */ c) => (c.op === 'edit' ? !vm.visibleCids.has(c.cid) : !touchedEvents(c.commitment).every((ev) => visibleEvents.has(ev))));
  if (hidden.length === 0) return null;
  return {
    code: 'CANNOT_VIEW_CHANGE',
    summary: `You can't view ${hidden.length === 1 ? 'a commitment' : `${hidden.length} commitments`} this approval would change, so it can't be approved blind. Ask for access to the source, or decline.`,
  };
}

/** CAS a proposal transition. @param {any} store @param {any} p @param {any} patch */
async function transition(store, p, patch) {
  const next = { ...p, ...patch, stateVersion: p.stateVersion + 1 };
  await store.transact([{ op: 'set', entity: 'proposal', key: proposalKey(p.id), value: next, cond: [{ attr: 'stateVersion', op: 'equalTo', value: p.stateVersion }] }]);
  return next;
}

/**
 * Approve or decline. Approving binds to the exact hash the approver reviewed.
 * The last valid approval triggers an accept attempt.
 * @param {Deps} deps @param {string} principal
 * @param {{proposalId:string, bindingHash?:string|null, decision:'approve'|'decline', channel?:string, declaredAgent?:string|null}} input
 * @returns {Promise<Outcome>}
 */
export async function approve(deps, principal, input) {
  requirePrincipal(principal);
  for (let attempt = 0; attempt < 5; attempt++) {
    const p = await loadForParticipant(deps, principal, input.proposalId);
    if (!p.requiredApprovers.includes(principal)) throw new ImpasseError('FORBIDDEN', 'You are not an approver for this proposal.');
    if (p.state !== 'PENDING_APPROVAL' && p.state !== 'READY') return { ok: false, code: 'STATE', state: p.state, summary: `This proposal is ${p.state.toLowerCase().replace('_', ' ')}.` };
    try {
      if (input.decision === 'decline') {
        await transition(deps.store, p, { state: 'DECLINED', declinedBy: principal, declinedAt: deps.now() });
        return { ok: true, code: 'OK', state: 'DECLINED' };
      }
      const b = await currentBindings(deps, p);
      const mine = /** @type {any} */ (b.byApprover.get(principal));
      // No blind approvals: an approver must be able to view every change they approve as owner.
      const vm = await visibleModel(deps.oracle, principal, b.state);
      const blind = blindOwnChanges(p, b, principal, vm, new Set(vm.model.events.map((/** @type {any} */ e) => e.id)));
      if (blind) return { ok: false, ...blind };
      if (input.bindingHash !== mine.hash) {
        return { ok: false, code: 'BINDING_CHANGED', summary: 'The proposal or its consequences changed. Review it again before approving.', bindingCode: mine.code };
      }
      const approvals = { ...p.approvals, [principal]: { revision: p.revision, bindingHash: mine.hash, at: deps.now(), channel: input.channel ?? 'ui' } };
      const allValid = p.requiredApprovers.every((/** @type {string} */ a) => approvals[a] && approvals[a].revision === p.revision && approvals[a].bindingHash === b.byApprover.get(a)?.hash);
      await transition(deps.store, p, { approvals, state: allValid ? 'READY' : 'PENDING_APPROVAL' });
      if (!allValid) return { ok: true, code: 'OK', state: 'PENDING_APPROVAL', waitingFor: p.requiredApprovers.filter((/** @type {string} */ a) => !approvals[a]).length };
      const acc = await accept(deps, principal, { proposalId: p.id, channel: input.channel ?? 'ui', declaredAgent: input.declaredAgent ?? null });
      return { ...acc, approved: true };
    } catch (err) {
      if (err instanceof TxnConflictError) continue;
      throw err;
    }
  }
  throw new ImpasseError('BUSY_RETRY', 'The proposal is changing; try again.');
}

/**
 * Authoritative accept. Idempotent for ACCEPTED proposals.
 * @param {Deps} deps @param {string} principal
 * @param {{proposalId:string, channel?:string, declaredAgent?:string|null}} input
 * @returns {Promise<Outcome>}
 */
export async function accept(deps, principal, input) {
  requirePrincipal(principal);
  const p0 = await loadForParticipant(deps, principal, input.proposalId);
  if (p0.state === 'ACCEPTED') return { ok: true, code: 'OK', state: 'ACCEPTED', receiptId: p0.receiptId, idempotent: true, ...AUTHORITATIVE };
  const additionsOnly = p0.changes.every((/** @type {any} */ c) => c.op === 'add');
  if (!(p0.state === 'READY' || (p0.state === 'PENDING_APPROVAL' && additionsOnly && principal === p0.proposerId))) {
    return { ok: false, code: 'NEEDS_APPROVAL', state: p0.state, summary: 'Waiting for approvals.' };
  }
  // §5.5 step 2: re-read sources of the commitments involved (may bump the head).
  // Every commitment in the affected components is re-read, not only the edited ones.
  if (deps.refreshSources) {
    const head0 = await readHead(deps.store);
    const byId = new Map(head0.commitments.map((c) => [c.id, c]));
    const touched = p0.changes.flatMap((/** @type {any} */ c) => (c.op === 'add' ? touchedEvents(c.commitment) : byId.has(c.cid) ? touchedEvents(/** @type {any} */ (byId.get(c.cid))) : []));
    const read = await deps.refreshSources(cidsInComponentsOf(head0, touched));
    if (read?.unavailable?.length) {
      return { ok: false, code: 'SOURCE_UNAVAILABLE', state: p0.state, summary: "Impasse couldn't check some of the sources involved, so nothing was accepted. Check that Jira and Confluence are connected and that Impasse can read them.", ...AUTHORITATIVE };
    }
  }

  const out = await mutate(
    deps.store,
    async (state) => {
      const p = await deps.store.get('proposal', proposalKey(p0.id));
      if (p.state === 'ACCEPTED') return { abort: { status: 'ACCEPTED', receiptId: p.receiptId, idempotent: true }, journal: { type: 'X', actor: principal } };
      if (!(p.state === 'READY' || (p.state === 'PENDING_APPROVAL' && additionsOnly && principal === p.proposerId))) {
        return { abort: { status: p.state }, journal: { type: 'X', actor: principal } };
      }
      const editCids = p.changes.filter((/** @type {any} */ c) => c.op === 'edit').map((/** @type {any} */ c) => c.cid);
      const details = new Map();
      const revs = new Map(state.commitments.map((c) => [c.id, c.rev]));
      for (const cid of editCids) {
        const d = await deps.store.get('commitment', cid);
        if (!d || d.rev !== revs.get(cid)) throw new TxnConflictError('stale detail');
        details.set(cid, d);
      }
      const applied = applyChanges(state, details, p.changes, deps.now());
      const ownerOf = new Map(editCids.map((/** @type {string} */ cid) => [cid, details.get(cid)?.owner?.accountId ?? null]));
      const b = bindings(p, applied, ownerOf);
      const approvals = { ...p.approvals };
      if (additionsOnly && principal === p.proposerId && !approvals[principal]) {
        approvals[principal] = { revision: p.revision, bindingHash: /** @type {any} */ (b.byApprover.get(principal)).hash, at: deps.now(), channel: input.channel ?? 'ui' };
      }
      const invalidated = [];
      const missing = [];
      for (const a of p.requiredApprovers) {
        const ap = approvals[a];
        if (!ap) missing.push(a);
        else if (ap.revision !== p.revision || ap.bindingHash !== b.byApprover.get(a)?.hash) invalidated.push(a);
      }
      if (missing.length || invalidated.length) return { abort: { status: 'NEEDS_APPROVAL', missing, invalidated }, journal: { type: 'X', actor: principal } };
      if (!b.check.ok) return { abort: { status: 'CONFLICTED', check: b.check }, journal: { type: 'X', actor: principal } };

      // Receipt over the affected components (L3 holds by the check above).
      const graph = b.check.graph;
      const cids = [...graph.commitments.keys()];
      const written = new Map(applied.writes.map((w) => [w.detail.id, w.detail]));
      const unwritten = cids.filter((cid) => !written.has(cid));
      const stored = new Map((await getMany(deps.store, 'commitment', unwritten)).map((d, i) => [unwritten[i], d]));
      const recCommitments = cids.map((cid) => {
        const d = written.get(cid) ?? stored.get(cid);
        if (!d || (!written.has(cid) && d.rev !== revs.get(cid))) throw new TxnConflictError('stale detail');
        return d;
      });
      const evIds = new Set(graph.nodes);
      const witness = schedule(graph).earliest;
      const scope = p.scopeId ? await deps.store.get('scope', p.scopeId) : null;
      const receiptId = `rcpt:${ulid(deps.now())}`;
      const body = buildReceiptBody({
        id: receiptId,
        scopeId: p.scopeId,
        proposalId: p.id,
        components: b.check.components,
        ledgerVersion: state.version + 1,
        graphHash: '',
        prevReceiptHash: scope?.lastReceiptHash ?? null,
        events: applied.model.events.filter((e) => evIds.has(e.id)),
        commitments: recCommitments,
        witness,
        assumptions: p.assumptions,
        approvals: p.requiredApprovers.map((/** @type {string} */ a) => ({ accountId: a, revision: approvals[a].revision, bindingHash: approvals[a].bindingHash, at: approvals[a].at })),
        acceptedBy: { accountId: principal, channel: input.channel ?? 'ui', declaredAgent: input.declaredAgent ?? null },
        sourcesCheckedAt: deps.now(),
        issuedAt: deps.now(),
      });
      body.graphHash = hashOf(graph.edges.map((e) => [e.id, e.from, e.to, e.w]));
      const record = await sealReceipt(deps.store, body, { now: deps.now() });
      const ops = applied.writes.map((w) => detailOp(w.detail, w.prevRev));
      ops.push({
        op: 'set',
        entity: 'proposal',
        key: proposalKey(p.id),
        // appliedFrom: each edited commitment's value just before this accept (write-back pre-value, A5).
        value: { ...p, approvals, state: 'ACCEPTED', receiptId, acceptedAt: deps.now(), acceptedBy: principal, stateVersion: p.stateVersion + 1, appliedFrom: Object.fromEntries(editCids.map((/** @type {string} */ cid) => [cid, details.get(cid)?.value ?? null])) },
        cond: [{ attr: 'stateVersion', op: 'equalTo', value: p.stateVersion }],
      });
      ops.push({ op: 'set', entity: 'receipt', key: receiptId, value: record, cond: [{ attr: 'lifecycle', op: 'notExists' }] });
      if (scope) {
        ops.push({ op: 'set', entity: 'scope', key: scope.id, value: { ...scope, rev: scope.rev + 1, lastReceiptHash: record.contentHash }, cond: [{ attr: 'rev', op: 'equalTo', value: scope.rev }] });
      }
      return {
        model: applied.model,
        ops,
        journal: { type: 'ACCEPT', actor: principal, ref: p.id, summary: `${p.changes.length} change${p.changes.length === 1 ? '' : 's'} accepted` },
        result: { status: 'ACCEPTED', receiptId, components: b.check.components },
      };
    },
    { sleep: deps.sleep },
  );

  const r = out.result;
  if (r.status === 'ACCEPTED') {
    if (!r.idempotent) await supersedeOlder(deps, r.receiptId, r.components);
    return { ok: true, code: 'OK', state: 'ACCEPTED', receiptId: r.receiptId, idempotent: !!r.idempotent, ...AUTHORITATIVE };
  }
  if (r.status === 'NEEDS_APPROVAL') {
    const p = await deps.store.get('proposal', proposalKey(p0.id));
    if (r.invalidated.length && (p.state === 'READY' || p.state === 'PENDING_APPROVAL')) {
      const approvals = { ...p.approvals };
      for (const a of r.invalidated) delete approvals[a];
      await transition(deps.store, p, { state: 'PENDING_APPROVAL', approvals, invalidations: [...p.invalidations, ...r.invalidated.map((/** @type {string} */ a) => ({ accountId: a, at: deps.now(), reason: 'CONSEQUENCES_CHANGED' }))] }).catch((e) => {
        if (!(e instanceof TxnConflictError)) throw e;
      });
    }
    return { ok: false, code: 'NEEDS_APPROVAL', state: 'PENDING_APPROVAL', summary: r.invalidated.length ? 'Something changed since it was approved. It needs approval again.' : 'Waiting for approvals.', ...AUTHORITATIVE };
  }
  if (r.status === 'CONFLICTED') return conflicted(deps, principal, p0.id, r.check);
  return { ok: false, code: 'STATE', state: r.status, summary: `This proposal is ${String(r.status).toLowerCase()}.` };
}

/**
 * Record the conflict and disclose it under A4.
 * @param {Deps} deps @param {string} principal @param {string} proposalId @param {any} check
 */
async function conflicted(deps, principal, proposalId, check) {
  const proof = check.verdict?.proofs?.[0];
  const proofCids = proof ? [...new Set(proof.edges.map((/** @type {any} */ e) => e.cid).filter(Boolean))].sort() : [];
  for (let i = 0; i < 3; i++) {
    const p = await deps.store.get('proposal', proposalKey(proposalId));
    if (p.state !== 'READY' && p.state !== 'PENDING_APPROVAL') break;
    try {
      await transition(deps.store, p, { state: 'CONFLICTED', conflict: { at: deps.now(), components: check.components, proofCids, reason: check.reason } });
      break;
    } catch (e) {
      if (!(e instanceof TxnConflictError)) throw e;
    }
  }
  const state = await readHead(deps.store);
  const vm = await visibleModel(deps.oracle, principal, state);
  const prop = await deps.store.get("proposal", proposalKey(proposalId));
  // The caller's own additions are their input: always visible to them.
  const own = new Set(prop.changes.filter((/** @type {any} */ c) => c.op === "add").map((/** @type {any} */ c) => c.commitment.id));
  const allVisible = vm.oracleErrors === 0 && proofCids.length > 0 && proofCids.every((c) => vm.visibleCids.has(c) || own.has(c));
  if (allVisible) {
    // Disclose the proof as found on the caller-visible post-change graph (D0).
    const byId = new Map(vm.model.commitments.map((c) => [c.id, c]));
    for (const ch of prop.changes) {
      if (ch.op === "edit" && byId.has(ch.cid)) byId.set(ch.cid, { ...byId.get(ch.cid), value: ch.value });
      if (ch.op === "add") byId.set(ch.commitment.id, ch.commitment);
    }
    // Only the affected work, as the check itself: a conflict elsewhere is not the reason.
    const involved = proofCids.flatMap((c) => (byId.has(c) ? touchedEvents(byId.get(c)) : []));
    const { graph: g } = affectedGraph({ events: vm.model.events, commitments: [...byId.values()] }, involved);
    return {
      ok: false,
      code: 'CONFLICTED',
      state: 'CONFLICTED',
      reason: check.reason,
      summary: check.reason === 'OUT_OF_RANGE' ? 'This change would need dates outside 2000–2100.' : 'Accepting this would make the commitments impossible.',
      proof: summarize(g, analyze(g)).proofs[0] ?? null,
      ...AUTHORITATIVE,
    };
  }
  const component = check.components[0] ?? 'none';
  const rl = await hit(deps.store, { bucket: `restricted:${component}`, principal, ...RESTRICTED_LIMIT, now: deps.now() });
  await deps.store
    .transact([{ op: 'set', entity: 'audit', key: `aud:${ulid(deps.now())}`, value: { at: deps.now(), kind: 'CONFLICTED_RESTRICTED', principal, proposalId, component, limited: !rl.allowed } }])
    .catch(() => {});
  if (!rl.allowed) return { ok: false, code: 'RATE_LIMITED', summary: 'Too many attempts. Try again later.', ...AUTHORITATIVE };
  return {
    ok: false,
    code: 'CONFLICTED_RESTRICTED',
    state: 'CONFLICTED',
    summary: "This change conflicts with commitments you don't have access to. Ask the owners of the affected work to review it.",
    ...AUTHORITATIVE,
  };
}

/** Older ACTIVE receipts that cover any of these components become SUPERSEDED (best effort). */
async function supersedeOlder(/** @type {Deps} */ deps, /** @type {string} */ receiptId, /** @type {string[]} */ components) {
  const fresh = await deps.store.get('receipt', receiptId);
  const rows = await deps.store.query('receipt', { attr: 'lifecycle', equals: 'ACTIVE', limit: 200 });
  const comps = new Set(components);
  for (const r of rows) {
    if (r.key === receiptId || r.value.seq >= fresh.seq) continue;
    if (!r.value.body.components.some((/** @type {string} */ c) => comps.has(c))) continue;
    await deps.store
      .transact([{ op: 'set', entity: 'receipt', key: r.key, value: { ...r.value, lifecycle: 'SUPERSEDED', supersededBy: receiptId }, cond: [{ attr: 'lifecycle', op: 'equalTo', value: 'ACTIVE' }] }])
      .catch((/** @type {any} */ e) => {
        if (!(e instanceof TxnConflictError)) throw e;
      });
  }
}

/** Proposer withdraws. */
export async function withdraw(/** @type {Deps} */ deps, /** @type {string} */ principal, /** @type {string} */ proposalId) {
  requirePrincipal(principal);
  const p = await loadForParticipant(deps, principal, proposalId);
  if (p.proposerId !== principal) throw new ImpasseError('FORBIDDEN', 'Only the proposer can withdraw.');
  if (!['PENDING_APPROVAL', 'READY', 'CONFLICTED'].includes(p.state)) return { ok: false, code: 'STATE', state: p.state };
  await transition(deps.store, p, { state: 'WITHDRAWN' });
  return { ok: true, code: 'OK', state: 'WITHDRAWN' };
}

/** Sweep: expire overdue proposals (CAS on stateVersion). */
export async function expireProposals(/** @type {Deps} */ deps) {
  let n = 0;
  for (const st of ['PENDING_APPROVAL', 'READY', 'CONFLICTED']) {
    const rows = await deps.store.query('proposal', { attr: 'state', equals: st, limit: 200 });
    for (const r of rows) {
      if (r.value.expiresAt > deps.now()) continue;
      try {
        await transition(deps.store, r.value, { state: 'EXPIRED' });
        n++;
      } catch (e) {
        if (!(e instanceof TxnConflictError)) throw e;
      }
    }
  }
  return n;
}
