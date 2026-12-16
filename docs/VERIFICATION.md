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
| S2 | `asUser()` and `context.accountId` in actions from Rovo chat and external MCP | Present | First Rovo chat attempt produced **no action invocation** in 12 h of logs; not yet determined whether the agent chose not to call the tool | `forge logs` | 2026-12-16 |
| S5 | Custom UI + `@atlaskit` under default CSP, eligibility, bundle size | Pass | Not run | — | — |
| S7 | Restricted issue and page hidden from a second user | Hidden | Not run (needs second account) | — | — |

Note on S1 scope: these checks exercise CE transaction semantics directly. **L1** (concurrent accepts through
the ledger code path, across invocations) is still required before the "linearizable ledger" claim is made.

## Platform observations

| Observation | Measured | Date |
|---|---|---|
| `forge lint` | No issues | 2026-12-15 |
| Runs on Atlassian eligibility (development deploys 2.0.0, 2.1.0, 2.2.0) | Reported eligible by `forge deploy` | 2026-12-15 |
| Hourly `scheduledTrigger` sweep runs on both installations (Jira, Confluence) | Sweep log lines present, `swept:0` | 2026-12-16 |
| Installed products | Jira and Confluence (development, one-atlas-shxs) | 2026-12-16 |
| Installed scopes | `read:jira-work`, `read:page:confluence`, `read:confluence-content.summary`, `storage:app` | 2026-12-15 |

## LLM spend ledger (cap $5.00 total, dev cap $2.50)

| Date | Purpose | Calls | Spend | Source |
|---|---|---|---|---|
| — | No LLM calls made | 0 | $0.00 | — |
