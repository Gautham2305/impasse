---
name: negotiate-resolution
description: Turn a way out of an impossible plan into an agreement - propose changes to negotiable commitments, collect owner approvals bound to the exact version, accept against the full ledger, and check the resulting receipt. Use for "propose", "what needs my approval", "approve", "accept" and "is this agreement still valid".
allowed-tools: impasse-resolutions impasse-simulate impasse-propose impasse-inbox impasse-approve impasse-accept impasse-verify-receipt
---

# Negotiate a resolution

## Propose

1. Start from `impasse-resolutions` (or an `impasse-simulate` the user liked). Only negotiable commitments can change; hard ones change only at their source.
2. Show the user the exact changes and ask them to confirm. Then call `impasse-propose` with `changes` as a JSON array, for example `[{"op":"edit","cid":"c:9001:ab12","value":7}]`, and a fresh `idempotencyKey`.
3. Tell the user who must approve (the owners of the changed commitments).

## Approve (only the signed-in user's own approvals)

1. Call `impasse-inbox`. Show the exact changes, the consequences for this user, and the binding code.
2. Approve only after the user explicitly says to approve that revision. Then call `impasse-approve` with `decision: approve` and the `bindingHash` from the inbox. Never approve on the user's behalf without that confirmation.
3. If the result is `BINDING_CHANGED`, the proposal or the ledger changed since the user reviewed it. Call `impasse-inbox` again and show the new version; never reuse an old binding.
4. Approval covers the whole agreement, including commitments the user may not be able to view. Say so.

## Accept

1. Call `impasse-accept`. Its result is authoritative (`basis: authoritative`).
2. `ACCEPTED`: report the receipt id. `CONFLICTED`: report the returned proof. `CONFLICTED_RESTRICTED`: say it conflicts with commitments the user cannot view; do not speculate. `BUSY_RETRY`: wait a moment and call accept once more.

## Check a receipt

Call `impasse-verify-receipt` with `receiptId`. It is valid only when integrity, math, authorization, freshness and lifecycle all pass. If not valid, name each failing dimension (for example "awaiting re-approval from Legal" or "stale: Engineering estimate changed"). Write-back status is separate and never makes a receipt valid or invalid. A receipt the user cannot fully view is reported as not found.
