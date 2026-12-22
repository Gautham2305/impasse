# Orbit: video recording runbook

One continuous story, built from nothing on camera. **No Orbit issue, link, page or analysis may exist before you press record.** Final video: under 5 minutes, public on YouTube.

I found no earlier written notes for Orbit, so this follows the brief of 22 December 2026. The figures were checked on 2026-12-22 by running this exact story through Impasse's real solver, approval and receipt code against simulated Jira data. It has **not** been rehearsed in a browser.

**The story.** A fictional company has promised to launch Orbit on **1 February 2027**. Every team's plan is reasonable. Together they can't finish before **5 February**.

| Step | Value | Ends |
|---|---|---|
| Release candidate | Starts 11 Jan (policy page), 10 days | 21 Jan |
| Security review | At least 9 days (policy page) | 30 Jan |
| Launch campaign | 6 days | 5 Feb |
| Public launch | Due **1 Feb** | **4 days short** |

## 1. Before recording

Set these up off camera. They are not Orbit content.

- [ ] **Site:** `impasse-demo.atlassian.net`, with production 3.0.0 installed from the judge link. Jira asks for a first space template on this new site: choose one before recording, or make it the opening shot. Not `one-atlas-shxs`, whose filming data stays untouched.
- [ ] **Two accounts:** A (Engineering, Security and Launch) and B (Marketing). Invite B to Jira and Confluence. Two browser windows, both signed in.
- [ ] **An empty Jira project** with key `ORB`, and any Confluence space. A company-managed project is preferred.
- [ ] **The Original estimate and Due date fields can be edited** on a work item. In a team-managed project, add *Time tracking* and *Due date* under the project's settings for the work type. Test on a throwaway item, not named Orbit, in another project.
- [ ] **Issue linking** works and has the *blocks* type.
- [ ] Open **Apps → Impasse** once as A and once as B, and choose **Allow access**.
- [ ] **External MCP** is on (section 4) and the client is connected to **this** site.
- [ ] Browser zoom 110 to 125%. Hide bookmarks, notifications, emails and account names.

If the project already holds items, the keys won't start at `ORB-1`. Use the real keys everywhere below.

## 2. Recording sequence

Record in real time. Speed up the typing in scenes 1 and 2 when editing, and say so on screen ("sped up"). Don't cut out a result.

### Scene 1. Create the work (video time 0:00 to 0:45, sped up) · A

Choose **Create** in Jira four times:

| Key | Summary | Assignee | Set |
|---|---|---|---|
| ORB-1 | `Orbit: finish the release candidate` | A | Original estimate `80h` |
| ORB-2 | `Orbit: security review` | A | nothing |
| ORB-3 | `Orbit: launch campaign` | **B** | Original estimate `48h` |
| ORB-4 | `Orbit: public launch` | A | Due date `1 Feb 2027` |

Then add the links: ORB-1 *blocks* ORB-2, ORB-2 *blocks* ORB-3, ORB-3 *blocks* ORB-4.

Impasse counts 8 hours as one day, so 80h is 10 days and 48h is 6.

> "Four teams, four sensible plans, and one date we've promised."

### Scene 2. Write the policy (0:45 to 1:05, sped up) · A

New Confluence page, title `Orbit release policy`. Type these two sentences exactly, then **Publish**:

```text
ORB-1 starts no earlier than 11 January 2027.
Security review requires a minimum of 9 calendar days after ORB-1 is complete.
```

> "And one rule that lives only in a document."

A must create the page: only the page's owner can confirm what Impasse reads from it.

### Scene 3. Analyse (1:05 to 1:35) · A

1. **Apps → Impasse → New analysis**. Name: `Orbit public launch`.
2. *Specific work items*: pick ORB-1 to ORB-4. A new item can take a minute to appear in search.
3. *Confluence pages*: paste the page link and choose **Add page**.
4. *Work item the pages' rules are about*: **ORB-2**.
5. **Preview commitments**. Expect **12 commitments**, 4 work items, **2** needing confirmation.
6. **Create analysis**. Expect *Impossible if 2 unconfirmed readings are right*.

