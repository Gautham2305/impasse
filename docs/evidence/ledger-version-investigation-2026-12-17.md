# Ledger version 11 → 26: investigation (2026-12-17, development)

No implementation was changed and no load test or full-ledger scan was run. Sources: existing code, the function logs of the last three hours (`forge logs`, one read), one MCP verify call, and a zero-storage reproduction in the in-memory store.

## Finding

Every hourly sweep bumps the ledger version by one for each ACTIVE receipt, even when nothing changed.

Mechanism (`src/services/sync.js`, `src/services/fingerprint.js`, `src/services/worker.js`):
1. The sweep enqueues one `reval` job per ACTIVE receipt (`reval:<receipt>:<hour bucket>`).
2. The job calls `refreshSources` with a fenced claim. It reads the sources and builds one update per commitment read, changed or not.
3. When the last batch is applied, `finishing` is true, so `applyUpdates` does not abort on "0 changed": it commits head version N+1 with a journal entry `SOURCE_SYNC` ("0 commitments updated from sources") and marks the job SUCCEEDED in the same transaction.
   The job finish and the lease check are atomic with the ledger CAS, which is why the write exists. Unclaimed refreshes (every read path: check, scope view, accept pre-check, Rovo, MCP, admin page) abort without a write.

The behaviour is in the original design (commit 8f09b13), not introduced by the migration or the fail-closed work.

## Evidence

| Evidence | Result |
|---|---|
| Last real writes | L8 accept of the race winner: receipt `rcpt:01MA02QHWV…` carries `ledgerVersion` 11, issued 2026-12-16T18:44:42Z. The CONFLICTED accept wrote nothing |
| Sweeps since then | Hourly at :45 (logs show 07:45, 08:45, 09:45 on 12-17, each with one `reval:rcpt` job, outcome CURRENT; about 20 harness-namespace reval jobs per sweep are SKIPPED and write nothing to this ledger). Sweeps at 18:45 … 08:45 = 15, and 11 + 15 = 26, the value the admin page showed. The 09:45 sweep makes it 27 |
| Local reproduction (in-memory store, same code path) | Sweep → reval of an unchanged receipt: head version 3 → 4, graph hash identical, journal `jrn:…4` type SOURCE_SYNC, "0 commitments updated", 0 revision changes |
| Read-only path | Three unclaimed `refreshSources` calls on the same ledger: version 3 → 3 (no writes) |
| Receipt integrity at the higher version | `verify-receipt` on the L8 receipt after the bumps: integrity VALID, math PROVEN, freshness CURRENT, lifecycle ACTIVE. Receipts bind the graph hash and per-commitment revisions, not the head version |
| Pre-L8 history | Not itemised: journal entries 1–11 were not read (no existing tool lists them; a read needs a new dev spike). Version 9 was stable between the before and after migration inventories |

## Assessment

Each increment since version 11 is a no-op write, not a state change: 0 revisions changed, same graph hash.

Integrity: no effect on receipts, signatures or agreements. The journal stops meaning "something changed", which weakens it as an audit trail.

Cost and risk: one head rewrite (about 2 KiB here, up to the 200 KiB cap on a full ledger), one journal record and job records per active receipt per hour, about 24 a day each and up to 1,200 a day at the sweep's limit of 50 receipts. The journal has no retention. Each bump can also collide with a human accept's compare-and-swap, which then retries.

## Recommended fix (not applied)

When a claimed job finishes with zero changed commitments, finish it with a job-only fenced transaction (lease check plus SUCCEEDED), with no head write and no journal entry. Keep the combined atomic commit when anything changed. Add a regression test: an unchanged reval and an unchanged refresh leave the head version and journal untouched, and a changed one still bumps once. Then one live check that two sweeps leave the version unchanged.
