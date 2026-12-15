// @ts-check
/** "What needs my approval?" Listing only (index query, L5); every item is re-checked by key. */
import { approvalView } from './negotiation.js';
import { ImpasseError } from '../store/errors.js';

/** @param {any} deps @param {string} principal */
export async function inbox(deps, principal) {
  const reqs = await deps.store.query('approval_req', { attr: 'approverId', equals: principal, limit: 50 });
  const out = [];
  for (const { value } of reqs) {
    if (out.length >= 20) break;
    try {
      const v = await approvalView(deps, principal, value.proposalId);
      if ((v.state === 'PENDING_APPROVAL' || v.state === 'READY') && v.youMustApprove) out.push(v);
    } catch (err) {
      if (!(err instanceof ImpasseError)) throw err;
    }
  }
  return out;
}
