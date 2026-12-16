---
name: commitment-preflight
description: Check whether a date, deadline or dependency can be promised before anyone commits to it, and explain why a plan or launch is impossible and what the earliest provable date is. Use for "can we promise", "is this date possible", "why is this impossible" and "what sets the date".
allowed-tools: impasse-check-commitment impasse-list-scopes impasse-scope-status impasse-explain impasse-resolutions impasse-simulate
---

# Commitment pre-flight

Feasibility is decided only by the Impasse solver through these actions. Never estimate it yourself.

## A specific promise ("Can Sales promise Acme Feb 3 for SALES-88?")

1. Call `impasse-check-commitment` with `kind` (DEADLINE for "by a date", RELEASE for "not before a date", PRECEDENCE for "N days after another issue", DURATION for "takes N days"), `issueKey`, and `date` or `days` (and `fromIssueKey` for PRECEDENCE). Dates are YYYY-MM-DD.
2. If the result is IMPOSSIBLE, say so plainly with the gap in days and the earliest provable date (with weekday), then list the proof lines exactly as returned. Do not add lines.
3. If it HOLDS, say it is mathematically possible under current commitments, and that this is not a delivery forecast.
4. Nothing is recorded by this check. Say so if the user asks whether anything changed.

## A whole plan ("Why is the Atlas launch impossible?")

1. If you do not have a scope id, call `impasse-list-scopes` and pick the scope the user named. If none matches, say no visible scope matches; do not guess.
2. Call `impasse-scope-status`, then `impasse-explain` for the line-by-line proof and sources.
3. If the user wants options, call `impasse-resolutions`. Report the certainty label of each option exactly as returned, for example "Fewest negotiated days — proven", "Lowest weighted negotiation cost — proven" or "Verified to hold". Never upgrade "Verified to hold" to a claim of optimality.
4. To try a variation, call `impasse-simulate` with `relax` as a JSON object of commitment id to days. Simulations record nothing.

## Every result

- `basis: caller_visible` means it covers only commitments the user can view, and that acceptance is checked against the full ledger and may be refused. Say this once per answer.
- Conditional results name unconfirmed readings; name them too. Missing sources make a HOLDS incomplete; say how many could not be read.
- Errors: `AUTHZ_UNAVAILABLE` or `SOURCE_AUTH_UNAVAILABLE` mean Impasse could not confirm the user's access; ask them to retry later. `INVALID_INPUT` means fix the input and retry once. `RATE_LIMITED` means wait.
