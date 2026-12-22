# Security review (2026-12-21, before production)

Scope: the code in this repository at the commit that adds this file, the development manifest (which includes the dev harness) and the production manifest (`buildManifest({harness:false})`).

## Deterministic scanners

| Tool | Version / checksum | Result |
|---|---|---|
| OpenGrep with the 46 packaged Forge rules | 1.16.2, SHA-256 verified on download | 81 files scanned, 0 file errors, **2 findings, both triaged as not exploitable** (below) |
| FSRT (Atlassian Forge Security Research Tool) on the repository | v0.1.1, SHA-256 verified | Reported 0 findings, **but analysed no entry point**: v0.1.1 does not follow `export { … } from`, which `src/index.js` uses (report `"scanned": [""]`; only the AuthHeader checker ran). Not counted as a clean result |
| FSRT on a copy with plain wrapper exports (`scripts/fsrt-scan.sh`) | same | Authentication, Authorization, Secret and AuthHeader checkers ran on all 11 action handlers, the resolver, `onProductEvent`, `onWork`, `onSweep`, `devHarness`, `devHarnessWork`: **0 findings**. The Permission checker did not run (it needs Atlassian's API definitions); scopes were checked by hand below |

Raw outputs: `docs/evidence/sast-2026-12-21/`.

### Fixed in this review

- **Offline verifier accepted a receipt's own embedded key (CWE-347).**
  - Before: without `--pubkey`, `tools/verify-receipt.mjs` checked the signature with the public key carried inside the receipt, reported integrity VALID and exited 0, with only a note on stderr. Anyone could forge a receipt by editing it, signing it with their own key and embedding that key.
  - Now: without a pinned key the result is `UNPINNED` (exit 3), never VALID. Only a key from the Impasse admin page makes a receipt VALID.
  - In-app verification was never affected: `verifySignature` uses only the installation keyring by kid, and ignores any key in the receipt.
  - Tests: `test/open-verifier.test.js` covers a forged receipt (UNPINNED unpinned, INVALID against the installation key) and checks that the in-app verifier ignores the embedded key.

## OpenGrep triage

| Finding | Verdict | Evidence |
|---|---|---|
| ERROR `forge-webtrigger-missing-auth` at `src/handlers/harness.js:284` (`devHarnessWork`) | **Dropped (manifest correlation).** `devHarnessWork` is the handler of the queue consumer `impasse-harness-consumer`, not a web trigger. Its queue is pushed only by `devHarness` after `authorized()`. The real web trigger handler, `devHarness`, starts with `if (!authorized(request)) return { outputKey: 'not-found' };`. `authorized()` requires `IMPASSE_DEV_HARNESS === '1'` and a key compared with `timingSafeEqual`. In production, neither the web trigger nor the consumer is in the manifest, and `forge variables list -e production` shows no variables | `harness.js:50-55`, `harness.js:373` |
| WARNING `forge-sandbox-no-filesystem` at `static/app/mock/gen-fixtures.mjs:4` | **False positive.** A local script that writes sample data for the UI preview; it is not part of any Forge function or the built UI | `static/app/package.json` script `preview:mock` |

## Manual review

- **Scopes**, each matched to its calls:

  | Scope | Used for |
  |---|---|
  | `read:jira-work` | issue search and fields, `mypermissions` |
  | `write:jira-work` | applying agreed fields as the user; notification comments as the app |
  | `read:page:confluence` | `GET /wiki/api/v2/pages` and `/pages/{id}` (scopes confirmed with the Forge API scope tool) |
  | `read:confluence-content.summary` | required by the Confluence page events Impasse subscribes to (Forge events reference) |
  | `storage:app` | the ledger |
  | `report:personal-data` | the weekly report of stored account IDs to Atlassian, and erasure of closed accounts (`src/services/privacy.js`) |

  No egress, remotes or CSP relaxations. The two Confluence write scopes are development-only, and a test enforces this.
- **`asApp()`**: only in notification comments (fixed issue, fixed text, de-duplicated by comment property) and the dev harness. Every caller-facing read is computed from what the caller can view (A4 boundary test).
- **Changes this sprint, reviewed by reading:**
  - No blind approvals; hidden additions are not disclosed.
  - The receipt view's new labels come after the all-sources visibility gate.
  - Discovery: as-of facts and capacity checks.
  - Write-back: the start field comes from the scope.
- **Fixed availability defect (CWE-400):** one user could fill the site-wide ledger permanently. A per-person limit now applies; see `VERIFICATION.md`.
- **Live security tests as a second user:** S7, L17 and L3 pass with positive controls; two-client L8 passes (`VERIFICATION.md`).

## Open

- **Dependencies (`npm audit --omit=dev`, 2026-12-21):**
  - Root: 8 high, all in transitive dependencies of `@forge/react` 12.6.2 and `@forge/bridge` 7.5.1, the latest releases. The headline is the prosemirror-view XSS in editor paste handling, through `@atlaskit/adf-schema` and `@atlaskit/editor-prosemirror`. npm's only "fix" is a downgrade to an older major.
  - `static/app`: 5 high and 7 moderate through `@forge/bridge` (prosemirror-view, linkify-it ReDoS, cheerio/css-what, minimatch/glob). `npm audit fix` changed one patch version and cleared none.
  - **Not exploitable in Impasse:** none of these packages is in the built Custom UI bundle (checked by searching `static/app/dist`). No backend file imports them. Impasse renders no editor and handles no paste. Left as upstream and recorded.
- The FSRT Permission checker did not run. Scopes were checked by hand above.
