# Impasse demo runbook: Atlas 2.0 product launch

For whoever records or operates the demo. Follow the steps as written. **Touch only the items listed here.**

**The story.** Larkfield Software, a fictional company, has promised customers Atlas 2.0 on **1 February 2027**. Each team's plan is reasonable on its own. Together they can't be done before **6 February**. Impasse proves it, finds what can change, gets the owners to agree, and signs the result.

All figures come from real Jira items and a real Confluence page. Nothing is hardcoded, and the in-app sample ("Explore the demo") is not used.

## 1. Before you start

| Need | Detail |
|---|---|
| Site | `one-atlas-shxs.atlassian.net` (development installation) |
| Account A | The developer's main account. Plays the **PM, Engineering, Legal and Sales** |
| Account B | The second test account. Plays **Marketing and Documentation** |
| Browser | Edge, one window per account, both signed in |

Two real accounts act for five business roles. When narrating, say "Legal, played by account A". Don't imply five separate users.

| Open | Where |
|---|---|
| Impasse | Jira top bar → **Apps → Impasse**, or [direct link](https://one-atlas-shxs.atlassian.net/jira/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3) |
| Impasse admin page | Settings (gear) → Apps → Impasse, or [direct link](https://one-atlas-shxs.atlassian.net/jira/settings/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3) (Jira admin only) |

## 2. Fixtures

**Filming take: label `atlas-2-0-a`.** Sources only; nothing is in Impasse until you create the analysis.

| Role | Item | Owner | Source value |
|---|---|---|---|
| Engineering | [PLAT-33549](https://one-atlas-shxs.atlassian.net/browse/PLAT-33549) release candidate | A | Start 8 Jan 2027, estimate 12 days → done 20 Jan |
| Legal | [PLAT-33550](https://one-atlas-shxs.atlassian.net/browse/PLAT-33550) legal review | A | 10 days after Engineering, from the [policy page](https://one-atlas-shxs.atlassian.net/wiki/spaces/EO/pages/8060929) |
| Marketing | [PLAT-33551](https://one-atlas-shxs.atlassian.net/browse/PLAT-33551) launch campaign | B | Estimate 7 days, blocked by Legal |
| Sales | [PLAT-33552](https://one-atlas-shxs.atlassian.net/browse/PLAT-33552) general availability | A | Due **1 Feb 2027** |
| Documentation | [PLAT-33553](https://one-atlas-shxs.atlassian.net/browse/PLAT-33553) guides | B | Estimate 5 days, due 28 Jan (3 days to spare) |

**Spare take: label `atlas-2-0-b`**, same story, unused: PLAT-33554 (Engineering), 33555 (Legal), 33556 (Marketing), 33557 (Launch), 33558 (Docs), [policy page](https://one-atlas-shxs.atlassian.net/wiki/spaces/EO/pages/8192001). Use it if take `a` goes wrong. In section 4, replace `66476` with `66481`.

**One-owner take: label `atlas-2-0-solo`**, PLAT-33559 to PLAT-33563, already used for testing. Don't film it.

**Rehearsal take: label `atlas-2-0-rehearsal`**, PLAT-33544 to PLAT-33548 and page 7962625, analysis "Atlas 2.0 product launch (rehearsal)". Used for testing. Don't film it.

**Never touch:** PLAT-33542, PLAT-33543, LEGAL-1, any item titled "[Impasse test]", and the approval with code **09EG-98FP**. It will be visible in account A's Approvals. Leave it alone: don't approve or decline it.

## 3. Main sequence (about 6 minutes)

### Scene 1. The sources (PM, account A)
1. Open PLAT-33549 and show the start date and estimate. Open PLAT-33552 and show the due date.
2. Open the policy page. Point at *"Legal approval requires a minimum of 10 calendar days after PLAT-33549 is complete."*

> PM: "Every team has given me a date I believe. Can we actually ship on 1 February?"

### Scene 2. Discover (account A)
1. Impasse → **New analysis**. Name: `Atlas 2.0 product launch`.
2. Under *Specific work items*, search for and pick `PLAT-33549`, `PLAT-33550`, `PLAT-33551`, `PLAT-33552`, `PLAT-33553`.
3. Under Confluence pages, search `Atlas 2.0 legal review policy` and pick it. Or paste the page link and choose **Add page**.
4. *Work item the pages’ rules are about*: `PLAT-33550`. Leave *Treat today’s Jira status as a fact* ticked.
5. **Preview commitments**. Expect **16 commitments in 5 work items and 1 page**, with **1** needing confirmation.
6. **Create analysis**. Expect a conflict that depends on 1 unconfirmed reading.

### Scene 3. Owners confirm and declare
| Who | Under **Your commitments** |
|---|---|
| Legal (A) | On the 10-day rule: **Confirm reading**. Then *Negotiable*, can move by **3** days, cost 1, **Save** |
| Sales (A) | On the 1 February due date: tick **This date is a promise**. Then *Negotiable*, **7** days, cost **3**, **Save** |
| Marketing (B) | Open the same analysis in B's window. On "launch campaign … not before … legal review": *Negotiable*, **4** days, cost 1, **Save** |

> Legal: "I can cut three days if the launch team accepts a smaller licence sample."
> Marketing: "I can overlap with Legal by up to four days, but not on final wording."
> Sales: "I'd rather not move the date. Customers have it in writing."

### Scene 4. Contradiction and proof (account A, reload)
Expect **Conflict**, promised Mon 1 Feb, earliest feasible **Sat 6 Feb**, **5 days** short. Hover a numbered marker on the timeline to highlight its line in the proof.

> PM: "No single team is late. The chain is five days too long, and here is every link in it."

### Scene 5. Simulate
| Change | Expected |
|---|---|
| Legal by 3 days | Still 2 days short |
| Marketing overlap by 4 days | Still 1 day short |
| Move the launch to 6 Feb | Feasible |
| Legal by 3 **and** overlap by 2 | Feasible on 1 Feb |

Use the sliders for the last one: **Shorten the wait** is Legal, **Allow overlap** is Marketing. *Possible solutions* may suggest a different split of the same 5 days, such as overlap 4 and Legal 1. Both are correct.

Show **Simulation active** and **See updated verdict**. Nothing is recorded yet.

### Scene 6. Propose, approve, receipt
1. **Review proposed changes** → **Send proposal for approval**.
2. A: **Approvals** → the Atlas proposal → **Approve revision 1**. It then waits for the other owner.
   Each approver sees a **different binding code** for the same proposal: the code also covers the effect on that person's own commitments. Match proposals by their changes, not by comparing codes between accounts.
3. B: **Approvals** → **Approve revision 1** → **View receipt**.
4. Expect **This agreement is valid** with all five checks passing.
5. To open it again later, from either account: Impasse → the analysis → **Agreements** → **View receipt**.

> Narration: "Two people approved exactly this version. If anything had changed, their approvals would no longer count."

### Scene 7. Check it without Impasse
1. Receipt → **Check it yourself**. Copy the JSON into `receipt.json` in the repository folder.
2. Copy the site's public key from the Impasse admin page. **Don't choose "Rotate key".**
3. Run:

```powershell
node tools/verify-receipt.mjs receipt.json --pubkey PASTE_KEY_HERE
```

Expect integrity **VALID** and math **PROVEN**.

## 4. Competing agents (after scene 6)

The exact recording sequence, with prompts and expected answers, is in [docs/MCP-DEMO.md](docs/MCP-DEMO.md).

Two agents each make a sensible promise about the guides. Each works alone; both together don't.

- Client 1: Claude Code signed in as A (server `impasse` in `.mcp.json`).
- Client 2: any other MCP client signed in as B, for example Cursor, using `https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b`.

**Step 1, client 1**
> Using Impasse, can PLAT-33553 be finished by 2027-01-26? Don't record anything.

Expect: it holds. The guides can be done by 25 January.

**Step 2, client 1**
> Using Impasse, propose this new commitment, then show me the binding code and wait for my OK before approving it: `[{"op":"add","commitment":{"kind":"DEADLINE","subject":{"event":"e:66476:f"},"value":"2027-01-26","label":"Support needs the guides by 26 January"}}]`

**Step 3, client 2** (before client 1 is approved)
> Using Impasse, propose this new commitment, then show me the binding code and wait for my OK before approving it: `[{"op":"add","commitment":{"kind":"RELEASE","subject":{"event":"e:66476:s"},"value":"2027-01-22","label":"Guides start after the final screenshots on 22 January"}}]`

Both previews hold.

**Step 4.** Reply "Approve it" to both. The first one approved is **ACCEPTED** with a receipt. The other is refused as **CONFLICTED**, one day short, with a proof naming both promises. (An agent may use *accept* instead of *approve* for a promise it only adds; the result is the same. Starting on 22 January means finishing on the 27th.)

> Narration: "Neither agent was wrong. Without a shared ledger, both promises would have gone out."

## 5. Rovo (account A)

Open Rovo chat → **Agents** → **Impasse**.

| Prompt | Expect |
|---|---|
| *List my Impasse scopes and whether each one holds* | The Atlas analysis with its verdict |
| *Explain why Atlas 2.0 product launch is impossible and the smallest fix* (before scene 6) | 5 days short, earliest 6 Feb, and the ways out |
| *Can we promise PLAT-33552 by 2027-02-10? Use Impasse to check.* (after scene 6) | Holds, with a note that this isn't a delivery forecast |

If Rovo answers without calling an Impasse action, start a new chat and add "Use the Impasse action". Rovo's wording varies; the dates must not.

## 6. A source changes

Do this last: it breaks the agreement on purpose.

1. In PLAT-33549 change **Original estimate** from `96h` to `112h` (12 → 14 days).
2. Open the analysis → **Agreements** → **View receipt** on the newest one. (After section 4 the scene 6 receipt reads *Superseded*; that is correct.) Expect **Not valid**: a source changed (stale), or already broken.
3. Within a few minutes Impasse re-checks it. Reload the analysis. Expect the agreement **broken** and the launch **2 days** short.

> Narration: "Nobody had to remember to re-check. The agreement knows it's out of date."

## 7. Other surfaces

| Surface | Steps | Expect |
|---|---|---|
| Issue panel | Open PLAT-33551 → the Impasse **Commitments** button (it may be under Apps or "…") | Its commitments, tagged Fixed or Negotiable |
| Confluence macro | Any page you can edit → **Edit** → **+** → **View more** → search "Impasse" → **Impasse commitment** (the quick `/` search did not find it) | A commitment in plain words. Discard the edit afterwards |

## 8. Repeat or reset

There is no reset, on purpose: agreements are signed and kept. For a retake, create a **new take** with new items. In the app's Terminal panel, from the repository folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-atlas.ps1 -Take c -Mode sources -Wait 60
```

```powershell
powershell -ExecutionPolicy Bypass -File .harness\alog.ps1 -N 100 -Since 5m
```

The keys and page id are in `.harness\alog.txt`, on the line with `"check":"live_atlas"`. Use them in place of those above.

- Running the same take again creates nothing.
- A take that was interrupted continues where it stopped.
- `-Mode ready` also creates the analysis, confirms the rule and declares the flexibility, so you can start at scene 4. The app's own account records those steps, so don't film them as if a person did them.
- To undo only section 6, set the estimate back to `96h`. The broken receipt stays in the history.

Never delete issues, pages, permission schemes or Impasse data to "clean up".

## 9. Shot list, by priority

1. Conflict verdict with the 5-day gap (scene 4).
2. The proof: markers and lines highlighting together (scene 4).
3. Legal alone, overlap alone, then both (scene 5).
4. Two people approving, then the valid receipt (scene 6).
5. Competing agents: accepted and refused side by side (section 4).
6. The policy sentence, then **Confirm reading** (scenes 1 and 3).
7. The agreement breaking after the estimate changes (section 6).
8. Offline verification in the terminal (scene 7).
9. Rovo explaining the conflict (section 5).
10. Issue panel and macro (section 7).

Record only what the product really shows. No mock-ups, invented conversations or edited figures. Before publishing, hide email addresses, account names, unrelated issues and the 09EG-98FP card.
