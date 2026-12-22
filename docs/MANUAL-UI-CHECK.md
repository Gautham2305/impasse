# Manual UI check (development, one-atlas-shxs)

Visual validation is **not done**. Record what you see in `VERIFICATION.md` only after you have looked.

App id `8047da57-dca4-4aa5-bd00-9be49f96b04b` · development environment `dd3c133b-bccd-4c59-852b-6409882f74f3`.

Before you start, open the browser developer tools (F12) on the Console tab. A line containing `Content Security Policy` or `Refused to` is a CSP failure. Note it.

## 1. Proof Canvas page (Jira, Custom UI)

https://one-atlas-shxs.atlassian.net/jira/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3

You can also open it from the Jira top bar: **Apps → Impasse**.

| Check | Expect |
|---|---|
| Home | The Impasse logo and name, the headline "Make promises your teams can keep.", **New analysis** and **Explore the demo**, an Approvals button (with a count when something waits), and **Saved analyses** with each one's status (or "No analyses yet") |
| Explore the demo | **Conflict** · "This promise can't be kept" · Promised Mon, Feb 1, 2027 · Earliest feasible Sat, Feb 6, 2027 · Shortfall 5 days; timeline with month/year axis, dashed promise line, solid earliest line, hatched "5 days short" band, legend |
| Proof | Numbered markers 1–8 on the timeline; hovering or focusing one highlights the matching line under "Why it can't hold", and the reverse |
| Possible solutions | Move the promised date (resolves), Legal alone (Still 2 days short), overlap alone (Still 1 day short), combined (resolves). **Simulate** the combination → "Your original deadline is mathematically feasible", "5 days recovered", the simulation bar lists both changes |
| Adjust each commitment | −/+ buttons, slider, unit and valid range; going past the owner's limit shows a warning; **Reset simulation** restores the original |
| Agreements | An analysis with an accepted proposal shows **Agreements** below the commitments, each with Valid / Not valid and **View receipt** |
| Demo guard | No proposal button; "Proposals are turned off in the demo." |
| New analysis | Project and work-item search lists only what you can open; Confluence title search (exact title, or a word in recently updated pages) and paste-a-link; **Preview commitments** shows the breakdown before **Create analysis** |
| Theme | Switch Jira to dark mode (profile → Theme): text, timeline and lozenges stay readable |
| Narrow window | At ~400 px wide the page does not scroll sideways; the demo timeline fits |
| Console | No CSP violations |

## 2. Issue panel (Jira, UI Kit)

Open any issue on the site. Under the issue title, choose the **Impasse "Commitments"** app button (it may be under the "Apps" / "…" menu) to add the panel.

| Check | Expect |
|---|---|
| Panel opens | "Commitments on this work item" with Fixed / Negotiable ±N days tags. On an issue not in any analysis: "None that you can view. Add this work item to an analysis…" plus "Covers commitments you can view." |
| Pending approval | Now/Proposed table, "If accepted:" verdict, binding code; Approve only when you may approve, otherwise the reason |
| No errors | No red error box |

## 3. Admin page (Jira, UI Kit; needs Jira admin)

https://one-atlas-shxs.atlassian.net/jira/settings/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3

You can also open it from **Settings (gear) → Apps → Impasse** in the left sidebar.

| Check | Expect |
|---|---|
| Ledger | "Empty: no commitments recorded yet." or a version and size |
| Keys | Table, or "No key yet…"; each non-revoked key shows its public key (base64 SPKI) for `tools/verify-receipt.mjs --pubkey` |
| Budget | "Off on this site…" (the LLM is not enabled) |
| Jobs | "None." |
| Rotate key | Optional: it rotates this site's real signing key. Earlier receipts still verify. |

## 4. Confluence macro (UI Kit)

1. Open any page you can edit in Confluence on one-atlas-shxs (https://one-atlas-shxs.atlassian.net/wiki) and choose **Edit**.
2. Type `/Impasse` and choose **Impasse commitment**.

| Check | Expect |
|---|---|
| Unconfigured | "Configure this commitment" information message |
| Configure | Select the macro, then the pencil icon. Fields: Name, Kind, Issue, That issue (starts/finishes), Other issue, Days or date, Strength (Fixed / Negotiable), Negotiable by, Owner |
| Configured | A Fixed or Negotiable lozenge, the name, and a plain sentence, e.g. "LEGAL-7 starts at least 10 days after PLAT-101 finishes" |
| Status | "Not in an Impasse analysis yet…" until the page is included in an analysis |

Discard the page edit afterwards if you don't want to keep it.