> "Impasse doesn't treat its own reading of a document as fact. A person confirms it."

### Scene 4. Owners speak (1:35 to 2:05)

| Who | Under **Your commitments** |
|---|---|
| A | **Confirm reading** on both policy sentences |
| A | On the 9-day rule: *Negotiable*, up to **3** days, cost 1, **Save** |
| A | On the 1 February due date: tick **This date is a promise**. Then *Negotiable*, **7** days, cost **3**, **Save** |
| B | Open the same analysis. On "launch campaign … not before … security review": *Negotiable*, **2** days, cost 1, **Save** |

### Scene 5. The proof (2:05 to 2:30) · A, reload

Expect **Impossible by 4 days**: promised Mon 1 Feb, earliest **Fri 5 Feb**. Hover the numbered markers so the matching proof lines light up. **Hold this shot for three seconds.**

> "No single team is late. The chain is four days too long, and here is every link."

### Scene 6. Find the way out (2:30 to 3:00) · A

| Change | Expect |
|---|---|
| Security 3 days shorter | Still 1 day short |
| Marketing overlaps by 2 days | Still 2 days short |
| Security 2 **and** overlap 2 | **Holds on 1 February** |

*Possible solutions* may suggest 3 and 1 instead. That holds too. Use 2 and 2 in the video.

> "Neither team can fix this alone. Together they can."

### Scene 7. Agree (3:00 to 3:35)

1. A: **Review proposed changes** → **Send proposal for approval**.
2. A: **Approvals** → **Approve revision 1**. It now waits for B.
3. B: **Approvals** → **Approve revision 1** → **View receipt**.
4. Expect **This agreement is valid**, all five checks passing.

The two accounts see different binding codes for the same proposal. That is correct.

> "Two people approved exactly this version, and the result is signed."

### Scene 8. An AI agent asks (3:35 to 4:10) · MCP client as A

> Using Impasse, can ORB-4 be finished by 2027-01-31? Don't record anything.

Expect **impossible, 1 day short**, with a proof.

> Verify receipt `<receipt id>` with Impasse.

Expect **Valid**. Expand one tool call, so viewers see a real tool ran.

> "Before an agent promises a date, it can check whether the date is possible."

### Scene 9. Reality changes (4:10 to 4:40) · A. Record last

1. ORB-1: change **Original estimate** from `80h` to `96h`.
2. Reopen the receipt. Expect **not valid**: a source changed.
3. Reload the analysis. Expect **2 days short**, earliest 3 February. The update can take up to two minutes; cut the wait.

> "The agreement knows it's out of date."

Close on the Impasse logo (4:40 to 4:50): *"Impasse. Know before you promise."*

## 3. If something goes wrong

| Problem | Do this |
|---|---|
| A figure differs | Stop. Check both estimates, the three link directions and the two sentences. Don't film a wrong figure |
| An item isn't in the picker | Wait a minute and search by key |
| B can't change the overlap | ORB-3 must be assigned to B. Fix it, wait two minutes, reload |
| **Confirm reading** is missing | The page was created by the other account |
| Not enough time for two accounts | Assign ORB-3 to A. A then approves alone. Don't say two people approved |
| MCP isn't ready | Skip scene 8 |
| You need another take | Use a new empty project, for example `ORC`, with new items. Deleting items doesn't remove their commitments from Impasse |

**Must have:** scenes 1 to 7. **Drop first:** 8, then 9.

Record only what the product shows. Orbit is fictional: say so in the video description.

## 4. External MCP on this site

External access is off for each new installation. As site admin:

1. Go to admin.atlassian.com → **Apps → Sites → this site → Connected apps → Impasse → View app details**, and under **Tools** choose **Enable tools** (one button for all of them).
2. Connect a client to `https://mcp.atlassian.com/forge/8047da57-dca4-4aa5-bd00-9be49f96b04b`.
3. On the consent screen, **pick this site**, not `one-atlas-shxs`. The address is the same for both.
