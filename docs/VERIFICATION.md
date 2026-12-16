# Impasse verification record

Single source of truth for claims (blueprint §14.4, A7). Only the **Measured** column may be quoted.
The in-memory store used by `npm test` is **not** evidence of Forge guarantees.

## Spikes

| ID | Question | Target | Measured | Evidence | Date |
|---|---|---|---|---|---|
| S1 | Failed `equalTo` condition rolls back the whole CE transaction | Other write absent | **PASS**: side write absent; `ForgeKvsError` `CONDITIONAL_CHECK_FAILED`, status 400 | `evidence/s1-s9-2026-12-15.jsonl` | 2026-12-15 |
| S1 | `notExists` on an existing key fails | Fails | **PASS**: same error shape | same | 2026-12-15 |
| S1 | Failed `check` op rolls back | Other write absent | **PASS** | same | 2026-12-15 |
| S1 | Successful `equalTo` CAS | Commits | **PASS**: version 1 → 2 | same | 2026-12-15 |
| S1 | Large `any` value in a transaction | 200 KiB head fits | **PASS** at 200 KiB and 230 KiB; 250 KiB rejected `CONTENT_TOO_LARGE` 413, limit reported as 245,760 characters per key | same | 2026-12-15 |
| S1 | 20 concurrent CAS on one key, one invocation | Exactly one winner | **PASS**: 1 winner, 19 `CONDITIONAL_CHECK_FAILED` | same | 2026-12-15 |
| S1 | Store adapter maps condition failure to `TxnConflictError` | Yes | **PASS** | same | 2026-12-15 |
| S1 | Index query after write | Eventually consistent (docs) | Visible immediately and after 2 s in one trial; **decisions still never read indexes** (L5) | same | 2026-12-15 |
| S9 | Ed25519 via `node:crypto` in the Forge runtime | Works | **PASS**: runtime Node v24.24.0 arm64; tampered message rejected | same | 2026-12-15 |
| S9 | `kvs.setSecret`/`getSecret`/`deleteSecret` | Round trip | **PASS**; deleted secret reads as `undefined` | same | 2026-12-15 |
| S9/L14 | 5 concurrent keyring initializations | One active kid | **PASS**: 1 distinct kid; sign + verify OK; tampered hash `BAD_SIGNATURE` | same | 2026-12-15 |
| S2 (Rovo) | `asUser()` and account identity in actions called from Rovo chat | Present | **PASS**: `impasse-list-scopes` invoked, channel `rovo`, `context.principal.accountId` present, as-user Jira request HTTP 200 | `evidence/s2-rovo-2026-12-16.jsonl` | 2026-12-16 |
| S2 (Rovo) | Agent calls the tool rather than answering from its prompt | Always | **FAIL on first attempt**: "List my Impasse scopes" produced no action call (no log line in 12 h); the explicit prompt did call it. Prompt hardened; to be re-measured | `forge logs` | 2026-12-16 |
| S2 (MCP) | `asUser()` and account identity in actions called from an external MCP client (Cursor, OAuth) | Present | **PASS**: all 11 tools discovered by the client; `impasse-list-scopes` returned `OK`; `context.principal.accountId` present; as-user Jira request HTTP 200 | `evidence/s2-mcp-2026-12-16.jsonl` | 2026-12-16 |
| S5 | Custom UI + `@atlaskit` under default CSP, eligibility, bundle size | Pass | Not run | — | — |
| S7 | Restricted issue and page hidden from a second user | Hidden | Not run (needs second account) | — | — |

Note on S1 scope: these checks exercise CE transaction semantics directly. L1 below exercises the ledger code path.

## Live tests

| ID | Test | Pass condition | Measured | Evidence | Date |
|---|---|---|---|---|---|
| L1 | 20 pairwise-conflicting agent accepts **across 20 separate invocations** (parallel web-trigger calls), real ledger code on Forge CE (isolated key namespace) | One kind wins; other refused; ledger feasible; journal contiguous | **PASS**: 10 OK (all kind X), 10 CONFLICTED (all kind Y), head v11, journal contiguous, nothing beyond head, ledger HOLDS; every accept decided in 1 round | `evidence/l1-2026-12-16.jsonl` | 2026-12-16 |
| L1 | Same, 20 accepts under `Promise.all` **in one invocation** | Same, plus duplicate accepts idempotent | First run **FAIL** (safety held: only X accepted, ledger HOLDS, journal contiguous; but 3 accepts surfaced a raw `TRANSACTION_CONFLICT` error and 3 thrown `BUSY_RETRY` were not retried). Fixed: `TRANSACTION_CONFLICT` classified as a retryable conflict (all writes CAS-guarded). Re-run **PASS**: 10 OK, 10 CONFLICTED, head v11, journal contiguous, max 2 rounds; 20 duplicate accepts of a winner returned the same receipt, head unchanged | same | 2026-12-16 |

