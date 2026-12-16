# Manual UI check (development, one-atlas-shxs)

Visual validation is **not done**. Record what you see in `VERIFICATION.md` only after you have looked.

App id `8047da57-dca4-4aa5-bd00-9be49f96b04b` · development environment `dd3c133b-bccd-4c59-852b-6409882f74f3`.

Before you start, open the browser developer tools (F12) on the Console tab. A line containing `Content Security Policy` or `Refused to` is a CSP failure. Note it.

## 1. Proof Canvas page (Jira, Custom UI)

https://one-atlas-shxs.atlassian.net/jira/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3

You can also open it from the Jira top bar: **Apps → Impasse**.

| Check | Expect |
|---|---|
| Home | The "≤" mark, the tagline, an "Explore a sample" card, an Approvals card and an empty scope list |
| Explore a sample | Verdict **Impossible by 5 days**, earliest **Sat Feb 6, 2027**; canvas with a dashed "Promised" line, a solid "Earliest" line and a shaded "5 days" gap |
| Proof | Numbered connectors on the canvas; hovering one highlights the matching proof line, and the reverse |
| Levers | Legal 10→7 and overlap 2 → the verdict becomes Holds; the re-solve time appears in milliseconds; Shift+arrow moves a lever by 7 |
| Sample guard | Propose is disabled with "This is a sample. Nothing is recorded." |
| Theme | Switch Jira to dark mode (profile → Theme): text and lines stay readable |
| Console | No CSP violations |

## 2. Issue panel (Jira, UI Kit)

Open any issue on the site. Under the issue title, choose the **Impasse "Commitments"** app button (it may be under the "Apps" / "…" menu) to add the panel.

| Check | Expect |
|---|---|
| Panel opens | "Commitments on this issue". On an issue not in any scope: "No commitments you can view involve this issue." plus "Covers commitments you can view." |
| No errors | No red error box |

## 3. Admin page (Jira, UI Kit; needs Jira admin)

https://one-atlas-shxs.atlassian.net/jira/settings/apps/8047da57-dca4-4aa5-bd00-9be49f96b04b/dd3c133b-bccd-4c59-852b-6409882f74f3

You can also open it from **Settings (gear) → Apps → Impasse** in the left sidebar.

| Check | Expect |
|---|---|
| Ledger | "Empty: no commitments recorded yet." or a version and size |
| Keys | Table, or "No key yet…" |
| Budget | "Off on this site…" (the LLM is not enabled) |
| Jobs | "None." |
| Rotate key | Optional: it rotates this site's real signing key. Earlier receipts still verify. |

## 4. Confluence macro (UI Kit)

1. Open any page you can edit in Confluence on one-atlas-shxs (https://one-atlas-shxs.atlassian.net/wiki) and choose **Edit**.
2. Type `/Impasse` and choose **Impasse commitment**.

| Check | Expect |
|---|---|
| Unconfigured | "Configure this commitment" information message |
| Configure | Select the macro, then the pencil icon. Fields: Name, Kind, Issue, That issue (starts/finishes), Other issue, Days or date, Strength, Negotiable by, Owner |
| Configured | A Hard or Negotiable lozenge, the name, and a plain sentence, e.g. "LEGAL-7 starts at least 10 days after PLAT-101 finishes" |
| Status | "Not in an Impasse scope yet…" until the page is included in a scope |

Discard the page edit afterwards if you don't want to keep it.
