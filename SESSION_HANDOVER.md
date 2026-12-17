# Impasse — Session handover (2026-12-16)

For a fresh Claude Code session. **Do not restart ideation, planning or implementation.** Continue from "Next actions" below.
Source documents: [docs/BLUEPRINT.md](docs/BLUEPRINT.md) (plan v2 + §18 amendments A1–A7, binding), [docs/VERIFICATION.md](docs/VERIFICATION.md) (the **only** source of truth for measured results), [docs/MANUAL-UI-CHECK.md](docs/MANUAL-UI-CHECK.md) (UI URLs and expectations).

Legend: **[V]** verified (measured live or by running the command), **[R]** reported by the developer, not independently checked by the agent, **[A]** assumption / not verified.

---

## Update 2026-12-16 (supersedes older statements below)

- **Migrated (2026-12-16):** Jira and Confluence now share one dev installation (`app.compatibility`); see "Migration" in `docs/VERIFICATION.md`. L8 passes (race was one client). Fail-closed source handling implemented and live-tested for a disconnected Confluence. **Still open:** L12 accept p95 missed by 22 ms on rerun; Rovo chat and Jira/Confluence page checks after migration (need a signed-in browser or the developer); a second MCP client for the L8 race; the second account for S7/L3/L17; no owner action yet for a source whose delete event was missed. Tests: 205. Developer-reported Edge checks of the Jira page, issue panel, admin page, Confluence macro and Rovo passed (see "Manual checks after the migration"); ledger version 26 = 11 + 15 hourly no-op sweep writes (see `docs/evidence/ledger-version-investigation-2026-12-17.md`; fix recommended, not applied).
- Done: L16 read-back, TypeScript checking, owner-action UI, live L2, L5, L7, L11, L12 (see `docs/VERIFICATION.md`), reworded-rule fix, batched reads, poll-on-open.
- Tests: 200 pass. Not done: visual validation; L8 (needs the developer's MCP client, or authorizing the "impasse" MCP server); S7, L3, L17 and L16 permission loss (need a second account); Rovo tool-calling re-measure; S3/S6 (LLM spend needs approval); independent audit; production deploy (needs authorization).
- Poll-on-open is verified locally only: open a scope in the UI after changing a source and confirm the reading updates.

## 1. Product and approved architecture (summary; details in BLUEPRINT)

- Impasse: Atlassian Forge app (Jira + Confluence) for Codegeist 2026, Business Teams; primary bonus target Atlassian MCP. "Organizational commitment intelligence, verification and negotiation engine for humans and AI agents." Tagline *Prove it before you promise it.* Lifecycle Discover → Prove → Resolve → Negotiate → Verify → Revalidate. **Product is locked.**
- Canonical Atlas example: Eng starts Jan 8, 12 d; Legal ≥10 d after Eng; Marketing 7 d; Sales promised Feb 1 → **Impossible by 5 days, earliest Sat Feb 6 2027**; Legal 10→7 + 2-day overlap → Holds.
- Architecture (BLUEPRINT §11): Forge native; `src/domain` pure math (STN solver, independent verifier, resolution with lower-bound certificate); `src/store` CE ledger (single head, CAS transactions, journal, jobs with fencing); `src/authz` visibility oracle (as-user); `src/services` (discover, sync, fingerprint, status, negotiation, receipts, revalidate, outbox/write-back, notify, commitments, tools); `src/handlers` (resolvers, 11 actions = Rovo tools = MCP tools, events, harness); Custom UI page `static/app` (Proof Canvas); UI Kit issue panel, admin page, Confluence macro (`src/frontend`); Rovo agent + 2 skills; open `agent-skills/impasse`; `tools/verify-receipt.mjs`.
- Mandatory amendments A1–A7 (BLUEPRINT §18) — all still binding:
  - **A1** resolving existing conflicts is first-class: accept iff every affected component is feasible after the change and authorization holds.
  - **A2** receipt `valid` = integrity VALID ∧ math PROVEN ∧ authorization APPROVED ∧ freshness CURRENT ∧ lifecycle ACTIVE; write-back separate; never show "Valid" when re-approval is needed.
  - **A3** LLM: conservative token upper bound, unique reservations, idempotent settle vs sweep. **$5 total including spikes, no increase without the developer's explicit approval.** Spend so far **$0** [V].
  - **A4** rule D0: every caller-facing value (incl. derived) from the caller-visible subgraph only; `basis` / `authoritative` in machine-readable outputs; no silent elevation; asApp only in allowed modules (boundary test).
  - **A5** fencing tokens on reclaimed jobs; at-least-once side effects with reconciliation; no exactly-once claims; re-check permission and current value right before write-back.
  - **A6** intrinsic vs domain infeasibility (OUT_OF_RANGE); accurate optimality labels; independent uncertainty fields; serialized size limits; source deletion/owner/context changes; concurrent key init/rotation.
  - **A7** regression tests for each; the in-memory store is not evidence for Forge guarantees; **stop rules**: if atomic accept (S1/L1), S2 or S7 fails → stop and report.

## 2. Non-negotiable working rules (from the developer)

- Release candidate **Dec 18**; Dec 19–21 presentation/submission only. Devpost closes Dec 22 12:00 PT.
- Never claim unexecuted tests or unmeasured results; distinguish verified from assumed. **Visual validation is NOT done — never mark it passed.** Do not begin visual redesign until told.
- Do not modify the validation workspaces (`D:\Codegeist\validation`, `D:\Codegeist\codegeist-validation`; baseline `docs/evidence/validation-baseline.sha256`).
- Private repository only; **no git remote is configured** [V] — do not push anywhere without the developer providing a private remote. No secrets in the repo (pre-commit secret scan `scripts/check-secrets.mjs`).
- No spending increases, account-setting changes or destructive operations without authorization. Scope changes = major version = ask first (granted so far: `write:jira-work`; dev-only `write:page:confluence`, `read:space:confluence`).
- Privacy: never send the developer's email or account ID to external services; scrub `712020:…`/`557058:…` account IDs and emails from evidence; never log account IDs.
- **Forge CLI only via the Terminal panel (`run_in_terminal`), never the sandboxed Bash/PowerShell** (a sandboxed run deletes the login). Never type/read the API token. Always open a fresh tab with `cwd D:\Codegeist\impasse` and a unique title (reusing a tab id can silently open in `D:\Codegeist`). `run_in_terminal` takes literal lines only (no pipes/variables); put scripting in `.ps1`. `forge logs > file` is UTF-16 → `iconv -f UTF-16 -t UTF-8`. Max 6 tabs.
- Ask the developer only when their intervention is genuinely needed; batch work; conserve model usage. Use Forge MCP / ADS MCP / Forge skills where relevant.

## 3. Environment

- Repo `D:\Codegeist\impasse` (git, branch main). App id `8047da57-dca4-4aa5-bd00-9be49f96b04b`; development environment id `dd3c133b-bccd-4c59-852b-6409882f74f3`.
- Dev site `one-atlas-shxs.atlassian.net`; installations Jira `480ac34b-3f0a-48fe-a55a-9648f394eed1`, Confluence `12cefda8-df76-4c8f-96c6-c3ad5bef16ed`, both upgraded to **development 4.0.0** [V]. Runtime nodejs24.x arm64. Forge CLI 16.1.0 (16.2.0 available, not updated).
- Every recent deploy: `forge lint` clean, reported eligible for Runs on Atlassian [V].
- Scopes (dev 4.0.0): `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app`, + dev-only `write:page:confluence`, `read:space:confluence`. Production manifest must not include the dev-only ones (test enforces).
- Manifest is generated: `node tools/gen-manifest.mjs` (dev, harness) · `--confluence-test-data` (current dev build) · `--production` (no harness, no test-data scopes). Header line records the flags; `test/manifest.test.js` checks it.
- Harness (dev only, env `IMPASSE_DEV_HARNESS=1`, header key in gitignored `.harness/key`, URL in `.harness/url`): `scripts/run-harness.ps1 -Spike <name> [-Issue KEY] [-Wait s]`; spikes `s1 s9 l1 l1x-* rec neg ntf srch l13 l16p`; `scripts/run-l16-prep.ps1` (reads the developer's account id from `forge whoami` and sends it in a POST body; never printed). Results: `forge logs -e development -n N --since Xm > .harness\file.txt`.
- Test data project **PLAT** (developer-designated throwaway). PLAT auto-assigns new issues to a default assignee; the test-data helper unassigns them. Confluence test pages go in space **EO** (first global space).
- Commands: `npm test` / `npm run verify` (146 tests pass [V], 37 files); `node tools/verify-receipt.mjs receipt.json [--pubkey …]`.

## 4. Status

Latest commits: `cf12a8d` Live L13 pass · `c29d2b2` owner actions, L13 harness, L16 prep, search diagnosis · `19aa6bc` L16b · `bd72529` · `277c022` write-back and notification outbox. Earlier history: `git log`.

Implemented (all Must items of the blueprint built; Should items: write-back + notifications built; LLM extraction and TWG **not built**).

### Verified results — see VERIFICATION.md rows for detail
| Item | Result | Evidence |
|---|---|---|
| S1 CE transaction semantics, S9 Ed25519 + secrets, L14 key init/rotation | PASS [V] | `docs/evidence/s1-s9-2026-12-15.jsonl` |
| S2 Rovo identity + asUser | PASS [V]; agent did not call the tool on a first vague prompt (prompt hardened; re-measure pending) | `s2-rovo-2026-12-16.jsonl` |
| S2 external MCP (Cursor, OAuth), 11 tools | PASS [V] | `s2-mcp-2026-12-16.jsonl` |
| L1 linearizable accepts (across invocations and in one invocation, after TRANSACTION_CONFLICT fix) | PASS [V] | `l1-2026-12-16.jsonl` |
| L4, L6, L10, L15, A3 settle/sweep (one order observed), ledger journey on sample | PASS [V] | `live-recovery-negotiation-2026-12-16.jsonl` |
| L16b notification comments (post, dedup, cleanup) on PLAT-33510 | PASS [V] | `live-notify-2026-12-16.jsonl` |
| Search diagnosis: only `created >= -36500d` returns 0 (HTTP 200, no error); fixed to `created >= "2000-01-01"` | Cause found [V] | `live-l13-l16-2026-12-16.jsonl` |
| **L13 live** (run `l131797434914`, 31/31 steps; PLAT-33515–33518, page 5275649): discovery → confirmation → Impossible by 5 (Sat Feb 6) → levers → simulate → approve/accept → receipt valid → Jira estimate 12→14 → STALE → BROKEN → second resolution accepted + chained; both receipts verified offline (VALID/PROVEN), tampered copy rejected | PASS [V]. Limits: all as the app's account, single approver, sources/oracle read as the app | `live-l13-l16-2026-12-16.jsonl`; raw receipts `docs/evidence/raw/` (gitignored) |
| L16 preparation (run `l161797434281`): PLAT-33513 blocks PLAT-33514; due declared negotiable, issue assigned to developer, app proposed 2027-03-08 | PASS [V] | same file |
| **L16 manual Apply to Jira**: PLAT-33514 due date changed Mar 5 → Mar 8 2027 under the developer's account, confirmed by Jira's native history | **[R]** reported by the developer 2026-12-16; not yet checked by the agent; not yet in VERIFICATION.md | — |

### Not verified / pending
- **L16 remainder**: persisted-value read-back as the app, receipt `writeBack` = APPLIED and freshness still CURRENT after the write (`sourceAligned` rule), idempotent second click (APPLIED with no write), and the pre-check CONFLICT / permission-loss cases live. Local tests only (`test/writeback.test.js`).
- **L2** overlapping scopes; **L3 / S7** permission isolation (needs a second account); **L5** source-change race; **L7** interrupted write; **L8** external MCP end-to-end incl. two-client race (only S2 list call measured); **L9** fresh install on a clean second site via production distribution link; **L11** Confluence trigger fires or fallback confirmed; **L12** performance (no targets measured); **L17** MCP `basis` fields + leak scan as restricted user.
- **S3** Teamwork Graph, **S4** macro ADF/Confluence trigger, **S5** Custom UI CSP/bundle size check, **S6** one LLM call (not run; $0 spent), **S8** info only — not recorded as run.
- A3 sweep-wins order not observed live.
- Rovo agent tool-calling reliability re-measure.
- `tsc --noEmit --checkJs` is **not** part of `npm run verify` yet (blueprint §14.1 requires it).
- AC1 target ≥200 tests: currently 146.

### Known defects, gaps and risks
- Fixed this session (with regression tests): text reading re-read without scope marked SOURCE_DELETED; app-side newest-issue JQL; test-data ownership under PLAT auto-assignment.
- No UI yet for the new owner actions (`confirm-reading`, `declare-lever`, `mark-promise` resolvers exist; UI wiring not done/not verified) [V by code inspection].
- Test data left on the dev site (labelled `impasse-test`): PLAT-33511/33512 (still assigned to PLAT's default assignee, partial run), 33513/33514 (L16), 33515–33518 + page 5275649 (L13), one partial scope from the aborted L16 prep; L13 store namespace `l13l131797434914`. Cleanup not done; ask before deleting.
- Receipt verification offline used the embedded key (unpinned); pinning via admin page key not exercised.
- Dev-only Confluence scopes exist in development 4.0.0 only; production deploy must use `--production` and will be a separate major version.
- Risk: single global ledger head serializes writes (documented capacity limits, BLUEPRINT §5).
- Risk: schedule — Dec 17 implementation end, Dec 18 RC.

## 5. Deferred UI/UX and polish (not started; do not start until told)
- Visual validation of all four surfaces by the developer per `docs/MANUAL-UI-CHECK.md` — **NOT DONE**.
- BLUEPRINT §12.3 gates: tokens only, dark mode, all view states (loading/empty/partial/restricted/stale/conflict/error/LLM-off), `ads_analyze_a11y`, `ui-design-review` skill, keyboard-only walkthrough, 200 % zoom.
- Proof Canvas craft per §12.2 (connectors ↔ proof ledger, lever handles, reduced motion, scenario compare); copy rules (no emoji/exclamation, weekday dates).
- UI for owner actions (confirm/dismiss readings, declare levers, mark promise) and Apply-to-Jira states.
- No specific UI correction list from the developer exists in the repository beyond the above [A: ask the developer if they have one].

## 6. Next actions (priority order)
1. Record L16 manual result in VERIFICATION.md as developer-reported; then verify live (as the app, read-only): PLAT-33514 `duedate` = 2027-03-08; the receipt's `writeBack` APPLIED and freshness CURRENT; ask the developer to click Apply once more to confirm idempotency (expect APPLIED, no new write in Jira history). Add evidence lines.
2. L16 negative cases live (pre-check CONFLICT after an external edit; permission loss) if a second account or edit-restriction is available; otherwise document as local-only.
3. Add `tsc --noEmit --checkJs` to `npm run verify` and fix type errors; raise test count toward AC1.
4. L8 external MCP end to end (check, propose, accept, verify, two-client race) — needs the developer's MCP client session.
5. Second account prerequisites → S7 / L3 / L17 (stop rule if S7 fails).
6. L2, L5, L7, L11, L12 via the harness.
7. Re-measure Rovo agent tool calling; decide S3/S6 (LLM spend needs explicit approval within $5).
8. Independent audit (BLUEPRINT §14.5): forge-security-review, forge-app-review, /code-review, incident-thinker, security-reviewer.
9. Production: `node tools/gen-manifest.mjs --production`, deploy production, unset harness vars, distribution link, L9 on a clean site, RC tag (Dec 18).
10. After the developer's go-ahead: UI polish/visual validation (§5 above); then video and submission (Dec 19–21).
