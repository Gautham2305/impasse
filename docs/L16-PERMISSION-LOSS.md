# L16: permission loss between approval and "Apply to Jira"

**Status: not run.** It needs a Jira permission change, which only the developer may make. About 10 minutes, development site only.

**What it shows.** Someone approved an agreement, then lost the right to edit the issue. Impasse must refuse to write, and Jira must keep its old value.

**Fixture (do not change it before the test).** Build PLAT-33542 blocks Release PLAT-33543. Proposal `prop:01MACCYME1SFBTW981BJ2QHC3H` (code 050F-3PC1) is accepted; its receipt is valid and unapplied. PLAT-33543 is due **2027-03-05**; the agreed date is 2027-03-08.

**Never approve 09EG-98FP** (`prop:a2f40050066b0c97410237ddb4`). It would replace the agreement and invalidate the fixture.

## Why this way is safe

PLAT is a company-managed project, so its permission scheme may be shared with other projects. This procedure never edits that scheme. It makes a **copy**, edits the copy, and points only PLAT at it.

- *Administer Projects*, *Administer Jira* and *Browse Projects* are not touched, so an administrator can always undo it.
- While the copy is in use, nobody can edit PLAT issues. Do it when no one else is working in PLAT, and restore straight away.

Stop before step 4 if you are not a Jira administrator, or if you can't tell which scheme PLAT uses.

## Steps

**Prepare**
1. Open PLAT → **Project settings → Permissions**. Write down the exact scheme name. This is the **original scheme**: ____________
2. In Impasse, open the analysis that contains PLAT-33543 named `[Impasse test] L16 apply-to-Jira l161797860037` (two older ones have similar names) → **Agreements** → **View receipt**. Check that it says **Valid** and that Jira shows as not applied. Leave this tab open.
3. Go to **Settings (gear) → Issues (or Work items) → Permission schemes**. Beside the original scheme choose **Copy**. Rename the copy `TEMP L16 PLAT (delete after test)`.

**Remove edit rights, on the copy only**

4. Open the **copy** → **Permissions**. Check the name at the top. On the **Edit Issues** row choose **Remove** and remove every entry except `atlassian-addons-project-access`. Change nothing else.
5. PLAT → **Project settings → Permissions → Actions → Use a different scheme** → choose the copy → **Associate**.
6. Open PLAT-33543. It must still open, and the due date must not be editable. If it is still editable, go to **Restore** and stop.

**Test**

7. In the receipt tab choose **Apply to Jira** once. Expect **"You can't edit this work item"**. Take a screenshot.

**Restore (always, even if a step failed)**

8. PLAT → **Project settings → Permissions → Actions → Use a different scheme** → the **original scheme** from step 1 → **Associate**.
9. Check that the Permissions page shows the original name, and that the due date on PLAT-33543 can be edited again. Don't change it.
10. Optional: delete the copy. It must be used by no project.

## Read-back

In the Terminal panel, after step 7 (before or after restoring):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-harness.ps1 -Spike l16r -Query "prop=prop:01MACCYME1SFBTW981BJ2QHC3H&expected=2027-03-05" -Issue PLAT-33543 -Wait 60
```

Then read `forge logs -e development --since 5m` for `live_l16_refused`. It passes only if the refusal is recorded, Jira still says 2027-03-05, and Jira's history has no write of the agreed date. Record the result in VERIFICATION.md. Until then, L16 permission loss is covered by local tests only.
