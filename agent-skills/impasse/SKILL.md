---
name: impasse
description: Check, before promising, whether a date or dependency can hold together with every other commitment recorded in Jira and Confluence, explain impossible plans with a proof, and negotiate a recorded agreement through the Impasse MCP server. Use before an agent commits to a date, deadline or dependency on behalf of a team.
license: MIT
compatibility: Needs the Impasse Forge app installed on the Atlassian site, external MCP enabled for it by a site admin, and an MCP client that supports OAuth 2.1 over streamable HTTP.
---

# Impasse for agents (external MCP)

Impasse decides feasibility with a deterministic solver over commitments discovered from Jira and Confluence. Tools act with the permissions of the user who authorized your MCP connection; nothing you put in inputs grants authority.

## Connect

Server URL: `https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b` (HTTP transport, OAuth). For Claude Code:

    claude mcp add --transport http impasse https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b

## Before you commit to anything

Call `impasse-check-commitment` (`kind`, `issueKey`, `date` or `days`, `fromIssueKey` for PRECEDENCE). Do not make the promise if the verdict is IMPOSSIBLE; report the earliest provable date and the proof lines instead. Nothing is recorded by a check.

## Reading results

Every result has `ok`, `code`, `summary`, `data` and `basis`.

- `basis: "caller_visible"`, `authoritative: false`: computed only from commitments your user can view. Acceptance may still be refused.
- `basis: "authoritative"`: the ledger's decision (accept outcomes only).
- HOLDS means mathematically possible under current commitments, not a delivery forecast.

## Recording an agent commitment

1. `impasse-propose` with `changes: [{"op":"add","commitment":{...}}]`, a unique `idempotencyKey`, and optionally `declaredAgent` (an unverified label).
2. `impasse-accept` with the proposal id. Another agent may have committed first: `CONFLICTED` returns a proof; `CONFLICTED_RESTRICTED` means a conflict with commitments your user cannot view. Do not retry a conflicted proposal unchanged. `BUSY_RETRY` is safe to retry; repeating an accept of an accepted proposal returns the same receipt.
3. Changing existing negotiable commitments needs their owners' approval (`impasse-inbox`, `impasse-approve` with the reviewed `bindingHash`). Never approve without your user's explicit instruction for that exact revision.

## Receipts

`impasse-verify-receipt` reports integrity, math, authorization, freshness and lifecycle; valid only when all five pass. Anyone can check integrity and math offline with `tools/verify-receipt.mjs` from the Impasse repository.
