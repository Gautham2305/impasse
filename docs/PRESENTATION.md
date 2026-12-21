# Impasse: presentation package

For the Devpost submission and the demo video (under 5 minutes). Every number here is from [VERIFICATION.md](VERIFICATION.md); "live" means observed on the development site, not production.

## One line

Teams write commitments in a dozen places. Nobody checks whether they fit together until a launch slips. Impasse proves whether they can all hold, shows why not, and negotiates the smallest fix, for people in Jira and for AI agents over MCP.

## Differentiators

1. **Proof, not prediction.** The verdict comes from a solver over the actual commitments. An impossible plan comes with a numbered chain of commitments whose sum exceeds the promise, and an independent verifier re-checks every proof. No estimate of "risk".
2. **Exact numbers.** "Impossible by 5 days, earliest provable Sat Feb 6." Resolutions say exactly what changes, and "proven" appears only when a lower bound shows that nothing smaller works.
3. **Sources stay the truth.** Every commitment links to the Jira field, link or Confluence sentence it came from. Free-text readings need their owner's confirmation. A changed source makes receipts stale, then revalidates them.
4. **Agreements you can check without trusting Impasse.** Ed25519-signed receipts, valid only when integrity, math, authorization, freshness and lifecycle all pass. An open-source verifier checks them offline.
5. **Agents can't over-promise.** Agents use the same 11 tools over Rovo and MCP, with the user's own permissions. Two agents racing to promise conflicting dates get exactly one acceptance; the other gets a proof naming the first.
6. **Nothing leaks.** Every answer is computed from what the caller can view. A conflict with something hidden is reported as `CONFLICTED_RESTRICTED`, with no details, and is rate-limited so it can't be used to probe.
7. **Deterministic and free to run.** No LLM in the decision path, no egress, Runs on Atlassian eligible.

## Demo script (4 min 40 s)

Rehearse once on the site first. The Jira-rendered UI has not been visually checked by the developer since the last changes (see "Limits").

| Time | Screen | Say |
|---|---|---|
| 0:00 | Jira, four issues and a Confluence policy page | "Engineering says 12 days from January 8. Legal needs 10 days after Engineering. Marketing needs 7. Sales promised February 1. Each team is reasonable." |
| 0:25 | Impasse home → New analysis → pick the project and the policy page → Preview → Create analysis | "Impasse reads the fields, the links and the sentences on the policy page. It reads text, but it doesn't trust its own reading: the page owner confirms." Show *Impossible if 2 unconfirmed readings are right*, then Confirm reading twice |
| 1:00 | Proof Canvas | "This promise can't be kept. Earliest feasible: Saturday, February 6, five days short." Hover markers 1–8: "This is the proof, a chain of real commitments, each linked to its source." |
| 1:40 | Explore changes: Legal alone (still 2 days short), then Simulate the combination | "Legal alone isn't enough. Legal takes 7 days and Marketing starts 2 days early: the original deadline is feasible, re-solved in milliseconds, and nothing is recorded yet." |
| 2:05 | Review proposed changes → Send proposal → Approvals → Approve → Receipt | "Only the owners of what changes can approve, and only what they can see. Accepted: here is a signed receipt, valid on all five checks." Optionally Apply to Jira |
| 2:45 | Claude Code over MCP | Ask "Can SALES-1 be done by Feb 3?" → IMPOSSIBLE with the proof. "Agents get the same answers, with the user's permissions." Mention the measured two-agent race: exactly one wins |
| 3:35 | Jira: Engineering estimate 12 → 14 days; back to Impasse | "Reality changed. The receipt is now stale, and revalidation says broken: impossible by 2 days, with the new proof." |
| 4:15 | Receipt → Check it yourself; verifier in a terminal | "Anyone can check the agreement offline. Prove it before you promise it." |

## Verified achievements (development site unless stated)

