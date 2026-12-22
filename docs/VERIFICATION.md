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
| S7 | Restricted issue and page hidden from a second user | Hidden | Not run. Second account and `LEGAL-1` now exist (see "Second-account setup"); no Impasse check as that user yet | — | — |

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
| L16 (negative cases) | Pre-check conflict; permission loss | Conflict never overwritten; no write without edit permission | Conflict: **PASS live** through L7(d) below (app-backed write port, not a UI click). Permission loss: **NOT RUN live** (needs an issue the user can see but not edit: second account or role change); local tests only (`test/writeback.test.js`) | L7 evidence | 2026-12-16 |
| L2 | Two scopes share the Legal approval; a change that holds for scope 1 breaks scope 2 (bundled sample, real Forge store, isolated namespace) | Rejected, naming scope 2's commitment | **PASS**: control without scope 2 ACCEPTED; with it CONFLICTED naming the scope 2 deadline, ledger unchanged and still HOLDS. Visibility is a test double | `evidence/live-l2-l5-l7-l11-2026-12-16.jsonl` | 2026-12-16 |
| L5 | Jira due date edited between the accept-time fingerprint check and the commit (labelled PLAT-33519/33520, edit injected by the harness) | Receipt not valid beyond one sweep | **PASS** (run `l51797439299`): accepted on the pre-edit value and valid before the sweep (the documented window); after one sweep STALE (`CHANGED` 03-08 to 03-12), superseded, not valid | `evidence/live-l2-l5-l7-l11-2026-12-16.jsonl` | 2026-12-16 |
| L7 | Apply to Jira interrupted on real fields (PLAT-33521/33522): lost response, failed read-back, crash after write, edit between accept and apply | No second write; no overwrite | **PASS** (run `l71797439361`, 12/12): (a) CONFIRMED_BY_READ_BACK; (b) AMBIGUOUS then APPLIED, 1 write; (c) held during lease, then APPLIED, 1 write; (d) CONFLICT, value untouched. The write port is app-backed with injected failures; comment de-duplication is L16b | `evidence/live-l2-l5-l7-l11-2026-12-16.jsonl` | 2026-12-16 |
| L11 | Policy page reworded 10 to 12 days with the event not applied to this ledger (test page 5341185, space EO) | The fallback picks it up | **PASS** (run `l111797439422`): hourly-sweep logic (called directly by the harness) recorded the new rule as an UNCONFIRMED replacement; old receipt STALE and superseded. Opening the scope did not pick it up in this run (poll-on-open was missing; added afterwards, see below) | `evidence/live-l2-l5-l7-l11-2026-12-16.jsonl` | 2026-12-16 |
| L12 | 200 issues (411 commitments), generated plan, real Forge store, isolated namespace | analyze p95 <= 3 s; accept p95 <= 2 s | **PASS** (run `l121797441244`): analyze p50 22 / p95 75 ms (n=20); scope view p50 974 / p95 1179 ms (n=10); propose + accept p50 1782 / p95 1898 ms (n=20, 20/20 accepted). **Excludes** Jira/Confluence source re-reads and permission calls (static double), and phases were spaced 65 s apart for the storage rate limit. An earlier run (`l121797439484`) failed with `RATE_LIMIT_EXCEEDED` 429; batched reads and the pauses were both added before the passing run, so the cause is not isolated. Client re-solve timing not measured | `evidence/live-l12-2026-12-16.jsonl` | 2026-12-16 |
| L8 | External MCP client, end to end (check, propose, accept, verify, race) | Works against the installation's ledger | **PASS with one caveat** (development 4.9.0/4.10.0, after the shared-installation migration): `list-scopes` returned the two Jira-recorded scopes; `scope-status` HOLDS; `verify-receipt` on the pre-migration L16 receipt returned Valid (same key); `propose` (add a ceiling on PLAT-33514) → `accept` → new receipt Valid and chained to the old one; two proposals that are each fine alone (deadline Feb 1, release Feb 15) accepted at the same moment: exactly one ACCEPTED, the other CONFLICTED with a 14-day proof. `check-commitment` by issue key failed live (NOT_FOUND) until the key lookup was fixed (id-only search returns no key); after 4.10.0 it returns Holds. **Caveat:** the race was two concurrent calls from ONE client, not two separate clients | MCP transcript (not saved; ids above) and `evidence/live-rerun-shared-install-2026-12-16.jsonl` | 2026-12-16 |
| Migration | One installation across Jira and Confluence (Jira required, Confluence optional) | Same installation id, ledger, keys, receipts | **PASS** (inventory before/after): ledger version 9, graph hash `4c6777ea…`, head hash, signing key (public-key hash `8437d935…`, secret present), 2 scopes and the L16 receipt (hash, Ed25519 signature, math) identical; one installation id (`480ac34b…`) serves Jira and Confluence contexts, and MCP calls are served in the Confluence context of that installation | `evidence/migration-before-2026-12-16.jsonl`, `migration-after-2026-12-16.jsonl` | 2026-12-16 |
| Fail closed (disconnected product) | Confluence disconnected, then reconnected, over a ledger with page-anchored commitments (L13 run ledger) | Unreadable sources keep their commitments, marked unavailable; none deleted | **PASS** (probe on 8 commitments, 2 on a page): connected → 0 unavailable; disconnected → 2 unavailable (both page-based), 0 SOURCE_DELETED; reconnected → 0 unavailable | `evidence/live-source-availability-2026-12-16.jsonl` | 2026-12-16 |
| Rerun after migration | S1, L1, recovery, negotiation, L2, L5, L7, L11, L13, L16 re-read | As before | **PASS** except L16 re-read: the L16 receipt is now SUPERSEDED by the L8 agreement over the same commitments, so a second Apply is refused (correct, but the original expectation no longer applies) | `evidence/live-rerun-shared-install-2026-12-16.jsonl` | 2026-12-16 |
| L12 rerun | 200 issues / 411 commitments | analyze p95 ≤ 3 s, accept p95 ≤ 2 s | **MISS by 22 ms**: propose+accept p95 2,022 ms (target 2,000; first run 1,898 ms), analyze p95 62 ms, scope view p95 1,174 ms, 20/20 accepted. Single run; not investigated | `evidence/live-l12-rerun-shared-install-2026-12-16.jsonl` | 2026-12-16 |
| Search diagnosis | Why the app's newest-issue JQL search returned nothing while direct reads worked | Cause identified | **Cause found** (runs `src1797432918`, `src1797433971`, as the app): direct read 200; `key =`, `project =`, `id in`, `created >= -30d/-365d/-3650d` and `created >= "2000-01-01"` all return issues; only `created >= -36500d` returns 0 issues with HTTP 200 and no error message (with and without ORDER BY). Fixed: the newest-issue query uses `created >= "2000-01-01"`. Access was never the problem | `evidence/live-l13-l16-2026-12-16.jsonl` | 2026-12-16 |
| L16b | Notification comments on Jira, as the app, on test issue PLAT-33510 named by the developer: post once, re-run, forced duplicate, cleanup | 1 comment after 2 runs; duplicate removed; 0 left | **PASS** (run `n1797431729`): first run POSTED; second ALREADY_POSTED (marker found through the comment property); 1 comment after two runs; a forced second marked comment was removed by the third run (duplicatesRemoved 1, older kept); cleanup deleted the last one, 0 left. An earlier run without a key stopped at `NO_ISSUE` (the app's newest-issue JQL search returned nothing) and posted nothing | `evidence/live-notify-2026-12-16.jsonl` | 2026-12-16 |

Visual validation of the UI surfaces (Proof Canvas page, issue panel, admin page, Confluence macro): **NOT DONE**. The developer has since opened the surfaces for functional checks (see "Manual checks after the migration"); appearance, dark mode, accessibility and view states remain unvalidated.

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
| Confluence `avi:confluence:updated:page` trigger (S4) | Fired for a page update made by the app itself (hint logged, ignored as `not_tracked` because the page was tracked only in a test namespace). A trigger-driven refresh of a tracked page has not been observed | 2026-12-16 |
| Forge storage limits | Documented: 4,000 reads and 4,000 writes (10 KB units) per minute per installation. Commitment details are now read with `batchGet` (25 per request) instead of one at a time | 2026-12-16 |
| `forge lint` and TypeScript | A root `tsconfig.json` made `forge lint` fail on frontend files; the backend config is `tsconfig.backend.json`. Lint runs inside `forge deploy`, not in `npm run verify` | 2026-12-16 |

## Observations

- External MCP payload carries `context.{cloudId, moduleKey, userAccess}` (no `agentId`, no `accountId`); Rovo chat payload additionally carries `agentId` and `accountId`. The channel label is derived from `agentId` presence (label only).
- Rovo action payload carries `context.{accountId, agentId, cloudId, moduleKey, userAccess}`. Impasse ignores these for identity and uses only the Forge `context.principal.accountId` (blueprint §6.1).

## Defects found and fixed on 2026-12-16

| Defect | Fix | Verified |
|---|---|---|
| Scope view returned no owner or source for commitments (the ledger head does not carry them) | Details joined after the visibility filter | Local |
| Sentences with "Sep. 30, 2027" or "31.12.2027" were silently dropped by extraction | Sentence splitting | Local |
| A reworded page rule was marked deleted and the new wording never recorded, so the plan could report "holds" without it | Replacement reading recorded as UNCONFIRMED and kept in the scope | Local and L11 live |
| Poll-on-open (blueprint §5.6, §9.2) was not implemented | Opening a scope queues one source re-read per 5 minutes | Local only |

`npm run verify` (typecheck, tests, secret scan): 205 tests pass, 0 fail, which meets the AC1 test count. The issue panel and macro also lost a scope after a reworded rule; fixed, verified locally.

The owner-action panel (confirm or dismiss readings, declare levers, mark a promise) is built and deployed to development, **not visually validated**.

Open for the audit: an issue the app itself cannot read is treated as deleted at the source, which would drop its constraint. Not tested with issue-level security. (Since closed in code by the fail-closed change below.)

## Migration: two installations, two ledgers → one (2026-12-16, development only)

Found: the dev site had separate Jira and Confluence installations with separate storage; MCP was served by the empty Confluence one (see L8 history).

Done: inventory of both (Confluence: ledger v0, no keys, scopes, proposals or receipts, so nothing to preserve) → CLI updated to 16.2.0 → Confluence installation uninstalled → manifest `app.compatibility` (Jira required, Confluence optional; no new scopes) deployed → Confluence connected to the Jira installation. The Jira installation, its storage and signing key were never touched.

Not done / unchanged: no Marketplace licensing, production deploy or validation-app change. A multi-product app can only be a paid Marketplace listing (documented platform rule). Rovo chat and the Jira/Confluence pages were **not** exercised in this pass (the built-in browser was not signed in); only the shared installation id, the Confluence-context MCP path and the harness (Jira context) were observed.

Fail-closed changes (code, 205 tests): a commitment leaves force only when its source was read and no longer states it, its page is trashed (page reads now include trashed pages), or a delete event names it. Unreadable sources keep their value, are flagged unavailable, block accept (`SOURCE_UNAVAILABLE`), make receipts UNKNOWN and are never revalidated; a failed visibility check refuses the answer (`SOURCE_AUTH_UNAVAILABLE`). This closes the audit item "an app-unreadable issue is treated as deleted". A permanently deleted issue whose delete event was missed now blocks accept until handled; there is no owner action to clear it yet. Trashed-page evidence was not exercised live (would delete test data).

## Manual checks after the migration (2026-12-17, development, Edge, developer-reported)

Reported by the developer with screenshots or pasted text, not executed by me. This is NOT the visual validation in `MANUAL-UI-CHECK.md`, which remains not done.

| # | Check | Result | Limits |
|---|---|---|---|
| 1 | Jira app page (Apps → Impasse) | Loads, no error; lists both L16 apply-to-Jira scopes | Screenshots; no scope opened, no preview run |
| 2 | Issue panel on PLAT-33514 | Panel loads; shows Holds, the Feb 1 and Apr 30 agreements, the negotiable Mar 8 deadline and the PLAT-33513 dependency | No receipt shown in the panel; title truncated mid-word (cosmetic) |
| 3 | Jira admin page | Loads; ledger version 26 (2 KiB of 200 KiB); one active Ed25519 key `k_01M9X6VZ…` (same key as before migration); AI extraction off; no stopped jobs | Nothing changed. Version 26 vs 11 after L8: **explained** (2026-12-17): hourly sweeps write a no-op version per active receipt; 11 + 15 sweeps = 26. Integrity unaffected, cost and journal noise real; fix recommended, not applied. See `evidence/ledger-version-investigation-2026-12-17.md` |
| 4 | Confluence macro | "Impasse commitment" appears under `/` and inserts, showing "Configure this commitment" | Configuration and published rendering not tested. The edit left an autosaved draft; developer removed the macro and closed; page version history not checked |
| 5 | Rovo | Impasse agent listed; for "Can we promise 2027-01-15 for PLAT-33514?" it answered HOLDS with the non-forecast disclaimer and "Nothing has been recorded" | Single prompt. Function logs show the `impasse-check-commitment` action ran on channel `rovo`, as-user call status 200, installation `480ac34b…` (the shared one), code OK. The MCP check for the same question returns Holds. Rovo tool-calling reliability is not re-measured |

## Second-account setup (2026-12-18, development, developer-reported)

Preparation for S7, L3, L17 and L16 permission loss. Reported by the developer; not observed or read back by me. **None of those tests has been run.**

| Step | Reported result | Limits |
|---|---|---|
| Plan check in Atlassian Administration | Jira and Confluence on Enterprise Demo, one user each before the invite | — |
| Invite user B | Jira and Confluence User roles only, no admin privileges, no manually selected extra groups; no billing warning | Default groups not inspected; billing page not re-checked after the invite |
| User B sign-in | Separate Edge session; Jira loads | Confluence, Rovo and MCP as user B not tried |
| Restricted Jira issue | `LEGAL-1` created (instructed: team-managed project `LEGAL`, access Private, user B not added) | Project settings not read back |
| Native Jira access as user B | Access to `LEGAL-1` denied | Native Jira UI only. This is the fixture precondition, **not S7**: it says nothing about what Impasse returns to user B |

Not yet created: restricted Confluence page; a scope holding restricted and visible items; a visible-but-not-editable issue.

## Remaining security tests and outstanding fixes (2026-12-18)

| Item | State |
|---|---|
| S7 (stop rule), L3, L17, L16 permission loss | Not run |
| L8 race from two separate clients | Not run |
| Hourly no-op ledger writes | Cause identified; fix recommended, not applied |
| Missed delete event has no owner action (blocks accept) | Open |
| L12 accept p95 | Missed by 22 ms on rerun; deferred |
| Issue panel title truncation | Cosmetic; deferred |

Exact next steps are in `SESSION_HANDOVER.md` §6.

## Fixes of 2026-12-18 (local evidence only: not deployed, not observed on Forge)

`npm run verify`: typecheck, 215 tests pass, 0 fail, secret scan passed. The in-memory store is not evidence of Forge behaviour (A7).

| Item | Change | Local check | Live check still needed |
|---|---|---|---|
| Hourly no-op ledger writes | A job that observes no change completes under its fence in one transaction that only *checks* the head version; no new ledger version or journal entry | `test/sync-recovery.test.js` (version unchanged; reclaimed lease cannot finish; concurrent ledger change forces a retry) | Ledger version unchanged over two sweeps |
| **Found:** a source that came back unchanged stayed `unavailable` forever (receipts stuck UNKNOWN); a page restored at the same version stayed removed | The older-or-equal version skip no longer applies to a returning source | same file | Disconnect/reconnect, then read the stored flag |
| Missed delete event had no owner action | `release-source` resolver and "Unreadable sources" panel: owner (Jira admin if ownerless), explicit confirm, fresh read must still fail, caller must not be able to see the source; journalled `RELEASE_SOURCE`; a later successful read restores it | same file (refusals: non-owner, unconfirmed, source visible, source readable again, access check failing) | UI click on a deployed build |
| Issue reads used JQL `id in (…)` | Now `POST /rest/api/3/issue/bulkfetch` (documented to omit issues that are invisible or missing; same `read:jira-work` scope). A response with retriable `issueErrors` fails the read | `test/adapters.test.js` (request shape) | **Required before S7**: what Jira returns to user B for `LEGAL-1`; app read of a deleted issue. Whether the old JQL form returned HTTP 400 was not measured |
| Confluence restore events | Subscribed `avi:confluence:restored:page`; trash/restore hints are no longer dropped as duplicate jobs | hint tests | Trigger observed firing |
| L12 accept latency | Cause located by counting store calls locally: each accept reads about 411 commitment records in 17 batches, one after another. Batches now run 5 at a time (same number of reads) | `test/many.test.js` | One L12 run. **No latency improvement is claimed** |

Correction to the "Fail closed" row above: "reconnected -> 0 unavailable" was the count returned by that refresh, not the stored flag; because of the defect above the stored flag would have stayed set.

Platform limit (documentation, not measured): `avi:confluence:trashed:page` and `deleted:page` require `write:confluence-content`, a new scope that has not been requested. Trashed pages are detected by the hourly re-read; purged pages become unavailable until released.

Residual limit of release: if a source is hidden from both the app and the owner but still exists, the owner can release it. It is journalled and returns on the next successful read by the app.

## Live results of 2026-12-18 (development 4.11.0 – 4.13.0, deployed with Forge CLI)

| Check | Observed | Evidence |
|---|---|---|
| L12 rerun with bounded batch concurrency (run `l121797595963`, 200 issues / 411 commitments, same method as before) | **PASS**: propose+accept p50 1,197 / p95 1,361 ms (target 2,000; earlier 1,898 and 2,022); analyze p95 67 ms; scope view p95 520 ms (earlier 1,174); 20/20 accepted. One run. Same exclusions as the first L12 row | `evidence/live-l12-batch-concurrency-2026-12-18.jsonl` |
| Bulk fetch with an id that does not exist | 2 requested, 1 returned, no error (as the app). The earlier JQL `id in (...)` form also returned 1, so the suspected failure of the old query **did not occur** as the app; as user B still unmeasured | `evidence/live-s7-fixture-2026-12-18.jsonl` |
| S7 / L3 fixture (run `s7p1797595531`) | Created as the app: PLAT-33535 → LEGAL-1 → PLAT-33536 and page 6651906 in space EO; full and shared scopes. **The page is not restricted yet** | same |
| Account A baseline through the MCP tools | Both S7 scopes: `HOLDS`, `basis: caller_visible` (ledger version 56). Observed before the page restriction | observed in the client session, not saved to a file |
| Ledger version probe | 56 at 12:12Z. Whether the no-op fix holds needs a second reading after the hourly sweeps | `evidence/live-ledger-head-2026-12-18.jsonl` |

**Forge credential loss: cause identified.** CLI 16.2.0 restricts its credentials file by running `whoami.exe /user`. Under Git Bash that resolves to GNU `whoami`, which fails (`extra operand '/user'`, reproduced without touching the credentials), and the CLI's error path deletes the file (`cli-shared/out/auth/personal/credential-store.js`, `secureStorage`). Run `forge` only from PowerShell.

`tools/mcp-second-client.mjs` (second MCP client for L8 and L17) is tested against a local mock only.

## Later session of 2026-12-18: sweep, review, UI (development, deployed)

| Check | Observed | Evidence |
|---|---|---|
| Hourly sweep writes no ledger version for unchanged sources | **PASS (one sweep):** the 12:45Z sweep re-checked the active receipt (`reval:rcpt` = CURRENT, 22 jobs scheduled); ledger version 56 at 12:39Z, 57 at 12:49Z, and entry 57 is an `ACCEPT` made at 12:47Z. No `SOURCE_SYNC` since the fix was deployed | `evidence/live-sweep-no-op-2026-12-18.jsonl` |
| Put the S7 page in the private Legal space instead of restricting by hand | Not possible: the app cannot see that space. Stopped before creating anything | `evidence/live-s7-private-space-2026-12-18.jsonl` |
| Account A: proposal, approval, accept and receipt over the chain through `LEGAL-1`, via MCP | Receipt `rcpt:01MA4K3205JQR4BKAQY93H6NMT`, all five checks pass, ledger 57. This is the receipt B must get NOT_FOUND for | observed in the client session, not saved (contains account ids) |
| Second MCP client registration against Atlassian OAuth | Account B's first attempt failed: `invalid_request` / `Incorrect request parameters`. Cause per Atlassian's support article on custom MCP clients: `offline_access` was not requested (`read:me`, `read:account`, `offline_access` are all required). Fixed; the new request passes Atlassian's pushed-authorization validation, which checks client and redirect but **not scopes**, so consent is not yet proven. **S7, L3, L17 and two-client L8 are not run** | `test/mcp-second-client.test.js` |

**Defect found in review and fixed:** a scope's unparsed sources (for example `KEY:estimate`), recorded from the creator's view, were named in `missingSources` to every caller who could view the scope, without an issue-level check. They are now named only to callers who can view the anchor; entries recorded before this change are not named. Local tests (`test/status.test.js`); not exercised on Forge.

**UI, checked in a local preview only** (`static/app`, `npm run preview:mock`: real frontend, sample data from the real services, no Atlassian, no design tokens, light theme): at 375 px, fixed dark native form controls on a light page, a timeline whose gutter left almost no room for dates, a cramped proof list, controls under 24 px high, and a timeline not reachable by keyboard; day counts in approvals now read in words. After the fix the sample scope view measured no page overflow, no unnamed controls, no targets under 24 px and no text under 4.5:1. **Not checked inside Jira or Confluence, in dark theme, or with a screen reader.**

**Security review coverage gap:** review was by reading the code. The `forge-security-review` scanners (FSRT, OpenGrep) **did not run**: their Windows script fails under PowerShell 5.1 (`MaximumRetryCount`) and they need a binary download that was not authorized.

## Account B over MCP, first run (2026-12-18)

Account B approved the second client after `offline_access` was added, so that fix is confirmed. B had never allowed the Impasse app to act for them: `asUser()` failed with `NEEDS_AUTHENTICATION_ERR` (function logs). **Every S7 and L17 result of this run is void**, including the two refusals that looked like passes: B could see nothing at all. No restricted data appeared in any response (`evidence/live-b-no-consent-2026-12-18.jsonl`).

**Defect found and fixed:** the visibility check treated missing consent as "not visible" and the handlers swallowed the error, so Forge could never show its **Allow access** prompt: a user who had not already consented would see an empty app. The error now reaches the platform from the UI, and agent callers get `CONSENT_REQUIRED`. Local tests (`test/consent.test.js`); **the prompt itself is not yet observed on Forge**.

## Status at the end of the 2026-12-18 sessions (written 2026-12-21)

Code: `main` at `f0c1f88`, 227 local tests pass, secret scan clean, development deployment 4.16.0. Nothing here was run after 2026-12-18.

| Check | Status | Notes |
|---|---|---|
| L12 accept latency | Passed once on development | p95 1361 ms (target 2000); two earlier runs missed (1898, 2022 ms) |
| Hourly sweep writes no empty versions | Passed on one sweep | more sweeps would strengthen it |
| Bulk issue fetch / batch concurrency | Passed on development | |
| Account A end-to-end over MCP | Passed | receipt `rcpt:01MA4K3205JQR4BKAQY93H6NMT` valid, ledger 57 |
| S7, L17, L3, two-client L8 | **Not run to a result** | B's first run void (app not allowed by B); scripts in `tools/live-b.mjs` |
| L16 permission loss | **Not run** | needs a Jira permission change (ask first) |
| Consent prompt for new users | **Fix deployed, not observed** | `test/consent.test.js` local only |
| Visual validation in Jira/Confluence | **Not done** | local preview checks (375 px, light theme) are not that |
| FSRT / OpenGrep scanners | **Not run** | tool/script failure; code reviewed by reading only |
| Release flow, restore event in live UI | **Not run** | |

Unresolved: S7 page fixture not restricted (needs developer; scope change would be a major version); consent prompt behaviour for MCP/Rovo channels unknown. Authentication: Forge CLI worked via Terminal panel only; built-in browser cannot sign in to Atlassian; B's test client stopped and needs re-approval. Next steps are in `SESSION_HANDOVER.md` section 0d. All evidence files listed there are preserved unchanged.

## LLM spend ledger (cap $5.00 total, dev cap $2.50)

| Date | Purpose | Calls | Spend | Source |
|---|---|---|---|---|
| — | No LLM calls made | 0 | $0.00 | — |

## Final release sprint, 2026-12-21

Legend for this section: **Live dev** = observed on the development installation; **Local** = `npm test` (in-memory store, not evidence of Forge guarantees); **Not run** = not executed.

### Account B security tests (development 4.16.0 and 4.17.0, second MCP client authorized as B; B allowed the app in Jira first)

| ID | Pass condition | Measured | Evidence |
|---|---|---|---|
| S7 (stop rule) | Restricted items hidden from B; B still sees the unrestricted part | **PASS, Live dev, run on 4.16.0 and again on 4.17.0.** B lists 3 scopes, including the shared S7 scope, but not the full scope. The full scope answers NOT_FOUND. A hidden issue (`LEGAL-1`) reads exactly like a nonexistent one. No forbidden id, key, link id or quote appears in any raw response; the script stops on a leak and did not. **Positive controls:** B is answered for visible `PLAT-33535`, and B's canvas shows both visible ends of the chain (`PLAT-33535`, `PLAT-33536`) while the restricted middle (`LEGAL-1`) is absent. **Limit:** the Confluence page 6651906 is still not restricted, so the restricted-page half of S7 is not run | `evidence/live-b-s7-2026-12-21-v4.16.jsonl`, `live-b-s7-2026-12-21.jsonl` |
| L17 | B's MCP answers carry `basis: caller_visible`, `authoritative: false` and leak nothing hidden | **PASS, Live dev** (scope-status, explain, resolutions, simulate) | same |
| L8 (two clients) | Two conflicting accepts from separate clients and principals: exactly one wins | **PASS, Live dev.** B proposed "Launch starts ≥ Feb 20 2027"; A (the assistant's MCP session) proposed "Launch finishes ≤ Feb 15 2027"; each holds alone. B's approval was scheduled for 12:00:01.974Z; A's was sent in the same second. Result: B was ACCEPTED (receipt `rcpt:01MAC7JBGQ7QMFVDFGFN1TFTEY`, 4.7 s round trip). A got BINDING_CHANGED, then CONFLICTED after re-review, with a 5-day proof naming both commitments. **Caveat:** A's request was evaluated after B's commit. This shows correctness across two clients, not an interleaving at the ledger's decision point; that is L1 (20 concurrent invocations) | `evidence/live-l8-two-client-2026-12-21.jsonl`, `live-b-l8-prepare-2026-12-21.jsonl` |
| L3 | B's conflicting change holds in B's view, is refused as `CONFLICTED_RESTRICTED` with no data, the 6th attempt is `RATE_LIMITED`, and A's receipt reads NOT_FOUND to B | **PASS, Live dev.** Redesigned before running, because after L8 B's own Feb 20 start would make the original change conflict *visibly*. The change is now "Launch starts within 0 days of Build", which conflicts only through the hidden `LEGAL-1` chain. Preview HOLDS for B; 5 × CONFLICTED_RESTRICTED with no proof, then RATE_LIMITED; A's receipt `rcpt:01MA4K3205JQR4BKAQY93H6NMT` and a nonexistent receipt give identical NOT_FOUND answers. **Positive control:** the same change proposed by A on the full scope previews IMPOSSIBLE by 10 days, citing the page reading and link `jl:59331` through `LEGAL-1` (proposal declined afterwards) | `evidence/live-b-l3-2026-12-21.jsonl`, `live-l8-two-client-2026-12-21.jsonl` |
| Consent | A user who has not allowed the app gets a consent prompt, not an empty app | **Indirect:** B's calls, void on 12-18 with `NEEDS_AUTHENTICATION_ERR`, now succeed after B opened Impasse in Jira. Whether the prompt appeared was not reported to me | — |
| L16 permission loss | No write without edit permission | **Not run live** (needs an issue B can browse but not edit; a Jira permission change by the developer). Local tests only | `test/writeback.test.js` |

### Defects found and fixed today (each with regression tests; Local unless stated)

| Defect | Found by | Fix |
|---|---|---|
| "can begin **not before** D" and "cannot start before D" were also read as a deadline of D−1: a confident wrong reading | generated policy pages | Negated date words never produce the opposite bound; explicit negated-start forms read as releases; "not later than" read as a deadline |
| A renamed "Blocks" link type made every dependency disappear, and later syncs would mark them deleted | generated dataset `renamed-blocks-type-100` | Link type matched by name **or** outward description "blocks" |
| **Blind approval:** an owner who could no longer view their own changed commitment could still approve it | code review against the directive | `CANNOT_VIEW_CHANGE`: approval refused, binding hidden, decline allowed; UI and panel explain why |
| **Disclosure:** additions on events an approver cannot view were shown with raw event ids (hidden issue's numeric id) | same | Such additions are counted as "changes you can't view" and not shown |
| A field Jira stops returning (time tracking off, field hidden) was treated as cleared → mass SOURCE_DELETED | demo-assumption audit | Missing-from-response is "unknown": the recorded value is kept |
| Smart links to issues, date pickers, task/decision items on policy pages were ignored | same | Read as the issue key / YYYY-MM-DD / text |
| `UTF-8`, `ISO-8601` taken as issue keys | same | Only keys of the scope's projects count |
| Discovery silently stopped at 200 issues | same | Preview and creation report the cut |
| Plans with no start dates always "held" (nothing anchored them to today) | same | Optional (default on) **as-of facts** at scope creation: an issue Jira shows as not started cannot start before the creation date; in progress cannot finish before it. Dated UTC−12, so true in every time zone, and permanent, so no daily churn. Each is cited in proofs ("X-1 · not started in Jira as of 2026-12-21") |
| Timeline drew one tick per day and clipped plans longer than ~47 days (years-long spans would draw thousands of elements) | same | Scale shrinks with span and scrolls; axis labels by week/month; rows capped at 60 with proof items first and a note |
| **Capacity:** a scope that overfilled the site's ledger failed half-way, leaving hundreds of orphan commitments that used capacity for good | capacity measurement | Projected size checked before any write; preview shows the percentage; creation refused with "nothing was recorded" |
| Rovo conversation starters named demo issues | same | Generic starters |
| Proof step "Launch is not before Launch starts" | live L8 output | "Launch finishes no earlier than it starts" |

### Generalization suite (Local; `test/generalization.test.js`)

Twelve seeded, reproducible datasets of raw Jira-shaped issues (`test/generalization/generate.js`): 20 / 100 / 500 items; 1–8 projects; near-capacity (promise exactly at the earliest date, zero slack) and beyond-capacity (promise 1, 3 or 6 days too early); dependency cycles with and without work on them; sparse fields (70–95% missing); a secondary deadline miss; a renamed Blocks type; a different start-date field id. Expected answers come from an **independent reference** (Date.UTC day numbers, task-level longest-path relaxation; it imports no production code). Checked for every item: verdict, earliest finish, promise shortfall in days, headline, offered promise move, and independent verification of every proof. Policy text: 5 × 28 sentences in varied wording and date formats, including business days, numeric (ambiguous) dates, negations and noise; each is read exactly, flagged for a human or ignored, never guessed. **All pass.** Analysis time at 500 items: 24–36 ms (local, single run, not a Forge claim).

"Capacity" in these profiles means schedule capacity. Impasse does **not** model people or resource capacity.

### Storage capacity (Local measurement, real discovery and sync code, stored encoding)

| Distinct issues (full fields, as-of facts, ~1.5 links each) | Commitments | Ledger head | Share of the 200 KiB limit |
|---|---|---|---|
| 20 | 67 | 10 KB | 5% |
| 100 | 397 | 55 KB | 27% |
| 200 (one scope's maximum) | 820 | 112 KB | 55% |

The head is site-wide, and an issue shared by several scopes is stored once. A site therefore holds about **350 distinct fully populated issues** in total. Beyond that, scope creation is refused up front.

**Superseded later on 2026-12-21:** the head is now stored compressed. The current limits are in "Release closure" below.

### Later on 2026-12-21

| Item | Result | Class |
|---|---|---|
| L13 full journey on development **4.19.0** (run `l131797855564`, PLAT-33537–33540, page 7274497, isolated ledger namespace) | **PASS, 31/31 steps.** Discovery now 4 issues, 12 commitments (8 + 4 as-of facts "not started in Jira as of 2026-12-21"), capacity 1% → 2%. Before confirmation "Impossible if 2 unconfirmed readings are right"; after, **Impossible by 5 days, earliest Sat Feb 6 2027**; simulation HOLDS; accept; receipt valid on all five checks; estimate 12→14 → STALE → BROKEN, "Impossible by 2 days"; second resolution accepted, chained. Both receipt exports verify offline (`tools/verify-receipt.mjs`: integrity VALID, math PROVEN; key unpinned, fingerprint `4154ec06351bfc4d`); a copy with one value changed fails (INVALID, FAILED). Same limits as the 12-16 L13 run (app account as the only owner) | Live dev · `evidence/live-l13-2026-12-21-v4.19.jsonl` |
| **Defect: one user could fill the site's ledger for good** (commitments are never removed; two 200-issue scopes block all further scope creation, no admin recovery) | Fixed: one person's scopes may add at most 60% of the ledger; refused up front with the reason. Tests cover the site limit, the person limit and another person still succeeding | Local (`test/generalization.test.js`) |
| Write-back start field | Now the field the scope was read with (as refresh does), not the first scope's site-wide setting | Local, code reading (no start-date fixture in tests) |
| Receipt screen | Fields named by source label ("PLAT-12 · due date"), UTC date labelled, verifier explained in plain words | Local test (labels); visual in the mock preview |
| Unreadable-source list | Rows say what kind of commitment and where it came from, without disclosing more than the id did | Mock preview |
| Proof Canvas | "Earliest" label no longer clipped at the right edge; markers that meet at one milestone stack instead of overlapping | Mock preview at 1024 px and 375 px (screenshots in the session) |
| Logging | No log line for product events that touch nothing tracked | Local tests |
| Production manifest (`buildManifest({harness:false})`, rendered in memory) | 5 scopes (`read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app`); no web trigger; no harness function or queue; no egress, remotes or CSP changes; no anonymous or unlicensed modules; 11 MCP tools | Local |
| Forge security review scanners (FSRT, OpenGrep) | **Not run.** The packaged Windows script needs PowerShell 7 (`MaximumRetryCount`) and downloads two binaries from GitHub, which needs the developer's approval. The review of today's diff was by reading code (approvals, receipt view, discovery, write-back) | Not run |
| Visual check inside Jira and Confluence | **Not done by the agent**: the built-in browser cannot sign in to Atlassian and no Chrome extension is connected. Mock preview only | Unverified |
| Light/dark theme | Theme follows Jira through the bridge; not testable in the mock | Unverified |
| Development **4.20.0** deployed (per-person share, logging, canvas and receipt fixes) | `forge lint` clean; eligible for Runs on Atlassian. Not re-run live after this deploy | Live dev (deploy only) |
| Production environment variables (`forge variables list -e production`) | "There are no variables in the production environment": the dev harness switch and the LLM allowlist are absent, so both are off | Production (read-only check) |

## Release closure, 2026-12-21 (commits `1a87eef`, `1720570`; development 4.21.0–4.25.0; nothing deployed to production)

### Security scanners (details in `docs/SECURITY_REVIEW.md`, evidence in `docs/evidence/sast-2026-12-21/`)

| Check | Result | Class |
|---|---|---|
| OpenGrep 1.16.2 with the Forge rule pack | 2 hits, both triaged as not exploitable. (1) `forge-webtrigger-missing-auth` on `devHarnessWork`: this is a queue consumer, not a web trigger. The real trigger checks a shared key with `timingSafeEqual`, and neither is in the production manifest. (2) `fs` in a local mock-fixture script | Local scan |
| FSRT | Run on a copy with wrapper exports, because v0.1.1 does not follow `export {…} from` (the first run analysed nothing). All 16 entry points analysed; 0 Authentication, Authorization or Secret findings. The Permission checker did not run | Local scan, coverage gap noted |
| `npm audit --omit=dev` | Root: 8 high, all transitive through the latest `@forge/react` / `@forge/bridge`. `static/app`: 5 high, 7 moderate. None of the affected packages is in the built bundle (checked with grep of `dist`) | Local |
| **Defect: offline verifier trusted the receipt's own key** (CWE-347) | Fixed. Without `--pubkey`, the result is now `UNPINNED` (exit 3), never VALID. Tests: a forged receipt signed with a fresh embedded key is UNPINNED unpinned and INVALID against the installation key. The in-app verifier ignores the embedded key and rejects unknown kids | Local tests |

### Ledger capacity (compressed head, same single-record CAS)

- **Change.** The head is stored as raw deflate + base64 in the same record, as schema 2. `graphHash` is still taken over the uncompressed canonical model. Schema-1 heads are still read, and the next write stores schema 2. This is forward-only: an older app version cannot read a schema-2 head.
- **Limits.**
  - Stored size: at most 200 KiB.
  - Uncompressed model: at most 900 KiB.
  - Projected use after a new scope: at most 95%.
  - One person: at most 60%.
- **Live timing on Forge** (run `cap1797859416`, development 4.23.0, Node 24 arm64). The test creates 200-issue generated scopes in memory until refused. The times measure computation only; storage I/O is not included.

| Issues on site | Used | Create scope | Read + solve |
|---|---|---|---|
| 200 | 9% | 979 ms | 78 ms |
| 800 | 32% | 2,925 ms | 120 ms |
| 1,200 | 47% | 4,938 ms | 228 ms |
| 1,600 | 62% | 7,060 ms | 407 ms |
| 2,000 | 77% | 10,142 ms | 325 ms |
| 2,400 | 92% | 12,601 ms | 321 ms |
| 2,600 (13th scope) | refused at 99% | 346 ms | – |

  Creating a scope runs synchronously within Forge's 25 s limit, so creation time, not storage, is the real bound. The uncompressed bound was lowered from 1,536 KiB to 900 KiB so that the slowest creation stays near 7 s.
- **Resulting capacity** (local measurement, largest site that fits at ≤95%):
  - 1,700 issues with generated summaries;
  - 1,500 with a realistic 3,000-word vocabulary;
  - 1,400 with random-character summaries.

  The schema-1 head held about 370. The ledger test still fits at least 3,000 bare commitments: 3,131–3,260 were measured.
- **Per-person 60%.** Kept: it is the only guard against one user filling a site whose commitments are never removed. At about 8% per 200-issue scope, one person can create about 7 full-size scopes. Old scopes' recorded share was measured against the uncompressed size, so it over-counts. The error is on the conservative side.

### L16 permission loss

| Step | Result | Class |
|---|---|---|
| Can a workflow status lock editing? (run `l161797858211`, probe issue PLAT-33541, left on the site with label `impasse-l16`) | No. PLAT's workflow is To Do → In Progress → Done, and Edit Issues stays granted in every status. A permission change by the developer is the only way to remove edit rights | Live dev |
| Fixture, automated (run `l161797860037`, development 4.24.0) | **PASS, 9/9 steps.** Build PLAT-33542 blocks Release PLAT-33543. The due date was declared negotiable, ownership moved to the developer, and a proposal `prop:01MACCYME1SFBTW981BJ2QHC3H` (scope `scope:01MACCYHVG3BGK5672VR8F028S`) is PENDING_APPROVAL (HOLDS preview) with only the developer as approver. The Release due date is 2027-03-05. No account id was logged | Live dev |
| Refusal read-back logic (`l16VerifyRefused`) | Passes after an apply refused for want of edit permission, and fails before any attempt | Local test |
| Manual step and live read-back | **Not run.** The developer deferred it (2026-12-21): remove own Edit Issues in PLAT, keep Browse; approve; Apply to Jira; restore the permission. Then run `l16r` | Unverified |

### Unfamiliar live data (not generated, not labelled `impasse*`)

Jira samples (run `ufa1797860141`, development 4.24.0). Each sample is run through the real mapping and solver and compared with the independent generalization reference:

| Sample | Issues | Projects | Commitments | Verdict matches | Earliest-date mismatches |
|---|---|---|---|---|---|
| Recent, all projects | 167 | 13 | 70 | yes (HOLDS) | 0 / 167 |
| With Blocks links | 56 | 12 | 87 | yes | 0 / 56 |
| With due dates | 200 | 5 | 200 | yes | 0 / 200 |
| Projects MOBL, MC, SALES, LEO, PLAT, CX, MPLAT, LEGAL | 1–167 each | 1 each | 0–103 | yes, all | 0 |

- 0 invalid commitments, and all real samples were feasible. IMPOSSIBLE verdicts and their proofs were exercised only on generated and sample data.
- No sampled issue had a time estimate, so estimate mapping is untested on real data.
- PLAT is a company-managed (classic) software project. No team-managed project was found to sample.
- The first run failed on Jira's refusal of unbounded JQL (HTTP 400). Fixed: every query now carries a condition.

Confluence (runs `ufa1797860141` and `ufa1797860513`, development 4.25.0):
- 40 recent pages were read; 34 remained after skipping test titles. They produced 0 readings, so no false positives.
- False-negative check: 1,697 sentences were scanned for dates and schedule words. Only one held a date: a "Due date" field in a decision template, which is not a rule between issues. Ten held words like before, after or due, and none were schedule rules.
- So reading recall on real prose is **not established** by this site. It rests on the generated corpus only.

### Safeguards: blueprint and directive mapped to evidence

| Safeguard | Regression test (local) | Live evidence |
|---|---|---|
| S1 atomic CE transaction, CAS head | ledger and L1 harness tests | PASS: 20 writers, 1 winner (2026-12-16) |
| L15 expired job lease, fenced late commit | `expired lease: reclaimed; the late worker commit is rejected atomically with its result` | PASS 2026-12-16 |
| L6 duplicate enqueue / claims | `duplicate enqueue x5 …`, `concurrent claims → one owner` | PASS |
| L14 / A6.6 signing keys: one keyring, contiguous rotations, old signatures verify | `A6.6: rotation during signing …`, keyring tests | PASS (6 inits, 4 rotations) |
| Trusted keys only (in app and offline) | the two forgery tests of 2026-12-21 | Not run live; logic is local |
| A2 validity in five dimensions | `A2: valid only when all five dimensions pass (32 combinations)` | Receipts VALID in L13 |
| A3 LLM budget | `100 concurrent reservations never exceed the cap`, settle and sweep tests | L10 PASS; A3 race PASS for the order observed |
| A4 disclosure | `restricted conflict discloses nothing …`, leak scan as a restricted user | S7, L17, L3 PASS as account B |
| A5 write-back | `A5 decide: …` (conflict, lost permission, read-back) | L7 PASS; L16 happy path PASS; permission loss pending (above) |
| A6.4 ledger size | capacity tests (ledger, generalization) | Live timing above |
| A6.5 owner change invalidates approvals | `owner change on a commitment invalidates pending approvals …` | – |
| No blind approvals | tests of 2026-12-21 | – |

### Regression

`npm run verify` before commit `1720570`: typecheck clean, **256 pass, 0 fail**, secret scan passed (203 files).

## UI/UX sprint (2026-12-22, development only)

| Check | Result |
|---|---|
| `npm run verify` | 271 pass, 0 fail (256 baseline + 15 new); typecheck clean; secret scan passed (241 files) |
| `static/app` `npm run build` | Clean |
| `forge lint` | No issues |
| `forge deploy -e development` | Two deploys; the second is **4.27.0**, reported eligible for Runs on Atlassian. No scope change |
| Mock preview (real ADS light/dark theme CSS, made-up picker data) | Home, demo conflict (Feb 1 promised, Feb 6 earliest, 5 days short, from the solver), Legal alone "Still 2 days short", combined "feasible, 5 days recovered", new analysis pickers and preview, approve → receipt; light and dark; 375 px with no horizontal overflow; no console errors. Inspected by the agent in the session's browser |
| Inside Jira / Confluence after 4.27.0 | **Not checked.** Needs the developer in Edge (docs/MANUAL-UI-CHECK.md) |
| L16 | **Not run** (needs the developer) |

## Final release validation (2026-12-22, development only)

Commits `c5a30c1`, `608492f`, `1de7c54`, `a68d56d`, `2058648`, `1075339`. Each row says where the evidence comes from: **Live** (development site), **Local** (tests or the mock preview), or an earlier version.

### Defects found and fixed

| Defect | Root cause | Fix |
|---|---|---|
| Work-item picker sometimes said "No matches you can open" for issues that exist (PLAT-33542, PLAT-33543) | No pending state, stale answers were not cancelled, and exact keys depended on Jira's suggestion endpoint | Exact keys are read directly. Pending, empty and failed are separate states in all three pickers |
| Simulation table showed recorded values | It rendered the recorded model during a simulation | It shows simulated values, marked as such |
| "Not started as of" date differed from the receipt's date | Status facts used UTC−12 without saying so; receipts use UTC | Status facts use the creator's Atlassian time zone and state the basis |
| Agent answers listed issues from other analyses | The timeline took every visible task in the site ledger | Rows are limited to the analysis (not a leak: the caller could view them) |
| Ways out named a rule "Reading from page text" | The source label was used instead of the rule | The rule is stated in words |
| Previews and pre-flight checks said Impossible because of an unrelated conflict | They analysed everything visible. The accept decision was already limited to affected work | They use the same reach as the accept check |
| A correct refusal was explained with another analysis's proof | The disclosed proof was recomputed over everything visible. Decision, recorded conflict and privacy check were right | The proof covers the affected work only |
| A receipt could not be reopened after leaving the approval screen | Its only link was on that screen | Each analysis lists its **Agreements**. Every entry passes the receipt's own visibility check |

### Lifecycle

| Stage | Result | Evidence |
|---|---|---|
| Discovery from Jira and Confluence | 5 issues, 1 page, 16 commitments, 1 needing confirmation | Live, by the harness and services. **PASS inside Jira on 4.31.0** through New analysis, reported by the developer |
| Confirmation and flexibility | The rule stays unconfirmed until its owner confirms it. Flexibility set by accounts A and B | Live, by the harness. **PASS inside Jira on 4.31.0**, reported by the developer; the resulting analysis read back over MCP |
| Contradiction and proof | 5 days short, earliest Sat, Feb 6, 2027 | Live, harness and MCP; on the filming analysis over MCP on 4.32.0. **PASS inside Jira on 4.31.0**, reported by the developer |
| Simulations | Legal 3: 2 short. Overlap 4: 1 short. Legal 3 + overlap 2: holds. Launch moved to Feb 6: holds | Live, harness and MCP. **Combined simulation PASS inside Jira on 4.31.0** (1.8 ms), reported by the developer. The developer found the controls confusing; renamed in 4.32.0 (action, short work names, owner), checked in the local mock preview at desktop and phone width, not yet seen inside Jira |
| Proposal and approval, one owner | Move the launch to Feb 6: proposed, approved and accepted as account A over MCP | Live |
| Approval by two accounts | **PASS on 4.31.0.** Legal 10→7 and overlap 2: account A approved over MCP (code 83MT-F3ST), account B approved in Impasse in Jira (code HSYD-5KCH; codes are per approver). Receipt `rcpt:01MAEEQDKQB67SE5ZT03F9GEVE`, 16 commitments, 2 approvals, all five checks valid over MCP and in the UI. The offline verifier with the pinned key: VALID, PROVEN. Not applied to Jira. The analysis now holds on Feb 1 | Live. B's screens reported by the developer; the record and receipt checked by the agent |
| Receipt | `rcpt:01MAEDC1MSYJMKP6GF6A0R056G`: all five checks valid when issued | Live |
| Independent verification | `tools/verify-receipt.mjs` with the pinned key: VALID, PROVEN. A tampered copy: INVALID, FAILED. No key given: UNPINNED. The key's hash matches the one read from the site's key store | Live receipt, checked offline |
| External MCP client | Claude Code as account A: list, status, explain, resolutions, simulate, check, propose, approve, accept, verify | Live |
| Competing promises, two clients and two accounts | **PASS on 4.31.0** (14:33 IST). On PLAT-33563, client A (Claude Code, account A) proposed starting no earlier than Jan 21 and client B (`tools/mcp-second-client.mjs`, account B) proposed finishing by Jan 25. Each held alone. Both accepts were sent together: B's was accepted (`rcpt:01MAEFWAHCTXX6J184DFBB1JR9`), A's was refused, 1 day short, with a proof naming both promises. A's exact send time was not measured, so this shows correct refusal, not a measured overlap; the timed race is L8 (2026-12-21) | Live |
| Source change → stale → broken → second agreement | `live_l13`, 31/31 steps, on 4.30.0 and again on 4.31.0: estimate 12→14 days, receipt stale, then broken with a new proof, then a chained second receipt | Live, by the harness |
| Permission isolation | **PASS on 4.31.0**, 14/14 checks as account B through a second MCP client: S7 and L17 (10), L3 (4), with positive controls. A hidden issue and another person's receipt read exactly like missing ones | Live; `evidence/live-b-s7-2026-12-22.jsonl`, `evidence/live-b-l3-2026-12-22.jsonl` |
| L16 permission loss | **Not run.** Safe procedure in [L16-PERMISSION-LOSS.md](L16-PERMISSION-LOSS.md). The fixture is intact: receipt valid and unapplied, 09EG-98FP untouched | Local only |
| Rovo agent | **PASS on 4.32.0**, reported by the developer. Conflict: 5 days short, earliest Feb 6, dependency chain, verified alternatives, caller-visible note. PLAT-33547 by Feb 10: holds, with the forecast and nothing-recorded notes | Live, Rovo chat |
| Issue panel | **PASS on 4.32.0**, reported by the developer: commitments, Fixed/Negotiable tags, 5-day conflict | Live |
| Confluence macro | **PASS on 4.32.0**, reported by the developer: inserted from the full macro browser, configuration message shown, nothing published. **The quick `/` search did not find it.** Configured and published rendering not checked | Live |
| Admin page | **Not checked** on this version | – |
| Installation | One installation, Jira and Confluence, up to date | Live, `forge install list` |
| Production manifest | Built in memory: no harness, no web trigger, no external hosts, and only `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app` | Local. **No production deploy or fresh install was done** |

### Checks on the final code

After the 4.32.0 control change (UI only): 314 tests pass, 0 fail; typecheck, UI build, secret scan and `forge lint` clean. The live harness was not re-run on 4.32.0, because no server code changed.

| Check | Result |
|---|---|
| Test suite (six parallel parts) | 313 pass, 0 fail. Some tests are counted more than once because files import each other |
| Typecheck, `static/app` build, secret scan | Clean; clean; passed (251 files) |
| `forge lint` (in the deploy) | No issues |
| Development deploy | **4.31.0**, eligible for Runs on Atlassian, no scope change |
| Agreements list | Local mock preview: shown, opens the receipt, no console errors. Not yet seen inside Jira |

### Cross-department workflow (2026-12-22, from 17:09 IST, development)

New fictional items in four existing Jira projects that belong to different departments, plus two new Confluence policies. Nothing existing was changed. Two real accounts stand in for the departments; there are **not** four independent people.

| Department | Project | Item | Held by |
|---|---|---|---|
| Engineering | Platform Development | PLAT-33578 (12 days from Jan 8), PLAT-33579 guides (5 days, due Jan 28) | A, B |
| Legal | Legal Team | LEO-56, legal review policy (page 8421381: 10 days) | A |
| Marketing | Marketing Content | MC-62 (7 days) | B |
| Sales | Sales | SALES-31, Meridian Bank go-live, promised Feb 1; handover policy (page 8290313: 2 days) | A |

| Step | Result | How |
|---|---|---|
| Create items, links across projects, policies, assignments | PASS, 35/35 steps | Harness, as the app |
| Discover and analyse | PASS: 5 items, 17 commitments, 2 rules needing confirmation, nothing unread (`scope:01MAERS7RSF2FY3Y42JJZGXS8R`) | Real services. The app confirmed the rules and set the flexibility before handing the items to A and B |
| Impossible customer date | PASS: 5 days short, earliest Feb 6. The proof runs PLAT → LEO → MC → SALES and includes the Legal policy | MCP, account A |
| Ways out and simulation | PASS: Feb 6 verified; Legal alone 2 short; overlap alone 1 short; combined holds | MCP and real services |
| Proposal and account A's approval | PASS: `prop:623faee878a0064eaf7cfc561c` | MCP, account A |

| Account B sees the same conflict and approves | PASS: `rcpt:01MAESEMFVV0378C0WFENZZKQA`, all five checks valid, two approvals | MCP, account B's own client |
| Offline check of that receipt, key pinned | PASS: VALID and PROVEN; a tampered copy is INVALID | `tools/verify-receipt.mjs`, with the masked account IDs and the dropped empty fields put back (see the defect below) |
| Competing promises from two clients | PASS: B's "guides start no earlier than Jan 22" accepted (`rcpt:01MAESFZZD8BDS49SRJX1Z87PK`, chained to the first). A's "guides done by Jan 26" **refused**, 1 day short, proof names both. Sent one after the other, not at the same moment | MCP, both accounts |
| Source change: Engineering 12 → 14 days in Jira | PASS: receipt **Stale** ("12 → 14"), plan impossible by 2 days, earliest Feb 3 | The app edited the real Jira field and queued the hint a Jira event would send (the app ignores events from its own edits). The Jira event itself was not exercised here |
| Receipt status becomes Broken | **Not observed in this run.** It happens at the hourly sweep; passed live in L13 | – |

**Defect found and fixed: copied receipts failed verification.** The text form of an MCP response drops empty fields, while the structured form keeps them. A receipt copied from the text therefore failed the hash check, offline and in the app. Both verifiers now put back the known empty fields when they are absent, and still require the exact signed hash. Test: a copy without empty fields is VALID; six altered copies are INVALID. Live, with the real receipt: the previous version rejected the copy; **4.35.0 accepts it and still rejects a tampered one.**

### Branding

The Rovo agent and the Confluence macro now declare the same `mark.svg` as the issue panel (both icons are documented as supported). The file embeds the approved mark unchanged; the source image is byte-identical to the approved original. Lint is clean and the file is in the production package. **How it looks in Rovo and in the macro browser has not been seen yet.**

### Production deployment (2026-12-22, about 17:38 IST)

| Check | Result |
|---|---|
| `forge deploy -e production` from `.production/` (commit `bc45abd`) | Deployed as **2.0.0**, lint clean, eligible for Runs on Atlassian |
| Redeployed from `0e2d0e6` | **2.1.0**, lint clean, eligible for Runs on Atlassian, same five permissions |
| Redeployed from `afdd479` (about 19:25 IST) | **3.0.0**, eligible for Runs on Atlassian. Lint asked only for the major-version approval that a new permission needs. Permissions: the same five plus `report:personal-data` |
| Production variables | None |
| Existing production installations | None (`forge install list` shows only the development one) |
| Fresh install, distribution link, any use of the production version | **Not run** |

### Personal data (2026-12-22)

**Defect found and fixed.** Version 2.0.0 saved Jira display names of commitment owners. Production had no installations, so no production data was affected. People are now stored as account IDs only; a name saved by an earlier development version is dropped when its record is next saved. Tests: `test/privacy.test.js`. Live on development 4.36.0: L13 31/31 (PLAT-33580 to 33583, page 8519681), and the filming analysis is unchanged at 5 days short.

**Is reporting required for account IDs alone?** Not settled in Atlassian's formal guide. Atlassian staff have said on the developer forum that an account ID alone is not personal data ([summary of those statements](https://community.developer.atlassian.com/t/does-a-bare-accountid-require-personal-data-reporting-and-must-accountid-references-be-erased-after-account-closure/102147)). Because the form's answer stays "Yes", reporting was built afterwards: see "Personal data reporting" below. It is in production since 3.0.0. Uninstalling removes stored data under Atlassian's 28-day schedule.

### Production readiness (before the deployment)

- **Found:** `forge lint` refused the production manifest with 6 errors. It scans all of `src`, and the development fixture code calls Confluence endpoints whose scopes production does not request. A production deploy would have stopped there.
- **Fixed:** `tools/prepare-production.mjs` builds `.production/` from committed code without the harness and fixture files. There, `forge lint -e production` reports no issues, the entry point loads with 15 exports and no harness, and a test checks that no remaining file needs the removed ones.
- The production environment has no variables, so the harness switch is not set there.
- Not verified: packaging and deploying that tree, and a fresh install.

### Live regression on 4.31.0 (harness, ~14:20 IST)

| Check | Result |
|---|---|
| `live_l13` full journey (run `l131797929255`) | PASS, 31/31 |
| `live_l5` source changes during approval | PASS, 7 steps |
| `live_l7` interrupted write-back | PASS, 12 steps |
| `live_l11` sweep fallback | PASS, 11 steps |
| `live_recovery` duplicates, claims, expired leases, budget cap | PASS |
| `live_negotiation` changed consequences need a new approval | PASS |

### Fixtures left on the site

Label `fictional-demo`. Atlas 2.0 takes: rehearsal PLAT-33544–33548, `a` PLAT-33549–33553, `b` PLAT-33554–33558, `solo` PLAT-33559–33563, with policy pages 7962625, 8060929, 8192001 and 8192024. L13 runs: PLAT-33564–33567 with page 8257537, and PLAT-33568–33570 and 33572 with page 7995403. Take `a` is for filming; see [DEMO_RUNBOOK.md](../DEMO_RUNBOOK.md).

### Personal data reporting (2026-12-22, commits `383dde9`, `8555269`)

Checked live on development; deployed to production as 3.0.0.

| Check | Result | Evidence |
|---|---|---|
| Automated tests | 323 pass, 0 fail; typecheck and secret scan clean | Local |
| First live run | **Failed**: Forge read limit (429), because the listing also read old live-test records. Fixed: read only this ledger's keys, and wait when throttled | Live, development 5.0.0 |
| Live run after the fix | Pass. Atlassian's published closed test account was answered `closed`; its ID was gone from every record; the receipt naming it went from Valid to erased; an unrelated receipt stayed Valid; the open proposal was withdrawn; re-reading the source did not bring the ID back | Live, isolated test ledger |
| The site's own ledger | 4 account IDs reported, 0 closed, so nothing was erased | Live |
| Regression | L13 journey 31/31 (PLAT-33584 to 33587, page 8224779); filming scope still "Impossible by 5 days"; L16 receipt and rehearsal receipt Valid | Live |
| Runs on Atlassian | Eligible | `forge deploy`, 5.0.0 |
| Hourly job starts the report by itself | Pass, 13:55 UTC: 4 reported, 2 refreshed, 0 closed, 0 records changed. The upgrade had moved the hourly schedule from about :45 to about :55 | Live, development 5.x |
| Not verified | The erased-receipt message seen in a browser; any use of production 3.0.0 | |

### Installation link and fresh install (2026-12-22, about 20:12 IST)

| Check | Result |
|---|---|
| Link in `docs/JUDGE_GUIDE.md` | Identical to the one the developer supplied (string comparison) |
| Link opened signed out | Reaches Atlassian's install page, then Atlassian's sign-in |
| Separate demo site | `forge site provision` only returns `one-atlas-shxs` (one per developer; not deactivated). The developer created the free developer site `impasse-demo.atlassian.net` instead |
| Fresh install through the link (20:22 IST) | **Pass.** Install screen lists exactly six permissions; Confluence is not ticked by default; installed for Jira and Confluence. `forge install list` and the admin page both show production, up to date (admin page: 3.0.0, Runs on Atlassian) |
| Impasse in Jira | **Pass.** Listed under Apps in the sidebar; home and admin pages load; ledger empty. No separate *Allow access* prompt was seen |
| Built-in demo | **Pass.** Promised Feb 1, earliest Feb 6, 5 days short |
| Jira and Confluence access | Confluence page search found the site's real *Overview* page. Jira project search answered with no matches: the site has no projects yet, so **no analysis was created on this install** |
| Issue panel, Confluence macro, Rovo agent on this install | **Not tested** (passed on the development site) |
| Production logs, last 30 minutes | No entries, so no errors |
| External MCP | Endpoint answers and asks for sign-in. On this install the admin page shows *Expose tools to MCP-compatible apps: Disabled*, with one **Enable tools** button. Enabled with the developer's approval (still on after a reload). A separate OAuth client then signed in, choosing `impasse-demo`: **11 tools listed** under production names, and `impasse-list-scopes` returned none, as expected on an empty site. The other ten tools were listed, not called, on this install |
| Orbit story ([ORBIT-RUNBOOK.md](ORBIT-RUNBOOK.md)) | 12 commitments; 4 days short; 3 and 2 alone fail; 2+2 and 3+1 hold; two approvals; receipt Valid. Run through the real services on simulated Jira data, **not** in a browser |
