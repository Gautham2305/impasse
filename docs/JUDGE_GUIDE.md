# Impasse: judge guide

Time needed: 5 minutes for the sample, 15 for your own data, 5 more for agents.

## 1. Install

You need an Atlassian Cloud site with Jira. Confluence is optional: without it, Impasse still reads Jira fields and links, and Confluence policy pages are skipped.

1. Open the installation link: **`<distribution link — added at submission>`**.
2. Choose your site and **Get app** / **Install**. Install it for Jira, and also for Confluence if you want policy pages and the macro.
3. In Jira, open **Apps → Impasse** from the top bar. The first time, Forge asks you to **Allow access**. Impasse acts as you and sees only what you can see.

Impasse runs entirely on Atlassian's infrastructure (Runs on Atlassian eligible). It sends no data outside Atlassian and uses no paid AI: all reasoning is a deterministic solver.

## 2. The demo (no data needed, nothing written)

On the Impasse home page, choose **Explore the demo**.

| You should see | Meaning |
|---|---|
| **Conflict** · *This promise can't be kept* · Promised Mon, Feb 1, 2027 · Earliest feasible Sat, Feb 6, 2027 · Shortfall 5 days | Four teams' reasonable commitments can't all hold. Every figure comes from the solver |
| *The conflict runs through Engineering → Legal → Marketing → Sales* | The teams involved, in order |
| Timeline with a dashed *Promised* line, a solid *Earliest feasible* line and a hatched 5-day shortfall, with month and year on the axis and a legend | Where the plan breaks. *Timeline as a table* gives the same in text |
| Numbered markers 1–8 on the timeline, matching **Why it can't hold** | The proof: a chain of commitments that adds up to more time than the promise allows. Hover or focus either to highlight the other |
| **Explore changes → Possible solutions**: move the promised date (resolves), Legal alone (*Still 2 days short*), the overlap alone (*Still 1 day short*), both combined (resolves) | Each outcome is solved, not estimated, with what changes, who owns it, and the owner's declared limit |
| **Simulate** the combination | *Your original deadline is mathematically feasible*, 5 days recovered, and the two changes listed. It is labelled *Simulation only*: nothing is recorded or changed |

Proposals are turned off in the demo, and it says so.

## 3. Your own data (about 10 minutes)

Create four Jira issues in any project, **assigned to you**:

| Issue | Set |
|---|---|
| ENG "Engineering complete" | Original estimate **96h** (12 days: Impasse counts 8 hours as one day) |
| LEGAL "Legal approval" | nothing |
| MKT "Marketing launch prep" | Original estimate **56h** (7 days) |
| SALES "Launch" | Due date **2027-02-01** |

Add issue links: ENG *blocks* LEGAL, LEGAL *blocks* MKT, MKT *blocks* SALES.

Optionally, create a Confluence page with these two sentences (use your real ENG key):

> ENG-1 starts no earlier than 8 January 2027.
> Legal approval requires a minimum of 10 calendar days after ENG-1 is complete.

Then, on the Impasse home page, choose **New analysis**:

- **Name:** anything.
- **Sources:** search for and pick your project under *Jira projects* (or your four issues under *Specific work items*). *JQL (advanced)* takes a query such as `key in (ENG-1, LEGAL-1, MKT-1, SALES-1)` instead.
- **Confluence pages:** search by title, or paste the page's link.
- **Work item these pages' rules are about:** your LEGAL key (the second sentence names no issue for Legal).

**Preview** shows what Impasse found: 4 issues, the commitments, how many need confirmation and how many are "not done as of" today. It warns when the query is cut at 200 issues or the site's ledger would pass 75%. Nothing is recorded until you choose **Create analysis**.

Expected results, each verified live on the development site:

