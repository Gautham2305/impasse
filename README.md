# Impasse

**Prove it before you promise it.**

Impasse is an Atlassian Forge app for Jira and Confluence. It reads the commitments your teams have already written down: due dates, start dates, estimates, "blocks" links, and dated rules on Confluence pages such as "Legal needs at least 10 days after Engineering finishes". It then proves whether they can all hold at once.

When they can't, Impasse shows why with a short, checkable proof. It works out the exact shortfall and the smallest changes that would make the plan hold. Then it runs the negotiation: owners approve, and Impasse records a signed receipt. The receipt stays valid only while its sources stay the same.

People use it in Jira. Agents use the same 11 tools through Rovo and through the Atlassian MCP server.

## Lifecycle

| Step | What happens |
|---|---|
| Discover | A JQL query (and optional Confluence pages) becomes a set of commitments, each tied to its source. Readings of free text need their owner's confirmation |
| Prove | A temporal-constraint solver decides HOLDS / IMPOSSIBLE. An impossible plan comes with a proof (a negative cycle) that an independent verifier re-checks |
| Resolve | Move the promise to the earliest provable date, or relax negotiable commitments by the fewest days, with a lower-bound certificate when the answer is proven optimal |
| Negotiate | Proposals need approval from the owner of every commitment they change. An approver must be able to view what they approve |
| Verify | Accepted agreements get an Ed25519-signed receipt checked on five dimensions: integrity, math, authorization, freshness, lifecycle |
| Revalidate | A changed source makes the receipt stale. Revalidation either confirms it or marks it broken, with the new proof |

"Feasible" (the solver's HOLDS) means mathematically possible under the recorded commitments. It is not a delivery forecast.

## Repository

| Path | Contents |
|---|---|
| `src/domain` | Pure math: model, compiler, solver, independent proof verifier, resolutions, extractor for policy text |
| `src/store` | Custom-entity ledger: one compact head, compare-and-swap transactions, journal, fenced jobs |
| `src/authz` | Visibility oracle (every answer computed from what the caller can view) |
| `src/services` | Discovery, sync, status, negotiation, receipts, revalidation, write-back, agent tools |
| `src/handlers` | Resolvers, Rovo/MCP actions, product events, hourly sweep, dev-only harness |
| `static/app` | Custom UI global page with the Proof Canvas |
| `src/frontend` | UI Kit issue panel, admin page and Confluence macro |
| `rovo/`, `agent-skills/impasse` | Rovo agent and skills; open skill for external agents |
| `tools/verify-receipt.mjs` | Offline receipt verifier (no Impasse needed) |
| `test/` | 251 tests, including a generalization suite checked against an independent reference |
| `docs/` | Blueprint, verification record (measured results only), judge guide, presentation |

## Build and test

```
npm ci
npm run verify              # typecheck, all tests, secret scan
cd static/app && npm ci && npm run build
cd static/app && npm run preview:mock   # local UI on sample data, no Atlassian needed
```

The manifest is generated. Edit `tools/gen-manifest.mjs`, not `manifest.yml`:

```
node tools/gen-manifest.mjs --production                # production: no harness, no test-data scopes
node tools/gen-manifest.mjs --confluence-test-data      # development with the live-test harness
```

Deploy with the Forge CLI: `forge deploy -e <environment>`, then `forge install`.

## Verify a receipt yourself

```
node tools/verify-receipt.mjs receipt.json --pubkey <key from the Impasse admin page>
# without --pubkey the result is UNPINNED (exit 3): a key carried by the receipt proves nothing
```

It checks the signature and re-checks the agreed schedule against every listed commitment. It does not check whether sources changed since.

## Status

The measured results, and what has not been verified, are in [docs/VERIFICATION.md](docs/VERIFICATION.md). Judges: start with [docs/JUDGE_GUIDE.md](docs/JUDGE_GUIDE.md).
