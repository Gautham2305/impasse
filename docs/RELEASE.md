# Production release: steps in order

**Steps 1 and 2 done on 2026-12-22 (authorised by the developer): production 2.0.0 from `bc45abd`, then 2.1.0 from `0e2d0e6` (no saved display names), then 3.0.0 from `afdd479` (personal data reporting; adds the permission `report:personal-data`).** The distribution form needs a public URL for [PRIVACY.md](PRIVACY.md). The policy describes 3.0.0. Published on 2026-12-22: [privacy policy](https://gist.github.com/Gautham2305/f14266e93f5130bca41b061780bf0b3e), [terms](https://gist.github.com/Gautham2305/3875daa63a59942b1f34fe382c03ccc0). If either document changes here, edit its gist too. Steps 3 to 6 are open. Run each command in the app's Terminal panel (PowerShell), never Git Bash.

1. **Build the package** from committed code (no test harness, no test-only permissions):

```powershell
npm --prefix static/app run build
```

```powershell
node tools/prepare-production.mjs
```

2. **Lint and deploy**, from the generated folder only (the repository root is refused by lint, on purpose):

```powershell
Set-Location D:\Codegeist\impasse\.production; forge lint -e production; forge deploy -e production --non-interactive; Set-Location D:\Codegeist\impasse
```

   Expect "eligible for the Runs on Atlassian program". `forge variables list -e production` must stay empty.

3. **Fresh install.** Best on a site that has never had Impasse, so the development install and its data can't mask a problem. Check: the install screen lists only six permissions (read and write Jira work, read Confluence pages and content summaries, app storage, report personal data); **Apps → Impasse** opens; **Allow access** works; **Explore the demo** shows 5 days short; a small analysis can be created; the Rovo agent and the macro show the Impasse logo.
4. **Switch on external MCP** for that install: admin.atlassian.com → Apps → Sites → the site → Connected apps → Impasse → View app details → **Enable tools**. It is off by default for each installation. Then list the scopes from Claude.
5. **Distribution link.** Developer console → Impasse → **Distribution** → Edit → **Sharing** (not "within organization": judges are outside it) → select Jira and Confluence → Save → copy the link.
6. Put the link in `docs/JUDGE_GUIDE.md` §1 and in Devpost. Open it in a private window to check that it loads.

## Marketplace: decide before submitting

Atlassian's documentation ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)) says:

- An app that has been **submitted to Marketplace, or has a licence in its manifest, can't be shared by installation link**. Submitting tonight could break the link judges use.
- An app compatible with several Atlassian products that requires one of them (Impasse requires Jira) can be listed **only as a paid app**.

So: share by link for the competition. Leave Marketplace until judging ends, unless the competition rules require a listing.
