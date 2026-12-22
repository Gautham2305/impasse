# MCP demo: recording sequence (about 90 seconds of footage)

Two agents, two accounts, one ledger. All calls are real: the Impasse Forge app's own MCP endpoint, `https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b`. Nothing here is scripted output; wording varies between runs, but dates, verdicts and codes must match.

## Which client to record

| Client | Account | State |
|---|---|---|
| **Claude (Code tab), new session in `D:\Codegeist\impasse`** | A | **Fastest: use this.** Already connected through `.mcp.json` and used for all live tests |
| `tools/mcp-second-client.mjs` in a terminal beside it | B | Used for all two-account tests. Needs one browser approval as B; runs two hours |
| claude.ai → Settings → Connectors → Add custom connector → the URL above | A | Same endpoint, chat interface. **Not tested with Impasse.** Try it only if there is time |
| Cursor or VS Code with the same URL | B | Conversational second agent. **Not tested with Impasse** |

Atlassian requires a site admin to switch the app's tools on for external clients (admin.atlassian.com → Apps → Sites → the site → Connected apps → Impasse → Tools). It is on for the development app. **A production install is a separate installation: switch it on there too.**

## Before recording

- Runbook scenes 2 to 5 done on the filming analysis (they are), and no proposal sent.
- Client B started in the Terminal panel, then approved in Edge **as account B** at `http://127.0.0.1:8976/start`:

```powershell
node tools/mcp-second-client.mjs
```

- Enlarge the font. Hide account names and email addresses. Expand the first tool call once, so viewers see that a real tool ran.

## Sequence

**1. Is the customer deadline achievable?** (Claude, A)

> Sales wants to promise PLAT-33552 by 2027-02-01. Use Impasse to check whether that can hold, and show me why.

Expect `impasse-check-commitment`: **impossible, 5 days short**, with a proof through PLAT-33549, the Confluence legal policy (10 days), PLAT-33550 and PLAT-33551.

**2. What is the smallest way out?** (Claude, A)

> Use Impasse to list the ways out for "Atlas 2.0 product launch". Which ones are verified?

Expect four: move to **6 February** (verified); Legal alone, not enough; overlap alone, not enough; both combined, **5 days, proven**. Then:

> Simulate Legal's wait 3 days shorter and a 2-day marketing overlap.

Expect: holds, 1 February. Nothing is recorded.

**3. Agreement.** Do runbook scene 6 in Jira (proposal, A approves, B approves, receipt). Then:

> Verify receipt `<receipt id>` with Impasse and tell me what was checked.

Expect **Valid**, with all five checks passing.

**4. Two agents, incompatible promises.** Claude (A):

> Using Impasse, propose this on that analysis but don't accept it yet: `[{"op":"add","commitment":{"kind":"DEADLINE","subject":{"event":"e:66476:f"},"value":"2027-01-26","label":"Support needs the guides by 26 January"}}]`

Client B, in the terminal (the file holds B's promise for the filming analysis: guides start no earlier than 22 January):

```powershell
node tools/mcp-b-call.mjs impasse-propose --file .harness/b-propose.json
```

Both say **Holds**. Accept B's first, using the proposal id it printed:

```powershell
node tools/mcp-b-call.mjs impasse-accept --proposal <B proposal id>
```

Expect **Accepted. Receipt issued.** Then Claude (A):

> Now accept my proposal.

Expect **CONFLICTED, 1 day short**, with a proof naming both promises: guides can't start on 22 January, take 5 days, and be done by 26 January.

**5. Reality changes.** In Jira, change **Original estimate** on PLAT-33549 from `96h` to `112h`. Then:

> Verify receipt `<newest receipt id>` again.

Expect **not valid: Stale**, 1 source changed, 12 → 14. In the live run it was stale at the first check, under two minutes after the edit. Then:

> Can the plan still hold?

Expect **impossible by 2 days**, earliest 3 February. The receipt's own status becomes *Broken* at the next hourly sweep, so don't wait for that on camera. Record this scene last: it breaks the agreement on purpose.

> Narration: "Neither agent was wrong. Without a shared ledger, both promises would have gone out."