1. Before you confirm the two readings: **"Impossible if 2 unconfirmed readings are right"**. Impasse never treats its own reading of free text as fact.
2. Under **Your commitments**, choose **Confirm reading** for both sentences (you own the page), then tick **This date is a promise** on SALES's due date. The result is **Impossible by 5 days**, earliest **Sat Feb 6 2027**, with a proof that spans Jira fields, Jira links and the page sentence.
3. Make the Legal rule negotiable (**Your commitments** → *Negotiable*, can move by 3 days), and the LEGAL→MKT link (by 4). Under **Explore changes**, simulate the combined solution (or adjust each commitment), then **Review proposed changes** → **Send proposal for approval**.
4. **Approvals** (home page) shows the proposal, what it changes and its consequences. Approve it. The agreement is accepted and a **receipt** appears: Valid on integrity, math, authorization, freshness and lifecycle.
5. **Revalidate:** in Jira, change ENG's estimate to 112h (14 days), then reopen the analysis and choose **Agreements** → **View receipt**. The receipt becomes **Stale**, then **Broken**, with a new proof ("Impossible by 2 days"). A second agreement can resolve it, and its receipt is chained to the first.

**Judging after 8 January 2027?** By default Impasse treats today's Jira status as a fact: work Jira shows as not started can start today at the earliest, and work in progress can finish today at the earliest (when it started is not constrained). That is correct, but it moves the dates above. To reproduce the exact numbers, untick *Treat today's Jira status as a fact* before creating the analysis.

## 4. Other surfaces

| Where | What to look for |
|---|---|
| Any issue → **Commitments** panel | The commitments on that issue, pending approvals, Approve/Decline |
| Jira settings → Apps → **Impasse** (admin) | Ledger size and version, signing keys (public key for offline verification), background jobs |
| Confluence editor → `/Impasse` → **Impasse commitment** macro | State a commitment on a page in plain words; it shows whether it is in a scope |
| Receipt → **Check it yourself** | The signed receipt JSON. `node tools/verify-receipt.mjs receipt.json --pubkey <key>` checks it without Impasse. The key must come from the Impasse admin page: without `--pubkey` the result is UNPINNED, never VALID |

## 5. Agents

**Rovo** (if Rovo is on for your site): open Rovo chat and pick the **Impasse** agent. Try *"List my Impasse scopes and whether each one holds"* or *"Explain why my scope is impossible and the smallest fix"*.

**External MCP** (Claude Code, Cursor or any OAuth 2.1 MCP client):

1. External access is off by default for each installation. A site admin turns it on: admin.atlassian.com → **Apps → Sites → your site → Connected apps → Impasse → Tools**. This is an Atlassian setting; Impasse can't turn it on.
2. Add the server:
   ```
   claude mcp add --transport http impasse https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b
   ```
3. Sign in when the client opens the browser. The tools then act as you.
4. Ask: *"Using Impasse, can SALES-1 be done by 2027-02-03?"* The agent calls `impasse-check-commitment` and gets IMPOSSIBLE with the proof and the earliest date, or HOLDS. Nothing is recorded by a check.

There are 11 tools, the same ones Rovo and the UI use. Answers carry `basis: caller_visible` unless they are the ledger's own decision, and they never include commitments you can't view. A conflict with something hidden from you is reported as `CONFLICTED_RESTRICTED`, with no details.

## 6. What Impasse does not claim

- *Feasible* (the API's HOLDS) means possible under the recorded commitments, not that delivery will happen.
- It models time constraints (dates, durations, order, maximum gaps). It does not model people's capacity or workload, story points or calendars beyond calendar days.
- It reads English dated sentences with a deterministic extractor. Anything ambiguous is flagged for a person, never guessed.
- A scope is a snapshot of the issues its query matched when it was created; later changes to those issues are tracked, new matching issues are not added.
- One site's ledger holds about 1,400–1,700 fully populated issues (measured; fewer when issue summaries are long and varied). Each scope reads at most 200 issues. Scope creation beyond the site's capacity is refused up front, as is one person using more than 60% of it. Commitments are never removed, so this capacity is used up over the life of the installation.
- Creating a 200-issue scope takes about 1 s on an empty site and up to about 7 s of computation when the site is nearly full (measured on Forge).
