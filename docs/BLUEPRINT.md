# Impasse — Implementation Blueprint v2 (Codegeist 2026)

> **Prove it before you promise it.**
> Commitment verification for teams and their AI agents, built natively on Atlassian Forge.

**Status:** revision 2, after the independent review. This is a plan only: nothing has been implemented, deployed or billed.
**After approval:** step 0 copies this file to `D:\Codegeist\impasse\docs\BLUEPRINT.md`.

**Unchanged from v1:** the product direction, the tagline, the Forge-native architecture and the deadlines.

**Evidence labels used throughout:**
- **[M]** measured live on the dev site.
- **[D]** stated in the Forge or Atlassian docs, not yet run.
- **[S#]** unverified. A spike settles it, and the spike has a predecided fail-closed fallback.

---

## 0. Context

### 0.1 Why
Teams make promises in different places:
- Engineering in Jira fields.
- Legal in Confluence policies.
- Marketing in campaign plans.
- Sales in customer dates.

Each promise looks reasonable alone, but together they can be impossible, and people find out late. AI agents make this worse: two agents can each make a sound decision that, combined, cannot hold.

Impasse does three things:
- It finds the commitments.
- It proves whether they can all hold, with a checkable proof or witness.
- It negotiates the smallest way out. Accepted agreements are recorded in a linearizable ledger, and the receipts are re-checked as sources change.

### 0.2 Response to the review
| # | Finding | Resolved in | Decision in one line |
|---|---|---|---|
| 1 | Consistency | §5 | One installation-wide ledger head holds the compiled constraint graph. Every authoritative mutation is a single CE transaction that compare-and-swaps that head. Scopes are views over it. Accept checks every affected *z-free component*. |
| 2 | Mathematics | §4 | Domain-bounded STN: finite witness always, strict validation, safe with disconnected graphs. Exact "move the promise" and single-lever results. Minimality is claimed only with a lower-bound certificate. Brute-force and adversarial suites. |
| 3 | Authorization | §6 | A per-item visibility oracle uses asUser Jira/Confluence queries. Reads return per-caller views only. Accept uses the full ledger but reveals only `CONFLICTED_RESTRICTED`. Probes are rate-limited. asApp output never reaches a user unfiltered. Everything fails closed. |
| 4 | Negotiation | §7 | Approvals bind to a per-approver hash of the proposal revision, assumptions and consequences. A rebase is "material" exactly when that hash changes. All state transitions are compare-and-swap. |
| 5 | Receipts | §8 | Six independent status dimensions. A per-installation Ed25519 key with key IDs, falling back to HMAC with stated limits. Approvals are never carried across a material change. |
| 6 | Reliability | §9 | Atomic job deduplication and leases. Events are hints; the current source is fetched as truth. Bounded retries with a dead-letter state. Read-back resolves ambiguous writes. Source fingerprints are re-checked before commit. |
| 7 | Budget | §10 | LLM runs only on allowlisted installations. Each has a compare-and-swap reservation with worst-case charging. The caps sum to at most $4.00 of the $5. A kill switch exists. |
| 8 | Product depth | §3 | Jira discovery, Confluence macro discovery and deterministic text extraction with human confirmation are **Must**. The interactive Proof Canvas is **Must**. |
| 9 | Design | §12 | Custom UI (React + TypeScript + ADS) for the main page, if spike S5 passes. Otherwise a UI Kit shell with a Frame. The Proof Canvas code is the same either way. |
| 10 | Validation | §14 | 12 live tests including external MCP end to end. VERIFICATION.md keeps measured and target values in separate columns. A fail-closed alternative for every open capability. |

### 0.3 Ground truth
**Measured [M]:** validation app, live run on 2026-12-14.
| Capability | Result | Consequence |
|---|---|---|
| Jira REST asUser/asApp read, comment create/verify/delete | PASS | Jira is the primary source |
| Confluence v2 page create → v2 → versions → delete | PASS | Pages are versioned provenance |
| KVS persistence across invocations; shared KVS read from an action | PASS | Custom Entity Store (CE) is the store |
| Async queue: idempotent skip, controlled failure, resume | PASS | Job pattern reused (§9) |
| `avi:jira:updated:issue` trigger; `publishGlobal` | PASS | Staleness hints; opaque realtime |
| Forge SQL (harness used `executeRaw` DDL) | FAIL | Not used |
| Object Store | FAIL | Not used |
| Confluence page trigger | NOT EXERCISED | Spike S4 |
| Teamwork Graph asUser | Returned no data | Should tier; spike S3 |
| Forge LLM | Never called (0 free credits) | Spike S6, inside the budget |
| Cross-user isolation (T09) | UNVERIFIED | Live test L3 |

**From the docs [D] (checked for this plan):**
- **CE transactions:**
  - up to 25 operations, unique keys, a 4 MB payload, all-or-nothing;
  - per-operation `conditions` and a `check` operation, supporting `equalTo`, `notExists`, `exists` and comparisons on **typed attributes only**;
  - `get` is strongly consistent; index `query` is **eventually consistent**;
  - objects are limited to 240 KiB, with at most 20 entities and 7 indexes;
  - entities and attributes cannot be deleted after deploy.
- **Actions:** scalar inputs only; `context.accountId` is present; authorization must never rely on inputs; automation can call only GET actions.
- **`rovo:mcp`:**
  - 1 module per app, at most 50 tools;
  - endpoint `https://mcp.atlassian.com/forge/<appId>` with OAuth 2.1;
  - tools run with the invoking user's permissions;
  - a site admin must enable external MCP.
- **Jira:** `POST /rest/api/3/permissions/check` exists, but checking other users needs Administer Jira. Running JQL as the user enforces visibility natively.
- **Confluence:** the v1 `content/{id}/permission/check` exists, but checking others needs a Confluence admin. A v2 page read as the user enforces restrictions natively.
- **Offline impersonation:** declared per scope with `allowImpersonation: true` [D]. The native-function API is unverified (S8), and v1 does not use it.
- **Custom UI:**
  - served with a strict CSP;
  - `permissions.content.styles: unsafe-inline` is possible, but the docs warn it "may make your app ineligible for Runs on Atlassian";
  - ADS tokens come through `view.theme.enable()`.
- **`kvs.setSecret`/`getSecret`** exist (encrypted secret storage).

**Local toolchain [M]:** Node 22.23.5 locally (the Forge runtime is nodejs24.x), Forge CLI 16.1.0, git 2.56. **`gh` is not installed.**

### 0.4 Competition and schedule
**Competition:**
- Devpost closes **Tue Dec 22 2026, 12:00 PT**.
- Judges install from a distribution link into their own sites.
- Criteria are weighted equally: technical implementation, design, impact, innovation and presentation (video under 5 minutes).
- Bonus prizes targeted: **Atlassian MCP** (primary), **Best Agents**, **Teamwork Graph** (only if spike S3 passes).

**Schedule:**
| Date | Milestone |
|---|---|
| Dec 15 (evening) | Setup and critical spikes |
| Dec 16–17 | Implementation complete |
| Dec 18 | Audit, production deploy, fresh-site install, release candidate tag |
| Dec 19–21 | Video and submission only (no features) |

---

## 1. Product (direction preserved)

**Positioning.** Commitment verification infrastructure:
- Every promise becomes a typed, sourced constraint.
- Impasse proves whether the constraints can all hold, negotiates the smallest way out, records an agreement linked to its sources, and keeps it honest as sources change.
- Humans use Jira and Confluence. Agents use Rovo and MCP. Both go through the same ledger.

**Lifecycle:** Discover → Prove → Resolve → Negotiate → Verify → Revalidate.

**Vocabulary** (the same in the UI, API and docs):

| Term | Meaning |
|---|---|
| Scope | A named view over the ledger, e.g. "Atlas launch": JQL, Confluence pages, and agent or manual entries |
| Commitment | One typed promise with a canonical ID, owner, provenance, strength (HARD/NEGOTIABLE) and flexibility |
| Reading | The plain-language interpretation of a source. The owner confirms it |
| Verdict | `HOLDS`, `IMPOSSIBLE`, `CONDITIONAL`, `INCOMPLETE`, `OUT_OF_RANGE` (defined exactly in §4.3) |
| Proof | IMPOSSIBLE: a minimal infeasible set (a negative cycle). HOLDS: a witness schedule |
| Lever | A NEGOTIABLE commitment and its declared flexibility |
| Proposal | A versioned set of changes, with approvals bound to it |
| Receipt | A signed, hashed record of an accepted state, with independent status dimensions |

**Honesty invariants** (tested in §14):
- **H1.** HOLDS always comes with *"Mathematically possible under current commitments. This is not a delivery forecast."*
- **H2.** IMPOSSIBLE survives missing sources, because supersets of infeasible sets are infeasible. HOLDS with unreadable sources becomes INCOMPLETE.
- **H3.** Any verdict that depends on unconfirmed readings is CONDITIONAL and names them.
- **H4.** The LLM never decides feasibility and never auto-confirms.
- **H5.** "Minimal" appears only with a certificate (§4.6).
- **H6.** Per-caller views always say *"covers commitments you can view"*, whether or not anything is hidden.

**Audience and value (Business Teams):**
- Launch and program managers, PMO, RevOps/deal desk, legal ops and marketing ops.
- Platform teams who need an agent pre-flight check before an agent commits to anything.

**Differentiation:**
| Alternative | Its limit | Impasse adds |
|---|---|---|
| Jira Plans | Shows warnings | Proofs with provenance across Confluence and agents, exact ways out, multi-party approval, receipts that go stale, an agent pre-flight API |
| Constraint solvers | Need a hand-built model | Discovered, sourced, human-readable models |
| AI decision tools | Probabilistic | Deterministic math with self-validating certificates |
| Agent-approval systems | Judge one action at a time | Catch *joint* incompatibility at a linearizable ledger |

**Brand:**
- Tagline: *Prove it before you promise it.*
- Voice: calm and precise ("Impossible by 5 days").
- Mark: "≤" in a rounded square.
- Signature visual: the **Proof Canvas** (§12).

**Commercial model:**
- Marketplace per-user pricing, free for up to 10 users.
- Expansion through agent pre-flight volume, business calendars and portfolio scopes.
- The moat is a trusted commitment ledger that an organization's agents come to depend on.

---

## 2. Workflows

1. **Onboarding (3 clicks to the first verdict).** Three options:
   - **Explore a sample:** bundled snapshots, no site writes, badged *Sample*.
   - **Create sample in my project:** writes as the user, with a registry of every created ID. *Remove sample* deletes only what Impasse made.
   - **New scope from my work.**

   A capability probe reports each capability as available, off, or not on this site, and never throws. It checks:
   - Confluence installed;
   - the date, estimate and "Blocks" fields;
   - `rovo.isEnabled()`;
   - LLM allowlisted;
   - external MCP (documented).
2. **Discover** (§3). A preview such as "23 issues · 14 commitments · 3 readings need confirmation", then **Create**. Owners confirm readings one at a time or with *Confirm all of mine*.
3. **Prove.**
   - Verdict first, with the **Proof Canvas** and the **Proof Ledger** (the text equivalent; every line links to its source popup).
   - HOLDS shows the witness timeline, "What sets the earliest date" (§4.4) and individual slack.
4. **Resolve.** Three verified option types, each labeled with its certainty (§4.6):
   - move the promise;
   - a single lever;
   - combined levers.
5. **Simulate.**
   - Drag lever handles on the canvas, or use the slider list.
   - The same solver runs in the browser on the caller-visible graph and re-solves on every change.
   - Up to 3 scenarios can be pinned and compared.
   - Nothing becomes authoritative until **Propose**.
6. **Negotiate** (§7).
   - Approval cards appear in the issue panel, the Impasse inbox and Rovo ("What needs my approval?").
   - Approving binds to an exact revision.
   - The last valid approval triggers accept (§5.5).
   - Apply to Jira is optional (Should, §9.4).
7. **Verify / Revalidate** (§8, §9). Receipt staleness comes from triggers, poll-on-open and the hourly sweep. Outcomes: revalidated, needs re-approval, or BROKEN with a new proof.
8. **Agents.**
   - **MCP pre-flight** (`check_commitment`, GET, caller-visible data): nothing is recorded.
   - **Agent commitment** (`propose` + `accept`): goes through the same ledger.
   - **Two-agent race:** both proposals hold alone. The second is rejected by the ledger compare-and-swap plus the component check, with a proof that names the first (subject to §6 disclosure).

---

## 3. Discovery and extraction (Must)

**Deterministic discoverers.** One source fact becomes one commitment, which becomes one edge.

| Source | Commitment | Canonical ID |
|---|---|---|
| Jira `duedate` | DEADLINE `finish ≤ D` | `j:<issueId>:due` |
| Jira "Start date" (found through `/rest/api/3/field` by schema date and name) | RELEASE `start ≥ D` | `j:<issueId>:start` |
| Jira `timeoriginalestimate` | DURATION `finish − start ≥ ceil(s/28800)`; assumption "1 estimate day = 1 calendar day" | `j:<issueId>:est` |
| Jira link "Blocks" (A blocks B) | PRECEDENCE `start(B) ≥ finish(A)` | `jl:<linkId>` |
| Confluence **Impasse commitment macro** (structured fields: kind, subjects, value, unit, strength, flex, owner) | any kind | `c:<pageId>:<macroLocalId>` |
| **Text readings** from linked Confluence pages and Jira descriptions | candidate readings | `t:<srcType>:<srcId>:<quoteHash12>` |
| Agent / manual | explicit, anchored to at least 1 issue or page | `a:<ulid>` |

Events are `e:<issueId>:s`, `e:<issueId>:f` and milestones `m:<ulid>`. IDs use the **issue ID, not the issue key**, so they survive project moves.

### Deterministic text extractor (Must, no LLM)
**Grammar,** applied per sentence of normalized plain text:
- **Gap after another event:** "(at least | minimum of | no less than | requires?) N (calendar)? days (after | following | from) ⟨anchor⟩" becomes PRECEDENCE with lag N.
- **Deadline:** "(by | no later than | on or before) ⟨date⟩" means `≤ D`; "before ⟨date⟩" means `≤ D−1`.
- **Release:** "(no earlier than | not before) ⟨date⟩" means `≥ D`; "after ⟨date⟩" means `≥ D+1`.

**Inputs it accepts:**
- Numbers as digits, or words from one to sixty.
- Dates in ISO format, "Feb 1, 2027" or "1 February 2027". Numeric slash dates are rejected as ambiguous.

**How the anchor is resolved:**
- An issue key in the same sentence.
- Otherwise the page's linked issue.
- Otherwise the reading is marked **needs subject**, and the user picks one.

**"Business days":**
- Flagged as `UNSUPPORTED_UNIT`, with the prompt "Confirm as N calendar days or edit".
- A conversion is recorded as an assumption.

**Bounds:**
- At most 20 pages and 50 KB of text per page.
- At most 30 candidates per source.
- Dismissed readings are remembered by (source, quoteHash) and do not come back.

**Every reading:**
- stores the exact quote span and the source version;
- starts unconfirmed.

### Other discovery sources
**LLM extraction (Should, §10):** improves recall. It goes through the same quote verification, bounds and confirmation flow.

**Teamwork Graph (Should, S3):**
- `atlassianUserInTeams` labels owners by team.
- `jiraWorkItemHierarchy(BLOCKED_BY)` suggests upstream blockers outside the scope.
- Fallback: assignee plus Jira project name, and REST links.

**Owners:**
| Source | Owner |
|---|---|
| Jira | Assignee, otherwise the reporter |
| Macro | The `owner` parameter, otherwise the page owner |
| Agent | The invoking account |

---

## 4. Mathematics

### 4.1 Domain and strict validation
- **Time** is an integer day index counted from 1970-01-01, using integer civil-date arithmetic. `Date` local-time arithmetic is never used.
- **Dates:**
  - must match `^\d{4}-\d{2}-\d{2}$` exactly and round-trip as real calendar dates (`2027-02-29` is rejected);
  - must fall within `[D_min, D_max] = [2000-01-01, 2100-12-31]`.
- **Numbers:**
  | Value | Allowed range |
  |---|---|
  | Durations | 0..3650 |
  | Lags | −365..3650 |
  | Flexibility | 0..365 |

  All must be safe integers. Floats, NaN and exponent forms are rejected.
- **On violation:** the commitment is excluded and listed under "Couldn't read", and the verdict becomes INCOMPLETE.

### 4.2 Network
- An edge `i→j` with weight `w` means `t_j − t_i ≤ w`.
- Commitments map one-to-one to edges, using the v1 edge table:
  | Kind | Edge |
  |---|---|
  | RELEASE | `t→z`, −D |
  | DEADLINE | `z→t`, +D |
  | DURATION | `f→s`, −d |
  | PRECEDENCE | `b→a`, −ℓ |
  | MAX_GAP | `a→b`, +g |
- **System edges** (labeled and never user-editable):
  - implicit `f→s`, 0;
  - **domain bounds** for every event: `v→z` weight −D_min and `z→v` weight +D_max.
- **What the domain bounds guarantee:**
  - Every event is reachable from and to `z`, so disconnected components are handled from a single source.
  - Every event has a finite earliest and latest time, and a finite witness always exists when the graph is feasible.
- **Lemma (tested):** a domain edge lies on a negative cycle only if some commitment forces a value outside the domain. The verdict is then `OUT_OF_RANGE` (an input problem), never IMPOSSIBLE. Proofs never contain system domain edges, and the verifier asserts this.
- **Display:** when an event's earliest value is set by its own domain edge (its shortest-path-tree predecessor), the UI shows "no lower bound". The latest value works the same way.

### 4.3 Verdicts (exact definitions)
Let A be the analysis set (the per-caller view, or the full component for accept), U ⊆ A the unconfirmed readings, and X the sources that couldn't be read or failed validation.
1. If `A \ U` is infeasible → **IMPOSSIBLE**, with a proof that uses only confirmed commitments.
2. Else if `A` is infeasible → **CONDITIONAL** ("impossible if these readings are right"), naming the readings in U on the proof.
3. Else if `U ≠ ∅` → **HOLDS · conditional on n readings**.
4. Else if `X ≠ ∅` → **INCOMPLETE** ("holds for what Impasse could read").
5. Else → **HOLDS**.

**"Impossible by N days"** is defined only for a scope promise milestone M with deadline P:
- If A without the promise edges is feasible, then N = e(M) − P, computed without the promise edges. This is exact.
- Otherwise there is no single N, and the UI shows each proof's cycle deficit.

### 4.4 Solver (`domain/solver.js`)
- **Algorithm:** Bellman–Ford from `z` on the graph (latest values `l = δ(z,·)`) and on the reversed graph (earliest values `e = −δ(·,z)`).
- **Determinism:** edge order is sorted by canonical ID, and cycles are rotated to start at the smallest ID. The same input always gives the same certificate bytes.
- **Negative cycles:** a relaxation in pass |V| triggers a predecessor walk of |V| steps, then the cycle is traced. Because of the domain edges, every cycle is reachable from z, so detection is complete.
- **Additional conflicts:** after a proof, remove one of its edges (deterministic choice) and search again, up to 5 times. These are labeled **"more conflicts found — others may exist"**, never "all" and never "independent".
- **Minimality:** a simple negative cycle is *a* minimal infeasible subset (removing any one edge leaves a set of paths, which is feasible). It is **not necessarily the smallest**. The UI says "a minimal proof".
- **"What sets the earliest date"** (replaces "critical chain"): the shortest-path-tree predecessor path that determines e(M) on the reversed graph. It is exact, with ties broken by stable order.
- **Individual slack:** `l(v) − e(v)`, labeled "individual, not additive".
- **Bounds:**
  - at most 1,500 events and 4,000 edges per installation (§5.2);
  - accept-time components of at most 1,500 edges;
  - client what-if on at most 300 events.
- **Targets** (measured in §14, not claimed beforehand):
  | Operation | Target |
  |---|---|
  | Client re-solve | ≤ 16 ms p95 |
  | Server component solve | ≤ 100 ms p95 |

### 4.5 Verifier (`domain/verifier.js`, independent code)
- **Certificates validate themselves:**
  - a witness proves feasibility (every edge, including system edges, is checked);
  - a negative cycle proves infeasibility (edges exist with their stated weights, chain head to tail, close, Σw < 0, contain no domain edges, and the deficit matches).
- **Floyd–Warshall cross-check:** runs in tests, and at receipt issuance when |V| ≤ 400.
- **On disagreement:** the accept aborts with `VERIFIER_DISAGREEMENT`, and the case is audited.

### 4.6 Resolution
- **R1, move the promise (exact):** e(M) without the promise edges, provided the rest is feasible.
- **R2, single lever (exact):**
  - `r* = max(0, −(w + δ_{G−e}(j,i)))`;
  - if `G−e` still contains a negative cycle, the lever is "not enough alone";
  - the result is re-verified after relaxing.
- **R3, combined levers:**
  - Greedy by owner-declared cost per day: relax the cheapest lever on the current cycle by `min(deficit, remaining flex)`, and repeat.
  - Relaxing only increases weights, so it cannot create new negative cycles.
  - The result is always re-verified.
- **Lower-bound certificate:** every negative cycle C_k found must be covered, so `LB = max_k FK(Δ_k, levers on C_k)`, where FK is the exact fractional-knapsack cover cost.
  - If the greedy cost equals LB → **"fewest negotiated days — proven"**.
  - Otherwise → **"verified to hold; at most G days above the best bound"**.
  - The canonical example has a single cycle, so it is proven.
- **Overlap levers:** a lag can drop to −k.

### 4.7 Math tests
| Suite | What it checks |
|---|---|
| `dates` | Round trips 2000–2100, leap years, rejection cases (`2027-02-29`, `2027-2-1`, ` 2027-02-01`, `1e3`) |
| `compile` | Every kind maps to the right edge, 1:1 provenance |
| `solver.property` | 10,000 seeded random STNs. Bellman–Ford agrees with Floyd–Warshall; every certificate verifies; every witness satisfies all edges |
| **`bruteforce`** | 2,000 instances with ≤ 3 events and 100 with 4 events, weights in [−6, 6]. Exhaustive integer search over the provable window `[−6n, 6n]` decides feasibility independently of shortest paths, and must match. Brute-force minimal lever combinations must equal every "proven" claim |
| **`adversarial`** | Zero-weight cycles (feasible boundary), negative self-loops, parallel and duplicate edges, events with no constraints, disconnected components, chains of 1,500 nodes, all-equal dates, ties, out-of-domain pushes → OUT_OF_RANGE, proofs never containing domain edges |
| `mus` | Removing any single edge from a proof makes the remainder feasible |
| `resolve` | r* matches brute force over 0–60 days; LB ≤ greedy always; "proven" only when they are equal |
| `scenarios` | Canonical Atlas: IMPOSSIBLE, N = 5, earliest 2027-02-06 (Sat). After Legal 10→7 and overlap 2: HOLDS, slack 0, minimality proven |

---

## 5. Ledger and consistency

### 5.1 Identity and boundaries
- **Canonical IDs** (§3) do not depend on scope. A source that appears in many scopes is **one** commitment.
- **Scopes are views:** a definition plus a membership list.
- **Consistency boundary:** the whole installation. There is one ledger head.
- **Feasibility unit:** the *z-free component*, defined as a connected component of the event graph with `z` and the domain edges removed. Every simple cycle passes through `z` at most once, so it lies inside one component plus z. Therefore:
  - feasibility of the whole ledger ⇔ feasibility of every component;
  - overlapping scopes and cross-scope cycles share events, so they share a component and are always checked together;
  - an unrelated infeasible scope never blocks an accept elsewhere.

### 5.2 Authoritative state
**Entity `ledger`, key `head`** (one strongly consistent get returns the whole consistent graph):
- `version` (int, typed);
- `graphHash`;
- `events[]`;
- `edges[]` as compact tuples `[cid, from, to, w, status, rev, flags]`;
- `updatedAt`.

**Size budget:** at most 200 KiB. That gives a v1 capacity of **4,000 edges and 1,500 events per installation**. It is enforced: a sync over capacity is rejected with `CAPACITY` and shown on the admin page. Sharding by component is future work and is not claimed.

**Detail records:**
- `commitment/<cid>`: `rev` (int, typed), provenance, reading, owner, quote, source fingerprint.
- `scope/<sid>`: `rev`, definition, membership.

**Invariants** (each has a test):
- **L1.** Any write to a commitment, a scope membership or the head is a transaction that compare-and-swaps `head.version` from N to N+1 and creates `journal/jrn:<N+1>` with the condition `notExists`.
- **L2.** At every committed version, `head.edges[cid].rev == commitment[cid].rev`.
- **L3.** After any accept, every z-free component that contains an endpoint of a changed edge is feasible. Dismissed readings are excluded; everything else is included.
- **L4.** Journal versions are contiguous, and entries are immutable.
- **L5.** No decision reads an index `query`. Decisions read by key only. Index queries serve listings only (inbox, receipts list, activity).

### 5.3 Snapshot reads
1. One `get(head)` gives the consistent graph at version N.
2. Detail records are fetched by key.
3. If any detail's `rev` differs from its head tuple → re-read the head (seqlock pattern), up to 3 times.
4. If it still differs → `STATE_CHANGING`, which is retryable.

### 5.4 Mutation transaction template and worst-case operation count
**Operations in one transaction:**
| Operation | Condition | Count |
|---|---|---|
| head | `version == N` | 1 |
| journal | `notExists` | 1 |
| commitment records | `rev == r`, or `notExists` | k |
| scope | `rev` | ≤ 1 |
| proposal | `stateVersion == s` | ≤ 1 |
| receipt | `notExists` | ≤ 1 |
| outbox / job | `notExists` | o |

**Limit:** 25 operations, so k + o ≤ 20.

**Enforced caps:**
- At most 12 changed commitments per proposal.
- At most 4 outbox entries per accept.
- At most 18 commitments per source-sync batch.
- Payload at most 4 MB.

**On a failed condition:**
1. Reload and recompute.
2. Retry up to 5 times with jittered backoff of 50–400 ms.
3. Then return `BUSY_RETRY`. The UI shows "Busy, try again"; MCP gets a retryable code.

**Contention:** one global head serializes all writes. The expected rate is under 1 write per second. In the worst case (a bulk edit of 200 issues), about 12 sync transactions run through one deduplicated sync job, and concurrent user accepts retry with a bound.

### 5.5 Accept (concrete)
1. Get the head (version N), the proposal (stateVersion s) and the detail records. Check the state, and check approvals against the current binding hashes (§7).
2. **Source fingerprint check:**
   - Read the current field values and page versions for the commitments in the affected components, as the app (bounded at 200 issues and 20 pages).
   - If any differ → run a sync transaction, which bumps the head, then go to step 1.
3. Apply the changes to get G′. Compute the affected z-free components with union-find. Solve and verify each one.
4. If any is infeasible → compare-and-swap the proposal to `CONFLICTED`. The proof is disclosed under §6.3.
5. Build the receipt over the affected components. Accept-time components are capped at 1,500 edges, otherwise `CAPACITY`.
6. Commit the transaction (§5.4). If it fails, go to step 1 (up to 5 times).
7. Publish realtime `{v: N+1}`, which is opaque.
8. Write-back runs only if requested (§9.4).

**Idempotency:** a repeated `accept(proposalId, idempotencyKey)` on an already ACCEPTED proposal returns the same receipt.

**Already-infeasible components** *(superseded by amendment A1)*: the state before the proposal does not matter. A proposal is accepted exactly when every affected component **after** the change is feasible and authorization holds (§18 A1).

### 5.6 Reads, caching, sync
- **Analyses** (GET) run on the **caller-visible subgraph** of the head.
- **Cache key:** `analysis:<graphHash>:<visibleSetHash>:<qHash>`, with a 10-minute TTL. Callers with identical visible sets may share results safely; no content outside the visible set ever enters the cache.
- **Source sync** records observed reality:
  - triggered by events, poll-on-open, the hourly sweep, and step 2 of accept;
  - runs as one transaction with journal type `SOURCE_SYNC`;
  - needs no approval;
  - may make components infeasible, which affected receipts surface as BROKEN.

### 5.7 Spike S1 and fallback
**S1 verifies:**
- a conditional `set` with `equalTo` on a typed integer rolls back the whole transaction;
- `notExists` on the journal works;
- a ~200 KiB `any` attribute inside a transaction works;
- the error is distinguishable from other errors.

**Fallbacks, in order:**
1. **F1:** use the journal `notExists` key alone as the compare-and-swap.
2. **F2:** Forge SQL with `migrationRunner` on a consumer and `UPDATE ... WHERE version=N` checked by affected rows, after SQL is re-validated live.
3. **If both fail:** concurrent accept is disabled (fail closed), and the "linearizable ledger" claim is removed from the video and the Devpost text.

---

## 6. Authorization and disclosure

1. **Principal.**
   - It is `context.accountId`, which must be present and not anonymous or unidentified. Otherwise the request fails with `UNAUTHENTICATED`.
   - The principal is never taken from inputs. `declaredAgent` is a self-declared, unverified label.
2. **Visibility oracle** `V(principal, sources)`, run per request and memoized only within one invocation (never persisted):
   | Source | How visibility is decided |
   |---|---|
   | Jira issues | As the user, `POST /rest/api/3/search/jql` with `jql: id in (…)`, at most 100 per call, `fields:["id"]`. Jira enforces project permissions and issue security |
   | Confluence pages | As the user, `GET /wiki/api/v2/pages?id=…`, at most 250 per call. Confluence enforces space permissions and page restrictions |
   | Jira links | Visible only if both issues are visible |
   | Readings | Visible only if their source is visible |
   | Agent/manual commitments | Visible only if all anchors are visible |
   | Any oracle error (401, 403, 429, 5xx, timeout) | Not visible. Mutations that need it fail with `SOURCE_AUTH_UNAVAILABLE` (fail closed) |
3. **Disclosure rules.**
   | Operation | Data used | What the caller gets |
   |---|---|---|
   | scope-status / explain / check / simulate / resolutions (GET) | Visible subgraph only | Full detail of the visible part, plus the H6 banner |
   | accept | Full component (needed for safety) | If the proof is entirely visible: the proof. Otherwise `CONFLICTED_RESTRICTED` with no numbers, IDs, owners or counts |
   | receipts list / verify | Receipts whose sources are all visible | Others don't exist for this caller (`NOT_FOUND`, indistinguishable from a missing receipt) |
   | issue panel | Caller-visible | Same rules |
   | realtime | — | Opaque `{v}` only |
   | notifications and comments | — | Minimal text, no values |
   | Rovo / MCP | Same service layer | Same rules |
4. **Probing defenses.**
   - `CONFLICTED_RESTRICTED` is limited to 5 per hour per (principal, component), then `RATE_LIMITED`.
   - Each one is audited and appears in the inbox of the restricted commitments' owners.
   - All actions are rate-limited to 60 per minute per principal.
   - Residual risk: at most 1 bit per allowed attempt. This is written in `SECURITY.md`.
5. **asApp policy.** asApp is allowed only for:
   - storage;
   - reading source values and versions for sync and fingerprint checks (results are disclosed only through rule 3);
   - minimal notification comments posted as the app.

   It is never allowed for returning content without the visibility oracle, or for writing user-owned fields.

   **Enforced in code:** `adapters/` exports separate `asUser*` and `asApp*` functions, and a test fails if any module outside `services/sync|fingerprint|notify` imports an `asApp*` function.
6. **Admin check.** As the user: `GET /rest/api/3/mypermissions?permissions=ADMINISTER`.
7. **Identity in actions (S2, highest-priority spike).**
   - If `asUser()` does not work inside actions called from Rovo or external MCP:
     - tools that need visibility return `AUTHZ_UNAVAILABLE`;
     - only `verify_receipt` (integrity and math, no source data) stays available.
   - The MCP bonus claim is reduced accordingly. **No asApp fallback.**

---

## 7. Negotiation

**Proposal record:**
- `id`, `revision` (incremented on every edit), `stateVersion` (int, typed), `baseVersion`;
- `changes[]`, `assumptions[]`;
- `requiredApprovers[]`, `approvals{acct → {revision, bindingHash, at}}`;
- `expiresAt` (14 days), `idempotencyKeys[]`.

**Who must approve:**
- The owners of every changed existing commitment.
- For additions only, the proposer alone; the feasibility check covers everyone else.
- HARD commitments can't be changed by a proposal; only a source re-declaration changes them.

**Binding hash for approver a:**
`SHA-256(canonical{proposalId, revision, changes, assumptions, consequences_a})`, where `consequences_a` is:
- the post-change verdict of each affected component;
- the earliest date of each affected promise;
- the new values and slack of a's own commitments.

Changes to unrelated slack are not included, so they never invalidate an approval.

**Material change:**
- When the head moves, the bindings are recomputed on the rebased state.
- An approval whose hash changed becomes **INVALIDATED**, with a reason (e.g. "Engineering finish moved Jan 20 → Jan 22").
- An edit by the proposer invalidates all approvals.

**State machine** (every transition is a compare-and-swap on `stateVersion`; the loser re-reads):
| From | Event | To | Guard |
|---|---|---|---|
| DRAFT | submit | PENDING_APPROVAL | Proposer; validation |
| PENDING_APPROVAL | approve(a) | PENDING_APPROVAL / READY | a is required; the binding hash equals the current one |
| PENDING_APPROVAL / READY | decline(a) | DECLINED | a is required |
| READY | rebase invalidates a binding | PENDING_APPROVAL | — |
| READY | accept OK | ACCEPTED | Inside the ledger transaction (§5.5) |
| READY | accept infeasible | CONFLICTED | — |
| CONFLICTED | revise | PENDING_APPROVAL (rev + 1) | Proposer |
| PENDING / READY / CONFLICTED | withdraw | WITHDRAWN | Proposer |
| PENDING / READY / CONFLICTED | sweep, `now > expiresAt` | EXPIRED | Condition on stateVersion |

- **Terminal states:** ACCEPTED, DECLINED, WITHDRAWN, EXPIRED.
- **Last approval:** the approve transaction is followed by an accept attempt. If that attempt returns BUSY, the proposal stays READY and the sweep or any participant retries.
- **Approval UI shows:**
  - the exact changes, the assumptions and the consequences for that approver, plus a short binding code;
  - the button text "Approve revision 3";
  - for parts the approver can't view: "includes changes you can't view". The approval still binds to the full hash.

---

## 8. Receipts

**Canonical JSON:**
- sorted keys, integers only, ISO dates;
- version, kid, scope and component IDs, `ledgerVersion`, `graphHash`, `prevReceiptHash`;
- commitments with their source fingerprints, assumptions, calendar, verdict plus witness;
- approvals with binding hashes, `acceptedBy {accountId, channel, declaredAgent?}`;
- `sourcesCheckedAt`, `issuedAt`.

**Status dimensions** (never collapsed into one):
| Dimension | Values | Computed from | Who can check |
|---|---|---|---|
| integrity | VALID / INVALID | `contentHash = SHA-256(canonical)` plus the signature (kid) | Anyone with the public key |
| math | PROVEN / FAILED | Witness checked against the listed constraints | Anyone (open `tools/verify-receipt.mjs`, no dependencies) |
| authorization | APPROVED / NEEDS_REAPPROVAL(list) | Recorded binding hashes | Impasse |
| freshness | CURRENT / STALE(list, with field diff) / UNKNOWN | Live source fingerprints compared with recorded ones, per caller | Impasse, per caller |
| writeBack | NOT_REQUESTED / APPLIED / PARTIAL / FAILED / AMBIGUOUS | Outbox | Impasse |
| lifecycle | ACTIVE / SUPERSEDED(by) / BROKEN | Revalidation | Impasse |

**Overall validity** (amendment A2) requires all five of: integrity VALID, math PROVEN, authorization APPROVED, freshness CURRENT, lifecycle ACTIVE.
- `writeBack` is shown separately and never affects validity.
- If any dimension fails, the UI names it. NEEDS_REAPPROVAL shows as "Holds — awaiting re-approval from X", never as "Valid".

**What "source version" means:**
| Source | Fingerprint (decides staleness) | Recorded for display only |
|---|---|---|
| Jira field | SHA-256 of the normalized mapped value | `updated` (not used for staleness, to avoid false stales) |
| Jira link | Hash of (id, type, direction) | — |
| Macro | Hash of the macro parameters | Page version |
| Text reading | Quote still present in the current page or issue version | — |
| Agent / manual | Ledger `rev` | — |

**Revalidation:**
- If the state is still feasible → a new receipt that supersedes the old one, with a diff.
- Approvals carry over **only** for approvers whose binding hash is unchanged. The rest are marked NEEDS_REAPPROVAL. Nothing is carried over silently.

**Signing:**
- A per-installation Ed25519 key is generated on first use. The private key is stored with `kvs.setSecret('signing:<kid>')`.
- The keyring (public keys, created and revoked dates) is kept in `settings`.
- The admin page has *Rotate key*. Receipts signed with retired keys still verify; receipts signed with revoked keys are flagged.
- Spike S9 checks that `node:crypto` Ed25519 works in the runtime. If not, **HMAC-SHA256** with a per-installation secret is used, and the UI and docs state that integrity can then be verified only by this Impasse installation.

**Limitations stated in the docs:**
- A signature proves that *this installation* issued the receipt. It does not prove what the sources said; Impasse is trusted for its snapshots.
- There is no trusted timestamp.
- A compromised key affects only that installation.

**Tamper evidence:** a hash chain per scope, plus the journal version.

---

## 9. Reliability

1. **Jobs.**
   - The key is a dedup key (e.g. `sync:jira:<issueId>:<updatedMs>`, `reval:<componentHash>:<headVersion>`). It is created with `notExists`, so duplicate jobs are dropped atomically.
   - States: `QUEUED → RUNNING(leaseUntil, attempt) → SUCCEEDED | RETRY_WAIT(nextAt) → DEAD` (after 5 attempts). Transitions compare-and-swap `jobVersion`.
   - Backoff uses `delayInSeconds` 30/60/120/300/600.
   - The sweep reclaims expired leases.
   - DEAD jobs show on the admin page and in Activity with a Retry button.
2. **Out-of-order and lost events.**
   - Triggers are *hints*. The job fetches the current source state as truth and applies it only if the source version is newer than the one recorded (Jira `updated` ms, Confluence version number). Older or equal → no-op.
   - Lost events are caught by:
     - the **hourly** reconciliation sweep (`scheduledTrigger`, cursor-based, at most 200 issues and 20 pages per run, covering commitments in ACTIVE receipts and open proposals);
     - poll-on-open.
3. **Source change during accept.** The fingerprint check in §5.5 step 2 handles it. The window between the check and the commit is documented. Any later change marks the receipt STALE through the trigger or the sweep. *Ledger atomicity covers Impasse state only; Jira and Confluence can change at any time.*
4. **Write-back (Should).**
   - *Apply to Jira* runs **synchronously as the accepting user** right after commit. For each field: write, then read back, then record APPLIED.
   - On timeout or 5xx → AMBIGUOUS → read back:
     - value equals the intended value → APPLIED;
     - value equals the previous value → retry allowed (setting a value is idempotent);
     - anything else → CONFLICT. The new value is never overwritten.
   - Retries need a user click (as that user). **Background jobs never write user-attributed data.**
   - App notification comments carry the comment property `impasse.outbox=<id>`, which is checked before any retry so a comment is never posted twice.
5. **Interrupted invocations.** Every step after commit is idempotent and recorded. If a crash happens after commit, the outbox stays PENDING and the UI shows "Not applied to Jira — Apply". The ledger stays consistent regardless.
6. **Background identity.** Triggers, consumers and the sweep run as the app and are restricted to §6.5. Offline impersonation (S8) is investigated but **not used in v1**.
7. **Failure semantics.**
   | Failure | Behavior | User sees |
   |---|---|---|
   | CE condition fails | Bounded retry | `BUSY_RETRY` |
   | Visibility oracle fails | Fail closed | "Couldn't confirm your access" |
   | A source can't be read | INCOMPLETE | "2 sources couldn't be read" |
   | Verifier disagrees | Abort and audit | "Internal check failed; nothing was recorded" |
   | Over capacity | Reject sync | Admin banner |
   | LLM budget exhausted | Feature off | Admin meter |
   | Job DEAD | Surfaced | Retry button |

---

## 10. LLM budget ($5 aggregate, enforced conservatively)

**Why an allowlist:**
- Forge storage is per installation. A counter across installations would need external egress, which breaks Runs on Atlassian.
- So the aggregate limit is enforced **by construction**:
  - LLM runs only where the `cloudId` is in `IMPASSE_LLM_ALLOWLIST` (an encrypted variable per environment, set by the developer);
  - the admin toggle must be on;
  - the global kill switch `IMPASSE_LLM_ENABLED` must not be `false`.
- **Caps:** the dev site gets $3.00. Production has an **empty allowlist** by default, so judges get the deterministic extractor. Every cap is listed in `docs/VERIFICATION.md`, and Σ caps ≤ $4.00, keeping $1.00 in reserve for spikes and measurement error.

**Reservation protocol** (on `budget/install`, compare-and-swap on typed integers in microdollars):

Worst-case cost per call: *superseded by amendment A3* (an upper bound from the full serialized request; about $0.0078 per call).

Steps:
1. **Reserve** (CAS, condition `spent + reserved + worst ≤ cap`) → `reserved += worst`.
2. **Settle:** charge the actual cost from the usage fields, or the worst case if usage is missing. Then `spent += charge`, `reserved −= worst`.
3. **Errors, timeouts and unknown billing** are charged at the worst case.
4. **The sweep** settles reservations older than 15 minutes at the worst case.

**Per-call bounds:**
- one forced tool call;
- input truncated;
- the output cap parameter (its name is confirmed in S6);
- no temperature setting;
- at most 1 retry, which is reserved separately.

**Accounting:** measured spend is reconciled from the usage fields and the Developer Console and recorded. Nothing is estimated after the fact.

---

## 11. Architecture

**Topology.** A single new app, `impasse`, in `D:\Codegeist\impasse`, installed on Jira and Confluence. The validation workspace is never modified.

```
Custom UI page (or UI Kit shell + Frame)   UI Kit: issue panel · admin · macro
        │ invoke                                   │ invoke
Rovo chat / Studio / external MCP ── actions ──────┤
Triggers · hourly sweep · consumers ───────────────┤
                                                   ▼
services/ (discover, sync, fingerprint, analyze, propose, approve, accept, revalidate, receipts, outbox, budget, sample)
   ▼                 ▼                          ▼                  ▼
domain/ (pure)   store/ ledger · repo · jobs    authz/ oracle      adapters/ jira · confluence · llm (asUser*/asApp*)
```

**Language decision:**
- `domain/`, `services/` and `handlers/`: JavaScript with JSDoc types, checked by `tsc --noEmit --checkJs` in `npm run verify`.
- Frontend: TypeScript (TSX, built with Vite).
- Why: this avoids `.ts` import-extension friction between the Forge bundler, Node tests and Vite, while keeping type checking.
- Tests: `node --test`, with no dependencies.

**Layout:**
```
src/
  domain/   dates compile solver verifier explain resolve receipt canonical extract ids errors
  services/ (as above)
  store/    entities ledger repo jobs budget ratelimit
  authz/    oracle disclose
  adapters/ jira confluence llm
  handlers/ resolvers actions triggers consumers scheduled
static/app/      Custom UI page (Vite, React 18, TSX)
static/canvas/   Proof Canvas (shared TSX; the Frame build target in the fallback)
src/frontend/    UI Kit surfaces
skills/          rovo:skill SKILL.md ×2
agent-skills/    open-source SKILL.md for third-party MCP agents
tools/verify-receipt.mjs
fixtures/  test/  docs/
```

**Modules:**
| Module | Purpose | Tier |
|---|---|---|
| `jira:globalPage` | Home, Scope (Verdict/Canvas, Commitments, Simulate, Negotiation, Receipts, Activity), Inbox | M |
| `jira:issuePanel` (UI Kit) | Commitments on this issue, approval cards | M |
| `jira:adminPage` (UI Kit) | LLM meter, keyring, DEAD jobs, capacity, MCP setup, sample cleanup | M |
| Confluence `macro` (UI Kit, with config) | Structured commitment plus a status chip | **M** |
| `rovo:agent` and 2 × `rovo:skill` (Preview) | Conversational pre-flight, explanation, negotiation | M (skills fall back to the agent prompt only) |
| 11 × `action` | The tool surface | M |
| `rovo:mcp` | Exposes the 11 tools | M |
| `trigger` (Jira updated, Jira issue link) | Staleness hints | M |
| `trigger` (Confluence page updated) | Staleness hints | M, with poll fallback (S4) |
| `scheduledTrigger` (hourly) | Sweep | M |
| `consumer` × 2 (`sync-q`, `work-q`) | Jobs | M |
| `llm` | Extraction | S |
| `jira:entityProperty` (JQL) | `impasseState` | C |
| `app.storage.entities`, `app.rovo` | — | M |

**Entities (13 of the 20 allowed):**
`ledger`, `commitment`, `scope`, `journal`, `proposal`, `approval_req` (inbox index by approver), `receipt`, `job`, `outbox`, `budget`, `ratelimit`, `audit`, `settings`.
- Every typed attribute that conditions use is listed in `store/entities.js`.
- `data` attributes are `any`, with a `schemaVersion`.

**Tools (actions = Rovo tools = MCP tools):**
| Tool | Verb |
|---|---|
| `impasse-list-scopes` | GET |
| `impasse-scope-status` | GET |
| `impasse-check-commitment` | GET |
| `impasse-explain` | GET |
| `impasse-resolutions` | GET |
| `impasse-simulate` | GET |
| `impasse-verify-receipt` | GET |
| `impasse-inbox` | GET |
| `impasse-propose` | CREATE |
| `impasse-accept` | UPDATE |
| `impasse-approve` (decision: approve/decline) | UPDATE |

- **Inputs** are scalars. Complex inputs are a JSON string of at most 8 KB, validated against a strict schema.
- **Output** is `{ok, code, summary, data, proof?, links[]}`.
- **Error codes:** `UNAUTHENTICATED`, `AUTHZ_UNAVAILABLE`, `SOURCE_AUTH_UNAVAILABLE`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `CONFLICTED`, `CONFLICTED_RESTRICTED`, `BUSY_RETRY`, `STATE_CHANGING`, `RATE_LIMITED`, `CAPACITY`, `LLM_DISABLED`, `OUT_OF_RANGE`.

**Scopes** (each justified in `SECURITY.md`; finalized with `get-api-required-scopes`):
- `read:jira-work`, `write:jira-work`, `read:jira-user`
- `read:page:confluence`, `write:page:confluence` (sample only), `read:space:confluence`, `delete:page:confluence` (sample cleanup)
- `read:confluence-content.summary`
- `storage:app`
- `read:graph:*` (only those S3 needs)

**No external egress and no custom CSP**, so the app stays Runs-on-Atlassian eligible. `forge eligibility` is checked at every deploy.

---

## 12. Design

### 12.1 Decision
The main page is **Custom UI with React and TypeScript**, styled with **ADS**: `@atlaskit` components plus `@atlaskit/tokens` through `view.theme.enable()`.

**Why:**
- A pixel-precise interactive canvas.
- Keyboard-first lever editing.
- Layout control.
- Motion.
- ADS keeps it native.

**Conditions (spike S5, tonight), all three must hold:**
1. The `@atlaskit` set used renders under the **default CSP** with zero console violations: button, lozenge, dynamic-table, tabs, popup, modal-dialog, range, section-message, primitives.
2. `forge eligibility` still reports Runs-on-Atlassian eligible. No `unsafe-inline` is allowed, because the docs warn it can cost eligibility.
3. The gzipped bundle is at most 1.5 MB.

**Fallback (decided in advance):** a UI Kit shell (native ADS components) with the **Proof Canvas in a UI Kit `Frame`**. The Frame uses the same canvas TSX bundle, static CSS and tokens, and the events bridge for selection and lever changes.

**Small surfaces** (issue panel, admin, macro) use UI Kit on both paths: they are native and low-risk.

**The canvas is Must on both paths.**

### 12.2 Proof Canvas (signature)
**Layout:**
- A horizontal day axis with weekday ticks and a "today" line.
- Lanes per team (from TWG, otherwise the Jira project).
- Task bars at the earliest witness, and diamond milestones.
- **The promise:** a dashed line labeled "Promised Mon Feb 1".
- **The earliest provable date:** a solid line labeled "Earliest Sat Feb 6".
- **The gap** between them is shaded, using the danger token, with the label "5 days".

**Proof display:**
- The edges of the proof cycle are drawn as numbered connectors ①–⑤ that match the lines of the Proof Ledger.
- Hovering or focusing either side highlights the other.

**Levers:**
- Negotiable bars have handles that can be dragged, bounded by their flexibility.
- Each change re-solves live, and the verdict updates with a crossfade of at most 200 ms (`prefers-reduced-motion` turns it into an instant change).
- Keyboard: Tab focuses a lever; ←/→ change it by ±1 day; Shift+arrow changes it by ±7.
- Going past the declared flexibility needs an explicit toggle and is shown in red.

**Scenarios:** "Pin scenario", and a compare view for up to 3.

**Accessibility:**
- The SVG has `role="img"` and a summary label.
- Every lever is mirrored as an accessible slider (`@atlaskit/range`).
- Color never carries meaning alone.

### 12.3 Craft rules
- **Tokens only:** color, spacing and typography all come from tokens. No hard-coded hex. Dark mode is verified.
- **Typography:** Heading L for the verdict, Heading M for sections. Dates always show the weekday.
- **Copy:** one primary action per view, no emoji, no exclamation marks.
- **States:** every view has loading (skeleton after 400 ms, the previous verdict stays visible), empty, partial, restricted (the H6 banner), stale, conflict-on-accept, error (a plain sentence plus Details) and LLM-off.
- **Review gates before the release candidate:**
  - `ads_analyze_a11y` on the main views;
  - the `ui-design-review:review` skill;
  - keyboard-only walkthrough;
  - 200% zoom.

---

## 13. Repository, secrets, deployment boundaries

1. **Repository.**
   - `D:\Codegeist\impasse`: check that it doesn't exist, run `pwd`, then `forge create -t jira-global-page-ui-kit impasse`, then restructure.
   - `git init -b main`.
   - **Private remote:** `gh` isn't installed. The user either creates an empty **private** GitHub repository and gives me the URL, or approves `winget install GitHub.cli` plus `gh auth login`, done by the user.
   - Push only to that private remote.
   - Whether to make it public at submission is the user's decision, and only after a secret scan.
2. **`.gitignore`:**
   - `node_modules/`, `static/*/dist/`, `coverage/`
   - `.env*`, `*.pem`, `*.key`
   - `docs/evidence/raw/`
3. **Secret protection:**
   - No secrets in the repository.
   - Signing keys live in `kvs.setSecret` per installation.
   - Environment variables are set with `forge variables set --encrypt -e <env>`.
   - `scripts/check-secrets.mjs` runs in `npm run verify` and in a pre-commit hook. It looks for patterns such as `ATATT`, `BEGIN .*PRIVATE KEY`, `Bearer `, `api_token` and email addresses in evidence files.
   - Logs carry only IDs and codes: no tokens, bodies, quotes or emails.
   - Evidence is scrubbed before it is committed.
4. **Validation workspace is read-only:**
   - At step 0, a SHA-256 manifest of `D:\Codegeist\validation` and `D:\Codegeist\codegeist-validation` is recorded in `docs/evidence/validation-baseline.sha256`.
   - It is re-checked at the release gate.
   - The validation app is never deployed, uninstalled or modified.
5. **Deployment boundaries:**
   - Every Forge command runs from `D:\Codegeist\impasse` after `pwd`, with `--non-interactive` and an explicit `-e`.
   - **development:** the dev site only. The live-test harness is enabled with `IMPASSE_DEV_HARNESS=1` and is also admin-only.
   - **production:** deployed Dec 18. Harness off, LLM allowlist empty, distribution link enabled.
   - All changes that force a major version (scopes, `llm`, entities, indexes) land **before** the production deploy.
   - CE indexes take at least 5 minutes to build and block installs, so installs wait for them.

**User prerequisites** (needed before the spikes or live tests that depend on them):
- (a) A second test account on the dev site (for S7 and L3).
- (b) External MCP enabled for the app on the dev site; this is an admin setting.
- (c) The private remote (rule 1).
- (d) A second clean site for the fresh-install test (L9).
- (e) Approval of the S6 spend, about $0.01.

---

## 14. Verification

### 14.1 Automated tests (`npm run verify`)
`verify` runs:
- `node --test`;
- `tsc --noEmit --checkJs` (backend) and `tsc --noEmit` (frontend);
- `forge lint`;
- the secret check;
- the import-boundary test (§6.5).

The suites are the §4.7 math tests plus:
| Suite | What it checks |
|---|---|
| `ledger.test` | An in-memory CE fake with **exact condition semantics** (equalTo, notExists, 25-op limit, unique keys). 200 random interleavings of concurrent accepts, syncs, approvals and expiries: L1–L5 hold, versions are contiguous, no lost updates, write skew is impossible (the two-agent race) |
| `negotiation.test` | Every transition; stale approval after a material rebase; approval kept after a non-material rebase; concurrent approve and decline; expiry racing accept |
| `authz.test` | Forged `accountId` input is ignored; the oracle fails closed on every error class; `CONFLICTED_RESTRICTED` contains no numbers, IDs or counts (scanned with a regex); restricted receipts return NOT_FOUND; rate limits work; cache keys include `visibleSetHash` |
| `receipt.test` | Canonical form is stable; tampering → INVALID; source change → STALE; the dimensions are independent; approvals are not carried across a binding change; the open verifier script agrees |
| `jobs.test` | Duplicate jobs → one execution; lease expiry → reclaim; DEAD after 5 attempts; out-of-order events → no-op |
| `budget.test` | 100 concurrent reservations against a small cap never exceed it; failures are charged at the worst case |
| `extract.test` | A corpus of 60 sentences: precision cases, ambiguous dates rejected, every quote span exact |

### 14.2 Spikes (tonight unless noted)
Each spike has a predecided fail-closed fallback, and results go to `docs/VERIFICATION.md`.

| ID | Question | Fallback |
|---|---|---|
| **S1** | CE conditional transaction semantics and 200 KiB `any` (§5.7) | F1 → F2 → disable concurrent accept and remove the claim |
| **S2** | Does `api.asUser()` work in actions from Rovo chat **and** external MCP, with `context.accountId` present? | `AUTHZ_UNAVAILABLE`; the MCP claim is reduced |
| S3 | Do TWG curated queries return data? (Dec 16) | Drop TWG; REST fallback; no TWG bonus claim |
| S4 | Macro configuration ADF path; does the Confluence trigger fire? (Dec 16) | Poll-on-open plus the hourly sweep |
| **S5** | Custom UI + `@atlaskit` under the default CSP; eligibility; bundle size | UI Kit shell + Frame canvas |
| S6 | One LLM call: tool schema, name of the output-cap parameter, usage fields (about $0.004) | LLM cut |
| **S7** | With the second user: does the asUser JQL `id in` and v2 page read hide a restricted issue and page? | Fail closed: restricted-content scopes are unsupported, and docs say so |
| S8 | Native offline impersonation API (information only) | Not used in v1 |
| **S9** | Ed25519 via `node:crypto` in the runtime; `kvs.setSecret` | HMAC, with limits stated |

### 14.3 Live tests (dev site; evidence in `docs/evidence/`, scrubbed)
| ID | Test | Pass condition |
|---|---|---|
| L1 | Concurrency: harness runs 20 parallel accepts (`Promise.all` in one invocation, plus 20 queued events across invocations) on pairwise-conflicting proposals | Exactly one winner per conflict set; journal contiguous; L1–L5 hold |
| L2 | Overlapping scopes: S1 and S2 share PLAT-101; a proposal in S1 that breaks S2 | Rejected, naming S2's commitment |
| L3 | Permission isolation: user B can't see a LEGAL project issue or a restricted page | B's views exclude it and carry the banner; B's conflicting accept returns `CONFLICTED_RESTRICTED` with no data; the 6th attempt returns `RATE_LIMITED`; B's receipt lookup returns NOT_FOUND |
| L4 | Stale approval: approve, then a material change on the ledger | Approval INVALIDATED; a non-material change keeps it |
| L5 | Source-change race: harness pauses accept after the fingerprint check while a Jira due date is edited | Commit fails or re-syncs; otherwise the receipt is STALE within one sweep |
| L6 | Duplicate jobs: the same job enqueued 5 times | One execution |
| L7 | Interrupted write: harness injects a failure between commit and write-back, plus a simulated timeout | Outbox PENDING or AMBIGUOUS, resolved by read-back; no duplicate comment |
| L8 | **External MCP end to end:** Claude Code (OAuth) lists tools, runs `check`, `propose`, `accept`, `verify`, and a race between two clients | All pass; the race rejects the second |
| L9 | Fresh install on the second clean site through the production distribution link (Jira and Confluence) | Sample verdict in ≤ 3 clicks; no console errors |
| L10 | Budget: 10 parallel reservations against a $0.01 cap | Never exceeded |
| L11 | Confluence trigger fires, or the fallback is confirmed | As documented |
| L12 | Performance | Recorded against the targets |

### 14.4 Acceptance criteria
`VERIFICATION.md` has the columns **Target | Measured | Evidence | Date**. Only the Measured column may be quoted in the video or on Devpost.

| ID | Criterion |
|---|---|
| AC1 | `npm run verify` green; ≥ 200 tests; 0 property, brute-force or adversarial disagreements |
| AC2 | Canonical Atlas numbers exact (§4.7) |
| AC3 | L1–L8 and L10 pass. L11 is either pass or "fallback confirmed" |
| AC4 | Targets met **or** reported honestly: client re-solve ≤ 16 ms p95; analyze ≤ 3 s p95 for 200 issues; accept ≤ 2 s p95 |
| AC5 | L9 fresh-install pass, on video |
| AC6 | Design gates in §12.3 pass |
| AC7 | Total LLM spend ≤ $5, with a reconciliation table |
| AC8 | Validation baseline hashes unchanged; secret scan clean |

### 14.5 Independent audit (Dec 18)
Done by fresh reviewers without the build context:
- `forge-security-review` and `forge-app-review` skills;
- `/code-review` on the whole tree;
- `backend-design:incident-thinker` on the ledger, jobs and outbox;
- `backend-design:security-reviewer` on the authorization and disclosure code.

Findings are either fixed or documented before the release candidate tag.

---

## 15. Demo (< 5 min; every beat is Must and maps to an AC)

| Time | Beat |
|---|---|
| 0:00 | Hook: "Four teams. Four reasonable promises. One impossible launch." Jira issues and the Legal policy page |
| 0:25 | **Discover:** readings found in Jira fields, the Legal macro and a sentence in the policy text (deterministic extractor). Legal confirms |
| 0:55 | **Prove:** Proof Canvas showing the 5-day gap and connectors ①–⑤ tied to the ledger lines. Source popup: quote, version, confirmer |
| 1:35 | **Resolve and simulate:** drag Legal 10→7 and the overlap to 2. The canvas closes the gap. "Fewest negotiated days — proven" |
| 2:10 | **Negotiate:** propose. Legal approves in the issue panel, Marketing in Rovo chat. Receipt issued; the macro chip shows Valid |
| 2:55 | **Agents:** Claude Code over MCP asks "Can Sales promise Acme Feb 3?" → IMPOSSIBLE with a proof and the earliest date. Two-agent race on the 3-day-slack Docs branch (fixture): both hold alone, the second is rejected with a proof naming the first |
| 3:50 | **Revalidate:** edit the Engineering start date in Jira → receipt STALE → BROKEN, with the new proof and the changed field |
| 4:25 | Close: "Prove it before you promise it." Architecture: Forge, Rovo, MCP, Runs on Atlassian. TWG and LLM are mentioned **only if** S3 and S6 passed and the feature is shown |

The race comes **before** Revalidate. Once the component is broken, any agent proposal that adds to it without resolving it would be rejected because the result is infeasible. That would be correct behavior, but it would confuse the story.

**Submission bundle:**
- the distribution link;
- `JUDGE_GUIDE.md` (install on both products, Explore sample, the external MCP admin toggle, `claude mcp add --transport http impasse https://mcp.atlassian.com/forge/<appId>`);
- bonus write-ups that claim only measured behavior;
- the open-source `agent-skills/` SKILL.md and `tools/verify-receipt.mjs`.

---

## 16. Execution plan

| # | When | Work | Exit |
|---|---|---|---|
| 0 | Dec 15 evening | Copy the blueprint; create the app; git, `.gitignore`, secret check, baseline hashes; skeleton deploy to development | Empty app deploys; eligibility green |
| 1 | Dec 15 evening | Spikes **S1, S2, S5, S7, S9** (S2 and S7 need prerequisites (a) and (b)) | Every fallback decided and recorded |
| 2 | Dec 16 morning | `domain/*` plus all math suites, the extractor and its corpus | §4.7 suites green |
| 3 | Dec 16 | `store/*` (ledger, jobs, budget, rate limit), the CE fake, ledger/jobs/budget tests; spikes S3, S4, S6 | `ledger.test` green |
| 4 | Dec 16 | Adapters, authz oracle and disclosure, discovery and sync, fingerprint, analyze, sample | Atlas verdict from live Jira + Confluence (macro + text) |
| 5 | Dec 16 evening | Propose, approve, accept, revalidate, receipts (signing), outbox, triggers, consumers, sweep | Stale → revalidate loop works live |
| 6 | Dec 17 morning | Main page and Proof Canvas, issue panel, admin page, macro UI | Full human journey; design states complete |
| 7 | Dec 17 | 11 actions, `rovo:mcp`, agent and skills, open SKILL.md; MCP from Claude Code | L8 pass |
| 8 | Dec 17 | Should items: LLM extraction, TWG enrichment, write-back. Each is verified or cut and documented by 18:00 | — |
| 9 | Dec 17 evening | Live tests L1–L7, L10–L12 with the harness; security hardening | AC3, AC4 |
| 10 | Dec 18 | Independent audit → fixes → production deploy → distribution link → L9 on the clean site → RC tag | All ACs except the video |
| 11 | Dec 19–21 | Video, Devpost text, judge guide verified literally. No features | Submitted before Dec 22 12:00 PT |

**Cut order** (first to go first): `jira:entityProperty` → write-back → TWG → LLM → business-day handling of the "Confirm as calendar days" flow (keep a plain flag) → the scenario compare view.

**Never cut:**
- the canvas and the proof ledger;
- the verifier;
- ledger compare-and-swap and the component check;
- authz oracle and disclosure;
- receipts;
- staleness;
- Confluence macro and text extraction;
- MCP tools and the agent;
- the samples;
- L1, L3, L8, L9.

**Costs:**
- LLM: at most $5 by construction; about $0.05 expected outside the dev cap.
- Forge platform usage is checked on the Developer Console usage page at the release candidate. No cost figure is claimed before then.

---

## 17. Release gate
- [ ] AC1–AC8 met, with evidence in `docs/VERIFICATION.md` (commands, outputs, screenshots). No fabricated passes; a target that was missed is reported as missed.
- [ ] `forge eligibility` reports Runs on Atlassian. Scopes are justified; there is no egress and no custom CSP.
- [ ] The validation baseline hashes are unchanged; the repository and logs are free of secrets; the remote is private.
- [ ] The judge guide was followed literally on the clean site.
- [ ] Every claim in the video and on Devpost maps to a measured row or a demonstrated behavior. Unverified capabilities (TWG, LLM, Confluence trigger) are claimed only if their spike and live test passed.

---

## 18. Final amendment (review of v2; mandatory, overrides earlier text where they conflict)

### A1. Negotiation: resolving existing conflicts
**Revised invariant L3.** A proposal is accepted **iff** both hold:
1. Every z-free component touched by its changes is feasible in the post-change graph G′, whatever its state before.
2. Authorization holds:
   - every required approval is present and bound to the current hash;
   - the caller is the proposer or a required approver;
   - the visibility and permission checks from A4 pass.

**Consequences:**
- Resolution proposals for an IMPOSSIBLE or BROKEN component are first-class.
- A proposal that leaves any affected component infeasible is CONFLICTED, with a proof under the A4 disclosure rules.
- Unrelated components are unaffected.

**Tests:**
- `journey.test`: in process, with real services and the CE fake. Atlas fixture: discover → IMPOSSIBLE → resolution proposal → Legal and Marketing approvals → accept → HOLDS → receipt valid → source edit → STALE/BROKEN → second resolution accepted.
- **L13:** the same journey live on the dev site, with real Jira and Confluence sources.

### A2. Receipts: overall validity
- **`valid` = integrity VALID ∧ math PROVEN ∧ authorization APPROVED ∧ freshness CURRENT ∧ lifecycle ACTIVE.**
- Freshness UNKNOWN or NEEDS_REAPPROVAL means not valid.
- `writeBack` has its own badge and is excluded from `valid`.
- The API returns every dimension plus `valid`. Rovo and MCP summaries must quote the failing dimension.
- **Test:** every combination of the 5 dimensions (32 cases) gives `valid` only for the all-pass case. The UI string table never renders "Valid" otherwise.

### A3. Budget: bounded tokens and race-safe reservations
**Token bound:**
- If S6 confirms a token-counting API in `@forge/llm` [S6], use its count + 10% + 200 tokens.
- Otherwise use a conservative upper bound: `inTok ≤ UTF-8 bytes of the complete serialized request` (system prompt + messages + tool JSON schema + tool-choice wrapper) `+ 1,000` tokens of provider overhead. This assumes tokens ≥ 1 byte. S6 checks that measured `usage.input ≤ bound` before the bound is trusted. If it doesn't hold, LLM is cut.
- Source text is capped at 8,000 bytes. Output is capped at 700 tokens.
- Worst case is about **$0.0078 per call** (≈ 12k input tokens × $0.50/M + 700 × $2.50/M).

**Reservations:**
- Each is a `budget_res/<ulid>` record created with `notExists` **in the same transaction** as the budget-counter compare-and-swap (`spent + reserved + worst ≤ cap`).
- States: `RESERVED → SETTLED | SWEPT`.
- Settlement (from the response) and sweep (after 15 minutes) both condition on `res.state == RESERVED`. Exactly one wins; the loser is a no-op.
- A late response after a sweep never reduces the charge. Actual usage is recorded for reporting only.
- Failures, timeouts and missing usage are charged at the worst case.

**Aggregate:**
- **$5.00 total, spikes included.** No increase without your explicit approval.
- Allocation:
  | Bucket | Amount |
  |---|---|
  | Dev-site cap (S6 + development + demo) | $2.50 |
  | Production allowlist | empty |
  | Unallocated reserve | $2.50 |
- Changing the allocation requires your approval, and Σ caps can never exceed $5.00.
- `VERIFICATION.md` keeps a running ledger, reconciled against usage fields and the Developer Console.

**Tests:**
- settle vs sweep race (both orders);
- duplicate settle;
- crash before settle;
- 100 concurrent reservations;
- the bound computed for the real prompt and schema.

### A4. Authorization: disclosure on every surface
**Rule D0.** Any value shown or returned to a caller, including derived ones (dates, slack, deficits, verdicts, counts, levers, earliest dates, proof lines, "what sets the date"), is computed **only** from the caller-visible subgraph. Full-ledger computations produce exactly one output: the authoritative accept outcome (`ACCEPTED` / `CONFLICTED` with a visible proof / `CONFLICTED_RESTRICTED`).

| Surface | Rule |
|---|---|
| Scope listings and names | A scope is visible iff the caller can browse every Jira project in its definition (as the user, `mypermissions` per project) and view every linked page. Otherwise it doesn't exist for that caller. Verdict badges are computed on the caller's view |
| Proposal previews / simulate / resolutions | Caller-visible graph only. Response field `basis:"caller_visible"` and `authoritative:false`, with the text "Acceptance is checked against the full ledger and may be refused" |
| Approval consequences | Shown only over the approver-visible graph. The binding hash covers the full consequences. The fixed notice "Your approval covers the whole agreement, including commitments you may not be able to view" is shown to everyone, so it reveals nothing about existence |
| Receipt verification | A stored receipt is readable only if the caller can view **all** of its sources, otherwise `NOT_FOUND`. Receipt IDs are never treated as capabilities. By-JSON verification checks only integrity and math of caller-supplied JSON and returns no stored data |
| Notifications / comments | Posted only on the owner's own issue. Text is a fixed template with a link; no values, scope names or other parties |
| MCP / Rovo | Every response carries `basis` (`caller_visible` or `authoritative`) and `coverage:"caller_visible_only"` where applicable. The agent prompt must relay `basis`. Inputs never grant authority |
| Caches / realtime | Keyed by `visibleSetHash`; realtime stays opaque (unchanged) |

**No silent elevation:** the asApp rules of §6.5 stay, and the import-boundary test enforces them.

**Stop conditions:**
- **S2 fails** (identity or authorization in actions via external MCP or Rovo): I stop and report to you before building actions, MCP or the agent.
- **S7 fails** (restricted content not hidden): I stop and report.

**Tests:**
- A leak-scan test runs every tool and resolver as a restricted user against a fixture with hidden commitments and asserts that no hidden ID, value or derived number appears. It uses differential runs: the output must be identical with and without the hidden data, except for authoritative accept outcomes.
- **L3** is extended to every surface above, including MCP.

### A5. Recovery: fencing and side effects
**Fencing:**
- Each claim compare-and-swaps the job to `RUNNING` with `fence = fence + 1` and a new `leaseToken`.
- **Every** result commit, including ledger sync transactions run by jobs, contains a `check job {fence == myFence ∧ state == RUNNING}` operation in the same transaction.
- An expired or reclaimed worker's commit fails atomically and its result is discarded.
- The sync batch cap becomes 17 commitments, to make room for the fence-check operation.

**External side effects:**
- No exactly-once claim anywhere. App notification comments are at-least-once with marker-based duplicate detection (`impasse.outbox=<id>` property). Duplicates the app authored are reconciled by deleting the newer one.
- The background never writes user-attributed data (unchanged).

**Write-back, immediately before each field mutation:**
1. As the user, re-check visibility and `EDIT_ISSUES` on that issue (`mypermissions?issueId=`).
2. Read the current value. If it differs from the pre-value recorded at accept → CONFLICT, and nothing is written.
3. Write as the user.
4. Read back.

The remaining check-to-write window (Jira fields have no compare-and-swap) is documented. Ambiguous outcomes are resolved only by read-back, never by blind retry.

**Tests:**
- a late write from an expired lease is rejected;
- a double claim gives one commit;
- a write-back pre-check conflict;
- a lost permission blocks the write;
- duplicate-comment reconciliation.
- **L15/L16** run live through the harness.

### A6. Mathematical and consistency corrections
1. **Intrinsic vs domain infeasibility.**
   - First, detect negative cycles on the **intrinsic** graph: commitments plus implicit edges, with a virtual 0-source so disconnected parts are covered. No domain edges.
   - A cycle there → IMPOSSIBLE or CONDITIONAL. Proofs only ever come from this graph.
   - Intrinsically feasible but infeasible with domain bounds → `OUT_OF_RANGE` ("requires dates outside 2000–2100"), never IMPOSSIBLE.
   - The witness and earliest/latest values come from the domain-bounded graph.
2. **Optimality labels.**
   - All costs 1 → "fewest negotiated days — proven".
   - Otherwise → "lowest weighted negotiation cost — proven", with the weights shown.
   - Without the lower-bound certificate → "verified to hold".
3. **Independent uncertainty.** The verdict object keeps separate fields:
   - `feasibility` (HOLDS / IMPOSSIBLE / OUT_OF_RANGE);
   - `dependsOnUnconfirmed[]`;
   - `missingSources[]`;
   - `basis`.

   The headline composes them without losing any ("Holds · conditional on 2 readings · 1 source unreadable"). IMPOSSIBLE from confirmed-only proofs is still unaffected by missing sources.
4. **Serialized size.**
   - Before every write, enforce `Buffer.byteLength(JSON.stringify(record))`: head ≤ 200 KiB, others ≤ 230 KiB, transaction total ≤ 3.5 MB.
   - Capacity limits are derived from measured bytes, not edge counts.
   - S1 measures how CE counts size.
5. **Source lifecycle.** Triggers `avi:jira:deleted:issue` and `avi:jira:deleted:issuelink` (finalized with the scope check), sync 404/410, and page trash/delete → commitment `SOURCE_DELETED`:
   - excluded from analysis;
   - receipts STALE, with the reason;
   - a macro removed from a page behaves the same way.

   **Owner change:** bumps `rev`. The binding includes `ownerId`, so pending approvals for that commitment become INVALIDATED and required approvers are recomputed.

   **Quote context:** the reading fingerprint = hash(normalized quote) + hash(normalized ±200 characters of context). If the context changes, the reading returns to UNCONFIRMED and dependent receipts become STALE.
6. **Signing keys.**
   - **Initialization:** generate a random kid → `setSecret('signing:<kid>')` → a transaction that compare-and-swaps `keyring.version` and creates the kid record (`notExists`). The loser deletes its orphan secret (best effort) and uses the winner's kid.
   - **Rotation:** the same compare-and-swap. Receipts are signed with the active kid read in the same snapshot. Retired kids still verify.
   - **Tests:** concurrent init; rotation during signing.

### A7. Verification and stop rules
- Every correction above has named regression tests (listed in A1–A6). They are added to AC1.
- **The in-memory CE fake is not evidence of Forge guarantees.** The atomicity, condition and size claims rest only on **S1 plus L1 live**, with raw outputs in `docs/evidence/`.
- **Stop rules.** If any of these happens during implementation, I stop dependent work and report to you instead of shipping a substitute:
  1. S1 or L1 cannot establish authoritative atomic accept;
  2. S2 fails;
  3. S7 fails.
- New live tests:
  | ID | Test |
  |---|---|
  | L13 | Atlas journey |
  | L14 | Concurrent key initialization |
  | L15 | Expired-lease late commit |
  | L16 | Write-back pre-check conflict and permission loss |
  | L17 | MCP `basis` fields and leak scan as the restricted user |

  These are added to AC3.
- No test, integration or performance result is claimed unless it was actually run. `VERIFICATION.md` stays the single source of truth.