| What | Result |
|---|---|
| Full journey on real Jira issues and a Confluence page (L13) | 31/31 steps, live on 4.0.0 and again on 4.19.0 (2026-12-21) with as-of facts. Both receipts verified offline; a tampered copy fails |
| Atomic acceptance (L1) | 20 conflicting accepts across 20 separate invocations: exactly one kind wins, ledger consistent |
| Two clients, two users (L8) | Conflicting accepts from the assistant's MCP session and a second user's OAuth client: one ACCEPTED, the other refused with a proof naming both commitments |
| No disclosure (S7, L17, L3, as a second user) | A hidden issue reads exactly like a nonexistent one; restricted conflicts refused with no data; 6th attempt rate-limited; positive controls confirm the user still sees everything they are allowed to |
| Latency (L12) | Propose + accept p95 1,361 ms on a 200-issue, 411-commitment ledger (target 2,000 ms) |
| Generalization (local) | 12 generated datasets, 20–500 items, checked item by item against an independent reference: all pass; 500 items analysed in 24–36 ms |
| Tests | 251 automated tests; typecheck clean; secret scan clean |
| Agents | All 11 tools discovered and called from an external MCP client and from Rovo chat, acting as the signed-in user |

## Architecture

- **Forge, all native:** Custom UI global page (Proof Canvas), UI Kit issue panel, admin page and Confluence macro; Rovo agent with 2 skills; `rovo:mcp` exposing 11 tools; product events, a queue consumer and an hourly sweep.
- **Ledger:** Forge custom entities, with one compact head updated by compare-and-swap, a journal and fenced background jobs.
- **Math:** simple temporal network (difference constraints); negative-cycle proofs; independent verifier; resolutions with lower-bound certificates.
- **Authorization:** a visibility oracle checks every source as the calling user. Machine-readable answers say whether they are `caller_visible` or `authoritative`.
- **Receipts:** Ed25519, hash-chained, five-dimension validity, offline verifier.
- **Permissions:** `read:jira-work`, `write:jira-work` (apply agreed dates, as the user, only if unchanged), `read:page:confluence`, `read:confluence-content.summary`, `storage:app`. No egress, no remotes.

## Judging criteria alignment

Use the criteria exactly as worded on the Devpost page; this maps them to evidence.

- **Idea:** a new category, commitment verification, between planning tools (which forecast) and approval tools (which record), for humans and agents alike.
- **Implementation:** a solver with independently verified proofs, atomic ledger, signed receipts, as-user authorization everywhere, 251 tests, and live tests on a real site including a second user and a second client.
- **Impact:** every cross-team launch has this problem. Impasse catches it while it is cheap to fix, and gives agents a safe way to make promises on a team's behalf.

## MCP and agents bonus evidence

- `rovo:mcp` module with 11 tools. External client discovery and OAuth as-user calls (S2): `evidence/s2-mcp-2026-12-16.jsonl`.
- Two-client race with two different users: `evidence/live-l8-two-client-2026-12-21.jsonl`.
- Second-user security tests over MCP: `evidence/live-b-s7-2026-12-21.jsonl`, `live-b-l3-2026-12-21.jsonl`.
- Rovo agent calling Impasse actions as the user (S2 Rovo): `evidence/s2-rovo-2026-12-16.jsonl`.
- Open agent skill: `agent-skills/impasse/SKILL.md`.

## Limits (say them if asked)

- Time constraints only: no people-capacity model, no story points, calendar days only (8 hours of estimate = 1 day).
- English dated sentences only; ambiguous ones are flagged, never guessed.
- A scope is a snapshot of the issues its query matched; new issues are not added later.
- About 1,400–1,700 fully populated issues per site (one compressed 200 KiB ledger head, bounded at 900 KiB uncompressed so the slowest scope creation stays near 7 s); refused up front beyond that; one person at most 60%.
- The Rovo agent once answered without calling its tool on a vague prompt (S2); the prompt was hardened and not re-measured.
- The production installation and the Jira-rendered UI after the latest changes are covered in VERIFICATION.md's open items.