| L6 | Same job enqueued 5× concurrently (Forge CE, isolated namespace) | One job | **PASS**: 1 created of 5; 6 concurrent claims → 1 owner | `evidence/live-recovery-negotiation-2026-12-16.jsonl` | 2026-12-16 |
| L15 | Expired lease: worker 1 lease 0.8 s, reclaimed after 1.2 s, then worker 1 commits | Late commit rejected atomically with its result | **PASS**: early reclaim refused; fences 1→2; late commit `FENCED`, its result not written; late failure report `FENCED`; worker 2 result stored; job SUCCEEDED | same | 2026-12-16 |
| L10 | 20 concurrent reservations of 777 µ$ against a 10,000 µ$ ($0.01) cap (storage only; no LLM call) | Never exceeded | **PASS**: 12 granted, reserved 9,324 ≤ 10,000; others LLM_BUDGET_EXHAUSTED (7) or BUSY_RETRY (1) | same | 2026-12-16 |
| A3 | Settle and sweep racing on one reservation | Exactly one applies | **PASS** for the order observed (settle won; sweep settled the 11 other open reservations at worst case; reserved 0). The opposite order was not observed live; it is covered only by local tests | same | 2026-12-16 |
| L14 | 6 concurrent key initializations, then 4 concurrent rotations | One keyring; contiguous versions | **PASS**: all 6 saw the same active kid, keyring v1; rotations → v2 with 2 keys (one rotation won, the rest returned the winner) | same | 2026-12-16 |
| L4 | Stale approval on the real ledger code (bundled Atlas sample, not live Jira/Confluence sources) | Material change invalidates; non-material keeps | **PASS**: unrelated change kept Legal's binding; estimate 12→11 left proposal PENDING after Marketing approved; Legal's old binding refused `BINDING_CHANGED`; re-approval → ACCEPTED | same | 2026-12-16 |
| L13 (ledger part only) | Atlas IMPOSSIBLE → resolution approved by both owners → accepted | HOLDS, receipt valid | **PASS** on the bundled sample: IMPOSSIBLE → HOLDS; receipt integrity VALID, math PROVEN, authorization APPROVED, freshness CURRENT, lifecycle ACTIVE | same | 2026-12-16 |
| L13 (live sources) | Atlas journey on real labelled Jira issues and a Confluence page: discovery, reading confirmation, contradiction, levers, simulation, negotiation, approval, receipt, Jira source change → STALE → BROKEN, second resolution | Every step as expected; receipts verify | **PASS** (run `l131797434914`, 31/31 steps, 25.3 s, development 4.0.0): PLAT-33515–33518 and Confluence page 5275649 (space EO), labelled; discovery 4 issues, 8 commitments, 2 readings to confirm; before confirmation "Impossible if 2 unconfirmed readings are right"; after confirmation **Impossible by 5 days, earliest Sat Feb 6 2027**, 7-commitment proof spanning Jira fields, Jira links and the page text; combined lever option "Fewest negotiated days — proven" (5 days); simulation Legal 10→7 + 2-day overlap HOLDS (caller-visible); proposal → approval → ACCEPTED (authoritative, sources re-read); receipt VALID on all five dimensions; Jira estimate 12→14 → receipt STALE (`from 12 to 14`) → revalidation BROKEN → Impossible by 2 days (earliest Wed Feb 3); second resolution (promise → Feb 3) ACCEPTED, receipt valid and hash-chained to the first. Both exports verified offline with `tools/verify-receipt.mjs`: integrity VALID, math PROVEN, exit 0 (key unpinned: embedded key, fingerprint `e033020601c65f83`); a tampered copy fails (INVALID, FAILED). **Limitations:** every step ran as the app's account (owner of all test data, single approver); sources and the visibility oracle were read as the app, not as a user (the as-user path is S2 and the UI); multi-owner approval is covered by L4 and in-process tests | `evidence/live-l13-l16-2026-12-16.jsonl` (raw receipts in `evidence/raw/`, not committed) | 2026-12-16 |
| L16 (manual step) | Developer clicks **Apply to Jira** on the receipt | Due date changes under the developer's account | **Reported by the developer** (2026-12-16, not observed by the agent): PLAT-33514 due date changed Mar 5 → Mar 8 2027 under their account, confirmed by them in Jira's history. Preparation was run `l161797434281` (PLAT-33513 blocks PLAT-33514, labelled `impasse-test`) | `evidence/live-l13-l16-2026-12-16.jsonl` (preparation) | 2026-12-16 |
| L16 (read-back) | Persisted value, Jira history, receipt write-back and freshness, second apply | Value persisted; one change, by the developer; receipt APPLIED and CURRENT; no second write | **PASS** (run `l161797437376`, development 4.1.0, read as the app): PLAT-33514 `duedate` = 2027-03-08; changelog has exactly one `duedate` entry (2027-03-05 → 2027-03-08) authored by the issue's assignee (the developer); receipt `rcpt:01M9ZR8J0S804YF50GXTBKQCV8` write-back APPLIED, Valid on all five dimensions before and after a source re-read; a second apply through the real service on the live outbox record returned APPLIED with 0 Jira port calls and no new history entry. **Limit:** the second apply ran in the harness, not by a second click (the UI disables the button once APPLIED) | `evidence/live-l16-2026-12-16.jsonl` | 2026-12-16 |
| L16 (negative cases) | Pre-check conflict; permission loss | Conflict never overwritten; no write without edit permission | **NOT RUN live.** Needs an edit between accept and apply by the clicking user, and an issue the user can see but not edit (second account or project role change). Local tests only (`test/writeback.test.js`) | — | — |
| Search diagnosis | Why the app's newest-issue JQL search returned nothing while direct reads worked | Cause identified | **Cause found** (runs `src1797432918`, `src1797433971`, as the app): direct read 200; `key =`, `project =`, `id in`, `created >= -30d/-365d/-3650d` and `created >= "2000-01-01"` all return issues; only `created >= -36500d` returns 0 issues with HTTP 200 and no error message (with and without ORDER BY). Fixed: the newest-issue query uses `created >= "2000-01-01"`. Access was never the problem | `evidence/live-l13-l16-2026-12-16.jsonl` | 2026-12-16 |
| L16b | Notification comments on Jira, as the app, on test issue PLAT-33510 named by the developer: post once, re-run, forced duplicate, cleanup | 1 comment after 2 runs; duplicate removed; 0 left | **PASS** (run `n1797431729`): first run POSTED; second ALREADY_POSTED (marker found through the comment property); 1 comment after two runs; a forced second marked comment was removed by the third run (duplicatesRemoved 1, older kept); cleanup deleted the last one, 0 left. An earlier run without a key stopped at `NO_ISSUE` (the app's newest-issue JQL search returned nothing) and posted nothing | `evidence/live-notify-2026-12-16.jsonl` | 2026-12-16 |

Visual validation of the UI surfaces (Proof Canvas page, issue panel, admin page, Confluence macro): **NOT DONE**. Deployed and lint-clean only; not yet viewed in a browser.

Scope of the L1 claim: linearizable accepts through one installation's ledger head under the load above
(20 concurrent writers). Throughput limits beyond that are not measured.

## Platform observations

| Observation | Measured | Date |
|---|---|---|
| `forge lint` | No issues | 2026-12-15 |
| Runs on Atlassian eligibility (development deploys 2.0.0, 2.1.0, 2.2.0) | Reported eligible by `forge deploy` | 2026-12-15 |
| Hourly `scheduledTrigger` sweep runs on both installations (Jira, Confluence) | Sweep log lines present, `swept:0` | 2026-12-16 |
| Installed products | Jira and Confluence (development, one-atlas-shxs) | 2026-12-16 |
| CE key pattern | Keys must match `[a-zA-Z0-9:._ -#]`; `~` rejected with `INVALID_KEY` 400 | 2026-12-16 |
| Concurrent CE transactions in one invocation | Can fail with code `TRANSACTION_CONFLICT` (in addition to `CONDITIONAL_CHECK_FAILED`) | 2026-12-16 |
| Custom UI global page (static CSS + tokens, no custom CSP), development 2.5.0–2.8.0 | Reported eligible for Runs on Atlassian by `forge deploy` | 2026-12-16 |
| `rovo:skill` × 2 (Preview) with action dependencies, development 2.11.0 | `forge lint` clean; deploy and manifest validation accepted. Agent use of the skills not yet observed | 2026-12-16 |
| `write:jira-work` added (write-back and notification comments), development 3.0.0 | Deploy required `--approve MAJOR_VERSION_RULE` (scope change = major version); Jira and Confluence installations upgraded with `forge install --upgrade`; reported eligible for Runs on Atlassian | 2026-12-16 |
| Installed scopes (development) | `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app`, plus the development-only test-data scopes `write:page:confluence`, `read:space:confluence` (4.0.0, `gen-manifest --confluence-test-data`, authorized by the developer; deploy needed `--approve MAJOR_VERSION_RULE`, both installations upgraded; eligible for Runs on Atlassian). Production manifests never include them (test in `test/manifest.test.js`) | 2026-12-16 |
| Jira "Blocks" link creation as the app | The first orientation tried was reversed on read-back; the helper deleted it and created the other orientation, verified by reading the links back (`inward=blocker,outward=blocked`) | 2026-12-16 |
| Jira project PLAT assigns new issues to a default assignee | Issues created by the app came back assigned (`autoAssigned: true`), which made someone other than the app the owner of their commitments; the test-data helper now unassigns them (`PUT …/assignee` with `accountId: null`, 204). Earlier partial run left PLAT-33511/33512 assigned to the default assignee (labelled `impasse-test`) | 2026-12-16 |

## Observations

- External MCP payload carries `context.{cloudId, moduleKey, userAccess}` (no `agentId`, no `accountId`); Rovo chat payload additionally carries `agentId` and `accountId`. The channel label is derived from `agentId` presence (label only).
- Rovo action payload carries `context.{accountId, agentId, cloudId, moduleKey, userAccess}`. Impasse ignores these for identity and uses only the Forge `context.principal.accountId` (blueprint §6.1).

## LLM spend ledger (cap $5.00 total, dev cap $2.50)

| Date | Purpose | Calls | Spend | Source |
|---|---|---|---|---|
| — | No LLM calls made | 0 | $0.00 | — |
