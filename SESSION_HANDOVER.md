# Impasse — Session handover (updated 2026-12-22)

For a fresh Claude Code session. **Do not restart ideation, planning or implementation.** Continue from "Next actions" (§6).
Source documents: [docs/BLUEPRINT.md](docs/BLUEPRINT.md) (plan v2 + §18 amendments A1–A7, binding), [docs/VERIFICATION.md](docs/VERIFICATION.md) (the **only** source of truth for measured results), [docs/MANUAL-UI-CHECK.md](docs/MANUAL-UI-CHECK.md) (UI URLs and expectations).

Legend: **[V]** verified (measured live or by running the command), **[R]** reported by the developer, not independently checked by the agent, **[A]** assumption / not verified.

---

## 0h. Final release validation (2026-12-22; read this first)

**Code.** Commits `c5a30c1` to `1075339`, then docs. Development is on **5.x** with personal data reporting (`383dde9`, `8555269`; new scope `report:personal-data`, approved on the development site). Local only: no remote, nothing pushed. **Production is 3.0.0 (from `afdd479`, with personal data reporting), installed on `impasse-demo.atlassian.net` from the judge link (2026-12-22).** Details, evidence and fixtures: VERIFICATION.md, "Final release validation". Demo script: [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md).

**Done.** Eight defects fixed (pickers, simulation table, date basis, four cases of one analysis colouring another's answers, receipts that could not be reopened). Atlas 2.0 fixtures on real Jira and Confluence data (`scripts/run-atlas.ps1 -Take <name> -Mode sources|ready`; idempotent). Lifecycle run live over MCP and the harness.

**Open: needs the developer**
1. Done 2026-12-22: two-account approval, receipt `rcpt:01MAEEQDKQB67SE5ZT03F9GEVE` valid. Two-client competing promises and isolation (S7, L17, L3) also passed on 4.31.0.
2. Scenes 2 to 5 passed inside Jira on 4.31.0 (developer); the filming analysis `scope:01MAEGQVFF2XR9C0CAW9AFTXW0` is ready and has no proposal yet. Development is now 4.32.0 (clearer simulation controls). Rovo, the issue panel and macro insertion passed too (developer). Still to do: scene 6 while filming.
3. L16: docs/L16-PERMISSION-LOSS.md. Never approve 09EG-98FP.
4. Production deploy, fresh install and distribution link: [docs/RELEASE.md](docs/RELEASE.md) (replaces the steps in 0e). **Don't submit to Marketplace before judging: it disables the installation link.** The link is in docs/JUDGE_GUIDE.md §1 and a fresh install through it passed. External MCP is on there and answered a separate test client.

5. Cross-department run `scope:01MAERS7RSF2FY3Y42JJZGXS8R` (PLAT-33578, LEO-56, MC-62, SALES-31, PLAT-33579): passed end to end on 4.34.0 with both accounts (receipts, competing promises, source change). PLAT-33578 is left at 14 days, so this analysis is impossible by 2 days on purpose.
6. MCP recording: [docs/MCP-DEMO.md](docs/MCP-DEMO.md). The logo on the Rovo agent and macro is deployed to development but not yet seen by anyone.

## 0g. UI/UX and branding sprint (2026-12-21/22, overnight)

**Code.** `a04a1ea` redesign and branding, then a docs/labels commit on top (see `git log`). Development is on **4.27.0** (two deploys this sprint; Runs on Atlassian eligible per the CLI). **Production is not deployed. Nothing pushed. L16 not run.** No scope change (still `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app`, plus the dev-only test scopes).

**Branding** (approved logo `D:\Gemini_Generated_Image_94fe44b52f3ff8ef.png`, never regenerated):
- `branding/source/impasse-logo-approved-original.png`: byte-identical copy (sha256 f99e1969…23f1).
- `tools/brand-assets.py` (Pillow, numpy, scipy; local tooling only, not an app dependency) rebuilds everything: `branding/master/impasse-mark-master.png` (transparent, antialiased edges, watermark sparkle removed), `branding/icons/` (16–1024 px, favicon.ico, app icon 512), `branding/lockup/` (light, dark, on-white, on-dark), `branding/preview/` (contact sheets on light, dark, Jira dark).
- In the app: `static/app/public/brand/impasse-mark-{32,48,96}.png`; `static/app/public/mark.svg` embeds the 96 px PNG (raster inside SVG, **not** a vector conversion). mark.svg is the icon of the global page (new) and the issue panel.

**What changed (Custom UI, `static/app/src`).**
- New pages: `Home.jsx`, `NewAnalysis.jsx`, `ScopeView.jsx` (verdict, proof, possible solutions, simulation, review), `Inbox.jsx`, `Receipt.jsx`; shared `ui.jsx` (mark, icons, banner, skeleton, top bar) and `model.js` (pure presentation logic, node-tested). `Canvas.jsx` rewritten. `styles.css` rewritten on ADS tokens; brand colours only on the mark, the wordmark and one hero rule.
- Vocabulary: "Levers"/"Ways out" → **Explore changes / Possible solutions / Simulate / Review proposed changes**; "Holds" → **Feasible**; "Hard" → **Fixed**; "scope" → **analysis** in the UI (the API and storage keep "scope").
- Resolvers added (read-only, as the user, no new scopes): `analyses`, `find-projects` (Jira project search), `find-issues` (issue picker), `find-pages`, `page-titles`. **Limit:** Confluence full-text search needs `search:confluence`, not requested; page search is exact title + a title word among the 100 most recently updated pages the user can open, plus paste-a-link.
- Issue panel: approvals now carry `state`, `canApprove`, `cannotApproveReason` and the consequence (it used to always show Approve; the server already refused). Admin page shows each key's public key for `tools/verify-receipt.mjs --pubkey`.
- Date-assumption wording fixed everywhere it appears: not started → can start today at the earliest; in progress → can finish today at the earliest (its start is not constrained).

**Design decisions.** Verdict first (status, one-sentence reason, three figures), then the timeline, then proof beside solutions; simulation is a separate, clearly labelled state with a ghost line at the previous earliest date and the days recovered; a feasible or resolved result reflows to one column. Every figure comes from `summarize()` / `canvasData()` / `solve()`; nothing is written into a view. The proof is described as minimal, never smallest.

**Verified [V].** `npm run verify`: 271/271 (256 baseline + 15 new: `test/ui-model.test.js`, `test/pickers.test.js`, 2 in `test/surfaces.test.js`), typecheck clean, secret scan clean. `static/app` build clean. `forge lint` clean. Mock preview (`npm --prefix static/app run preview:mock`, port 5199, now loading the real ADS light/dark theme CSS; `?theme=dark`): home, demo conflict, Legal alone (still 2 days short), combined (feasible, 5 days recovered), new analysis with pickers and preview, approvals approve → receipt; light and dark; 375 px wide without horizontal overflow; no console errors. Screenshots were inspected during the session, not saved.

**Not verified [A].** Nothing was checked inside Jira or Confluence after these deploys (the embedded browser can't sign in to Atlassian). Still to do by hand, in Edge, with docs/MANUAL-UI-CHECK.md (updated): global page in light/dark, issue panel approval card, admin public key, macro labels, CSP console, the new pickers against real data, and the icon in the Apps menu. The mock's picker and preview data are made up (shapes match the resolvers).

**Remaining.** L16 (developer, unchanged from 0f). Production deploy (developer decision). Optional: show approver names on proposals (the inbox carries no names today).

## 0f. Release closure (2026-12-21, evening; read this first)

**Code.** `1a87eef` security review · `1720570` compressed ledger head, L16 fixture and read-back, unfamiliar-data check, verifier refuses unpinned keys. Development is on 4.25.0. **Production is not deployed** (the developer said "Not yet"). No remote.

**Done** (details in VERIFICATION.md, "Release closure"):
- OpenGrep and FSRT run and triaged.
- Offline verifier forgery hole fixed.
- Capacity measured live and the bound set at about 1,400–1,700 issues per site; the 60% share kept.
- Real Jira data matches the reference.
- The safeguard-to-evidence table is written.

**Waiting on the developer**
1. **L16 permission loss**, deferred by the developer. The fixture is ready: proposal on Release PLAT-33543. Steps:
   - remove own Edit Issues in PLAT, keep Browse;
   - Inbox → Approve → View receipt → Apply to Jira, which should be refused;
   - restore the permission.

   Then, from tab "forge cli", run `powershell -ExecutionPolicy Bypass -File scripts\run-harness.ps1 -Spike l16r -Query "prop=prop:01MACCYME1SFBTW981BJ2QHC3H&expected=2027-03-05" -Issue PLAT-33543 -Wait 90`, then read `forge logs` for `live_l16_refused`. `expected` is the original due date, which must be unchanged.
2. Production deploy, visual check and branding: as in 0e.

**Known limits to state honestly.**
- Confluence reading recall is not shown on real pages: the dev site's pages hold no schedule rules.
- Estimates were not exercised on real data.
- A schema-2 head cannot be read by app versions before 4.22.0.

## 0e. State at the end of the final release sprint (2026-12-21, ~13:00 UTC; read this first)

**Code.** Branch `main`, no remote. Latest commits: `9ec0354` generalization suite · `b71a065` no blind approvals and discovery fixes · `c780a94` live B tests, as-of facts, capacity pre-check · `e01c22e` write-back field, receipt labels, canvas fixes · `25550a9` per-person capacity share · later docs commits. `npm run verify`: **251 pass, 0 fail**, typecheck clean, secret scan clean. Development: **4.19.0** verified live (L13); a further deploy with the per-person share and logging change was started. Production: **nothing deployed; not authorised.**

**Done this sprint** (details and classes in VERIFICATION.md, "Final release sprint" and "Later on 2026-12-21"):
- Live as account B: S7, L17, L3 with positive controls, two-client L8. All PASS.
- Live L13 on 4.19.0: 31/31, receipts verified offline, tamper negative control.
- Generalization suite: 12 datasets, independent reference. It found and fixed negated date words and a renamed Blocks type.
- Fixes: blind approvals, hidden additions, fields Jira stops returning, smart links and date pickers, UTF-8 read as a key, truncation reporting, as-of facts, capacity pre-check and per-person share, canvas scaling, clipping and marker overlap, receipt labels, write-back start field, plain-language notes.
- Docs: `README.md`, `docs/JUDGE_GUIDE.md`, `docs/PRESENTATION.md`.

**Still open (needs the developer)**
1. **Production deploy and distribution link.** Not authorised. Steps when authorised:
   - **Do not deploy production from the repository root:** lint refuses it (test code needs scopes production doesn't request).
   - `npm --prefix static/app run build`, then, with everything committed, `node tools/prepare-production.mjs` (writes `.production/`, without test code; deploys nothing)
   - in `.production/`: `forge lint -e production`, then `forge deploy -e production --non-interactive`
   - `forge variables list -e production` must show no `IMPASSE_DEV_HARNESS`
   - `forge install` on a clean site, then a fresh-install check
   - share the distribution link from the developer console
   - the repository keeps its development manifest; nothing to restore
2. **Visual check inside Jira/Confluence** (light and dark), with `docs/MANUAL-UI-CHECK.md`. The agent can't sign in to Atlassian in its browser.
3. **FSRT/OpenGrep scanners:** need approval for the two binary downloads and PowerShell 7.
4. **L16** live (permission loss between approve and accept): needs a Jira permission change.
5. Optional: restrict page 6651906, for the page half of S7.
6. Whether Forge showed B the Allow-access prompt: never reported. B's calls work now.
7. Fixtures added today: PLAT-33537–33540 and page 7274497 (L13, labelled), plus B's commitment `a:01MAC7GR1ZGBYGXVKWB38HV7TM` and the L8/L3 proposals. Do not delete without asking.

## 0d. Handover to the final release sprint (written 2026-12-21; read this first)

**Calendar.** Devpost closes **Dec 22 12:00 PT**. Release candidate was Dec 18; Dec 19–21 were presentation/submission only. Nothing below was done after the 2026-12-18 session; this section only records it. The developer's rules in section 2 still apply (no remote push, no signing-key rotation, no paid inference, secret scan before commit, never mark unverified checks as passed). The developer has now said the next session is the "final production release sprint": **a production deployment has not been requested or authorised in writing; ask before doing one.**

**State of the code.** Branch `main`, clean, **HEAD `f0c1f88`**. No remote. `npm run verify`: **227 pass, 0 fail**, secret scan passed (186 files). Latest development deployment: **4.16.0** (contains everything below; `forge lint` clean). Production: nothing deployed by this work.

Commits since `212f60c` (oldest first): `271cc76` no-op ledger writes, returning sources, owner release for missed deletions, bulk fetch · `82380d1` bounded-concurrency batch reads (L12) · `a3ba364` docs · `4172183`/`20ce251` S7/L3 mixed-visibility harness fixture · `a0d950f` read-only ledger head probe · `e87a65f` second MCP client, L12 pass record · `27b77d2` **security fix: unparsed source keys no longer named to callers who cannot view them** · `9c8bc1c` UI: themed controls, phone layout, keyboard-reachable timeline, 24 px targets, local preview · `014b5d6` runner for account B's tests, sweep and review records · `f3ce7db` second client: `offline_access`, short `/start` address, token renewal · `f0c1f88` **consent fix** (below).

**Authentication status**
- Forge CLI: authenticated at the time of the last deploy. **Run it only through the Terminal panel (`run_in_terminal`, tab `c2`) or Windows PowerShell, never Git Bash or the sandboxed shell**: under Git Bash the CLI runs GNU `whoami`, fails, and deletes `%LOCALAPPDATA%\Atlassian\Forge\credentials.json`. Never read or type the API token.
- Embedded browser pane: Atlassian/Google sign-in fails there. Do not ask for it. The developer uses Edge (both accounts work there).
- Account A: the `impasse` MCP tools in the assistant's session act as A and worked throughout.
- Account B: the standalone client `tools/mcp-second-client.mjs` registered and **B approved it** (13:35Z on 12-18) after the `offline_access` fix. That client is **no longer running** (it served for two hours; check `.harness/mcp-b/ready`, which is absent when stopped). B's token lived in that process's memory only; restart the client and B approves again at `http://127.0.0.1:8976/start`.
- **B has probably not yet allowed the Impasse app** (Forge user consent). The developer was asked to open Impasse in Jira as B and choose Allow access; **no answer was received, so treat it as not done.**

**Defects found this session**
1. *Fixed, deployed, not observed on Forge:* a user who had not allowed the app got an empty app and no consent prompt (the visibility check and handlers swallowed `NEEDS_AUTHENTICATION_ERR`). Now the UI lets the error through so Forge can show **Allow access**; agent channels get `CONSENT_REQUIRED`. Tests: `test/consent.test.js`. **Open question:** whether Forge really shows the prompt in the Jira global page for B. Observe it first.
2. *Fixed, local tests only:* disclosure of unparsed source keys (`27b77d2`, `test/status.test.js`).
3. *Not fixed / environment:* the app cannot see the private "Legal Restricted" Confluence space, so the S7 page fixture (page 6651906, space EO) is **not restricted**; restricting it needs the developer (page restrictions need a scope the app does not have: `write:confluence-content`, not added; a scope change is a major version, ask first).
4. *Unverified:* Forge shows the consent prompt for MCP/Rovo calls (unknown; agent channels just return `CONSENT_REQUIRED` text).

**Outstanding security/live tests (none of these has passed)**
- **S7** (restricted items invisible to B): B-side run is **void** (B saw nothing because the app was not allowed). Rerun after consent. Page half needs page 6651906 restricted by A.
- **L17** (basis fields, nothing hidden), **L3** (conflicting accept → `CONFLICTED_RESTRICTED`, no data; 6th attempt `RATE_LIMITED`; A's receipt reads as NOT_FOUND to B), **two-client L8** (exactly one of two conflicting accepts wins): scripted in `tools/live-b.mjs`, never run to a result.
- **L16** (permission loss between approve and accept): needs a PLAT issue B can view but not edit (a Jira permission change: ask first).
- Release flow and restore event in the live UI; visual validation inside Jira/Confluence (the local preview is **not** that); `forge-security-review` scanners (FSRT, OpenGrep: **not run**, PowerShell 5.1 script failure and unapproved binary download).
- Stop rules: if atomic accept (S1/L1), S2 or S7 fails, stop and report; **stop and report at once if restricted information reaches B** (`live-b.mjs` exits 2 on a leak).

**Verified live this session (development, one run each unless stated)**
L12 accept latency (200 issues/411 commitments): propose+accept p95 **1361 ms** vs target 2000 (earlier runs 1898 and 2022 ms); hourly sweep no longer writes empty versions (**one sweep observed**: ledger 56 → 57, entry 57 an `ACCEPT`); bulk fetch omits unviewable/missing ids; S7 fixture creation (`scope:01MA4GPJTTX1K480GEM6F72NJ8` full, `scope:01MA4GPMKR0WG5DKKJHWCVTHVC` shared, keys PLAT-33535/33536, LEGAL-1); account A: propose → approve → accept → receipt `rcpt:01MA4K3205JQR4BKAQY93H6NMT` Valid on all five checks (ledger 57, deadline 2027-03-15 on `e:66459:f`; this receipt is the one B must be refused).

**Exact next steps**
1. (Developer, 1 minute, Edge as B) open Jira → Apps → Impasse, choose **Allow access**. Note whether the prompt appeared. If an empty app appears instead, defect 1 is not fixed: investigate before anything else.
2. (Developer, optional) as A, restrict page 6651906 to yourself (keep the Impasse app if offered).
3. Start the client in a Terminal-panel tab: `node tools/mcp-second-client.mjs`; developer opens `http://127.0.0.1:8976/start` as B and approves.
4. Run `node tools/live-b.mjs s7`. Then `l8-prepare`; as A propose `DEADLINE e:66459:f 2027-02-15` on the shared scope (`scope:01MA4GPMKR0WG5DKKJHWCVTHVC`), have both accept together (`l8-approve`), confirm exactly one wins; then `l3`. Check each script's design assumptions against the fixture before trusting a pass.
5. Update `docs/VERIFICATION.md` with exactly what was observed; never mark unobserved checks as passed.
6. Remaining items above (L16, UI, scanners), the Devpost submission material, then commit locally. Push only if the developer supplies a private remote.

**Workarounds and conventions to keep**
`scripts/run-harness.ps1 -Spike <name> [-Query 'ns=…'] -Wait N` (spikes include `l12`, `s7p`, `head`, `disc`); results only through `forge logs -e development -n N --since 3m > .harness\x.txt`, which is **UTF-16** (`iconv -f UTF-16 -t UTF-8`); `run_in_terminal` takes one literal line, so put scripting in `.ps1` files; at most 6 terminal tabs. Local UI preview: `cd static/app; npm run preview:mock` (port 5199, sample data). Deploy: `forge deploy -e development --non-interactive` in tab `c2` (takes several minutes). Never include the developer's email or any account ID in evidence or external requests; scrub `712020:`/`557058:` ids (the client does so).

**Evidence preserved** (`docs/evidence/`): `live-l12-batch-concurrency-2026-12-18.jsonl`, `live-s7-fixture-2026-12-18.jsonl`, `live-s7-private-space-2026-12-18.jsonl`, `live-ledger-head-2026-12-18.jsonl`, `live-sweep-no-op-2026-12-18.jsonl`, `live-b-no-consent-2026-12-18.jsonl` (B's void first run: raw responses show no restricted data), plus earlier files and `validation-baseline.sha256`. Do not edit the validation workspaces.

## 0c. Current state (2026-12-18, fourth session) — read before 0b

- Atlassian sign-in does **not** work in the built-in browser (Google sign-in fails there). Do not ask for it again. Account B is driven over MCP instead.
- Sweep fix verified live; one disclosure defect fixed; UI phone/accessibility fixes deployed. See `docs/VERIFICATION.md` "Later session of 2026-12-18".

**Update:** B's MCP client is approved, but B must also open Impasse in Jira once and choose Allow access (Forge user consent); then rerun `node tools/live-b.mjs s7`.

**The one remaining manual session**
1. Developer, in Edge as B: open `http://127.0.0.1:8976/start` while `node tools/mcp-second-client.mjs` runs (PowerShell, repo root) and approve. The client waits indefinitely, then serves for two hours. First attempt failed for a missing `offline_access` scope (fixed, consent not yet proven).
2. Optional, developer in Edge as A: restrict Confluence page 6651906 to "only specific people" (keep the Impasse app if it is offered). Without it, the restricted-page half of S7 stays not run.
3. Then run, without the developer: `node tools/live-b.mjs s7`; `l8-prepare`, then A proposes `DEADLINE e:66459:f 2027-02-15` on the shared scope and both approve together (`l8-approve`); `l3`. Stop on any leak (the script exits 2).

Still open after that: L16 permission loss (needs a PLAT issue B can view but not edit: a permission change, ask first), release flow and restore event in the live UI, visual check inside Jira/Confluence, security scanners.

## 0b. Current state (2026-12-18, third session) — read before 0a

- Forge login restored; development 4.13.0 deployed; 0a's "blocked" items about deployment are done. Results: `docs/VERIFICATION.md` "Live results of 2026-12-18".
- Fixture ready: scopes `scope:01MA4GPJTTX1K480GEM6F72NJ8` (full) and `scope:01MA4GPMKR0WG5DKKJHWCVTHVC` (shared), page 6651906 (not yet restricted), LEGAL-1, PLAT-33535/33536.
- Waiting on the developer: restrict page 6651906 (keep the Impasse app able to view it); import account B's cookies into the built-in browser; run `node tools/mcp-second-client.mjs` and approve as B.
- Then: S7 (stop on any leak), L3, L17, two-client L8. L16 permission loss still needs an agreed way to give B browse-without-edit.
- Still to read: ledger head after the sweeps (`run-harness.ps1 -Spike head`).

## 0a. Current state (2026-12-18, later session) — read this first

Commits `271cc76`, `82380d1` + docs: no-op write fix, returning-source fix, owner release for missed deletions, bulk-fetch issue reads, `restored:page` trigger, parallel batch reads. Local: 215 tests pass [V]. **None is deployed or observed on Forge.** Details: VERIFICATION.md "Fixes of 2026-12-18". Section 5 "Fixes outstanding" items 1 and 2 are done in code.

**Blocked:** Forge CLI is logged out (probably caused by this session running `forge whoami` in the sandboxed shell, against §2). No deploy, logs or live tests until the developer runs `forge login` in the Terminal panel. The built-in browser is not signed in to Atlassian; Edge is read-only to computer use and no Chrome-extension browser is connected.

Next, in order: (1) developer: `forge login`; import Edge cookies for user A into the built-in browser. (2) `forge deploy -e development` (manifest is the `--confluence-test-data` build; adding an event must not need a scope change — stop if it asks). (3) With A's session: create the page in EO, restrict it to A, build a scope with `LEGAL-1`, that page and visible PLAT items, create a browse-but-not-edit fixture for L16. (4) Switch the pane to user B for S7 (stop on any leak), L3, L16; authorize a second MCP client as B for L17 and the two-client L8. (5) Sweeps check, one L12 run, record results.

## 0. Where things stand

- **In progress: second-account setup for S7 / L3 / L17 and L16 permission loss.** Done: a second user ("user B") invited and signed in; restricted Jira issue `LEGAL-1` created; native Jira denies user B access to it [R]. **No Impasse security test has been run as user B.** Native Jira denial is the precondition, not S7.
- Jira and Confluence share one dev installation since 2026-12-16; L8 passes with one caveat (race was one client) [V].
- Fail-closed source handling implemented; 205 tests pass [V, last run before the docs-only commits].
- Ledger version growth explained: hourly no-op writes; fix recommended, **not applied**.
- Schedule: the release-candidate date (Dec 18) is now. No RC tag, no production deploy. The open items below are not finished.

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
- Current standing instructions: stay within the existing demo environment with no additional subscription charges; preserve evidence and fixtures; do not rotate signing keys, enable paid inference, deploy to production or push; cosmetic changes and the L12 miss wait for the consolidated audit and final polish.
- Manual steps with the developer: **one instruction at a time**; the developer supplies results; never mark unverified checks as passed; do not troubleshoot the embedded browser (Atlassian sign-in fails there; the developer uses Edge).
- Privacy: never send the developer's email or account ID to external services; scrub `712020:…`/`557058:…` account IDs and emails from evidence; never log account IDs. Do not ask for or record user B's email or account ID.
- **Forge CLI only via the Terminal panel (`run_in_terminal`), never the sandboxed Bash/PowerShell** (a sandboxed run deletes the login). Never type/read the API token. Always open a fresh tab with `cwd D:\Codegeist\impasse` and a unique title (reusing a tab id can silently open in `D:\Codegeist`). `run_in_terminal` takes literal lines only (no pipes/variables); put scripting in `.ps1`. `forge logs > file` is UTF-16 → `iconv -f UTF-16 -t UTF-8`. Max 6 tabs.
- Ask the developer only when their intervention is genuinely needed; conserve model usage.

## 3. Environment

- Repo `D:\Codegeist\impasse` (git, branch main). App id `8047da57-dca4-4aa5-bd00-9be49f96b04b`; development environment id `dd3c133b-bccd-4c59-852b-6409882f74f3`.
- Dev site `one-atlas-shxs.atlassian.net`, cloudId `67ed25bb-d7d3-4e5a-9449-7685c708ee22`. **One shared installation** `480ac34b-3f0a-48fe-a55a-9648f394eed1` (Jira required, Confluence optional), development **4.10.0** [V]. Forge CLI 16.2.0; runtime nodejs24.x arm64.
- Plan: Jira and Confluence **Enterprise Demo** [R]. Two users: the developer (user A) and user B (Jira and Confluence user roles only, no admin, no manually added groups; no billing warning shown) [R].
- Scopes (dev): `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app`, `report:personal-data`, + dev-only `write:page:confluence`, `read:space:confluence`. Production manifest must not include the dev-only ones (test enforces).
- Manifest is generated: `node tools/gen-manifest.mjs` (dev, harness) · `--confluence-test-data` (current dev build) · `--production` (no harness, no test-data scopes).
- Harness (dev only, env `IMPASSE_DEV_HARNESS=1`, key in gitignored `.harness/key`, URL in `.harness/url`): `scripts/run-harness.ps1 -Spike <name> [-Issue KEY] [-Wait s]`. Results: `forge logs -e development -n N --since Xm > .harness\file.txt`.
- Commands: `npm test` / `npm run verify` (typecheck, tests, secret scan); `node tools/verify-receipt.mjs receipt.json [--pubkey …]`.

## 4. Status

Latest commits before this handover: `f7345a7` ledger version investigation · `d11474d` manual checks · `ef3d536` migration results · `123a9c8` agent-tool key lookup · `64d727e` shared installation, fail closed.

### Since the 2026-12-16 handover (details in VERIFICATION.md)
| Item | Result |
|---|---|
| Migration to one installation | PASS [V]; ledger, key, scopes, L16 receipt identical before/after |
| Fail closed with Confluence disconnected | PASS [V] (8 commitments, 2 page-based) |
| L8 external MCP | PASS [V] with caveat: race was two concurrent calls from one client |
| Reruns S1, L1, recovery, negotiation, L2, L5, L7, L11, L13 | PASS [V]; L16 re-read refused because the L8 agreement superseded its receipt |
| L12 rerun | **MISS by 22 ms** (accept p95 2,022 vs 2,000 ms) [V] |
| Edge checks: Jira page, issue panel, admin page, macro insert, Rovo | Passed [R], with limits; not visual validation |
| Ledger version 11 → 26 | Explained: hourly no-op `SOURCE_SYNC` per active receipt [V local reproduction + logs] |
| User B invited, signed in; `LEGAL-1` created; native Jira denies B | [R] 2026-12-18 |

### Fixtures on the dev site (labelled or named `impasse-test`; do not delete without asking)
- PLAT-33511–33522, Confluence pages 5275649 and 5341185 (space EO), test ledger namespaces (e.g. `l13l131797434914`), live agreements from L8/L16.
- `LEGAL-1`: restricted project `LEGAL` (instructed as team-managed, access Private, user B not added; settings not read back [A]). Intended summary `impasse-test restricted commitment: LEGAL review gate` [A].

## 5. Outstanding

### Security tests remaining (none run as user B)
| ID | What must hold | Needs |
|---|---|---|
| S7 (**stop rule**) | Through the app's `asUser` calls, user B's JQL `id in` omits `LEGAL-1` and the v2 page read refuses a restricted page | restricted Confluence page; a scope holding restricted and visible items; user B using Impasse |
| L3 | B's views exclude hidden items and show the banner; B's conflicting accept returns `CONFLICTED_RESTRICTED` with no data; 6th attempt `RATE_LIMITED`; B's receipt lookup `NOT_FOUND` | S7 fixtures |
| L17 | MCP responses as B carry `basis` fields and leak nothing hidden | an MCP client authorized as B |
| L16 permission loss | Apply to Jira writes nothing when the user can see but not edit the issue | a PLAT issue B can browse but not edit |
| L8 two clients | Exactly one of two conflicting accepts wins across two separate clients | second client (B's can serve) |

Also open: Rovo tool-calling re-measure; S3 (Teamwork Graph), S4 remainder, S5, S8; S6 one LLM call (spend needs approval); independent audit (BLUEPRINT §14.5); L9 fresh install on a clean site; production deploy (needs authorization).

### Fixes outstanding (none applied)
1. **No-op sweep writes.** `applyUpdates` (`src/services/sync.js`) commits a ledger version for a finishing claimed job with zero changes. Recommended: finish with a job-only fenced transaction; keep the atomic commit when something changed; regression test; live check over two sweeps. See `docs/evidence/ledger-version-investigation-2026-12-17.md`. Needs the developer's go-ahead.
2. No owner action to clear a source whose delete event was missed (it blocks accept).
3. L12 accept p95 22 ms over target (deferred to final polish).
4. Issue panel title truncated mid-word (cosmetic, deferred).

Not exercised: macro configuration and published rendering; page 5767169 version history after the macro check; trashed-page evidence (would delete test data).

### Deferred UI/UX and polish (do not start until told)
- Visual validation of all four surfaces per `docs/MANUAL-UI-CHECK.md` — **NOT DONE**.
- BLUEPRINT §12.3 gates (tokens, dark mode, all view states, `ads_analyze_a11y`, `ui-design-review`, keyboard walkthrough, 200 % zoom) and §12.2 Proof Canvas craft and copy rules.

## 6. Next actions (exact order)

1. **Developer (one instruction):** as user A, create a Confluence page in space EO titled `impasse-test restricted policy`, with one dated rule sentence (e.g. "Legal review must be at least 10 days after Engineering."), and restrict it to view and edit by user A only. Report the page id from the URL.
2. **Developer:** as user B (separate Edge session), open that page URL and confirm Confluence refuses it. Record as developer-reported.
3. **Agent:** work out, by reading the code only, how a scope can hold `LEGAL-1`, the restricted page and visible PLAT items (Impasse UI, MCP or an existing harness spike). A link `LEGAL-1` → a PLAT issue is the likely discovery path [A]. If a new harness spike or deploy is needed, propose it and wait for approval.
4. Build that scope as user A and record A's baseline view (status, commitments, proof).
5. **S7:** user B opens Jira → Apps → Impasse and the issue panel on the visible PLAT issue. Agent reads the function logs. **Any hidden value shown to B → stop and report.**
6. **L3:** banner, conflicting accept, rate limit, receipt lookup. Check B has Rovo access before the Rovo variant.
7. **L17** (and the two-client L8 race): MCP client authorized as B.
8. **L16 permission loss:** restrict edit on one visible PLAT issue for B (changes a permission or role setting: agree the method with the developer first).
9. Record results in VERIFICATION.md as they happen; commit locally.
10. Then: decide the no-op sweep fix; independent audit; consolidated polish pass; production and submission only with authorization.
