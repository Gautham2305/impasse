#!/usr/bin/env bash
# FSRT v0.1.1 does not follow `export { x } from '...'`, which src/index.js uses, so on the
# repository itself it analyses no entry point (report "scanned": [""], no Authorization or
# Authentication checker in the log). This scans a throwaway copy whose index.js wraps each
# handler in a plain export, so every manifest entry point is analysed. App code is unchanged.
# Usage: scripts/fsrt-scan.sh <path-to-fsrt.exe>   (output: security-audit-artifacts/fsrt/report-wrapped.json)
set -euo pipefail
FSRT="${1:?path to fsrt binary}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COPY="$ROOT/.harness/fsrt-copy"
rm -rf "$COPY" && mkdir -p "$COPY" && cp -r "$ROOT/src" "$ROOT/manifest.yml" "$ROOT/package.json" "$COPY/"
node -e '
const src = require("fs").readFileSync(process.argv[1], "utf8");
const lines = ["// generated for FSRT"]; let n = 0;
for (const m of src.matchAll(/export \{([^}]+)\} from (["\x27][^"\x27]+["\x27])/g)) {
  const mod = "M" + n++; lines.push(`import * as ${mod} from ${m[2]};`);
  for (const part of m[1].split(",").map((s) => s.trim()).filter(Boolean)) {
    const [from, as] = part.split(/\s+as\s+/); const name = as ?? from;
    lines.push(from === "handler" ? `export const ${name} = ${mod}.${from};` : `export const ${name} = (a, b) => ${mod}.${from}(a, b);`);
  }
}
require("fs").writeFileSync(process.argv[2], lines.join("\n") + "\n");
' "$ROOT/src/index.js" "$COPY/src/index.js"
mkdir -p "$ROOT/security-audit-artifacts/fsrt"
WIN_COPY="$(cygpath -w "$COPY" 2>/dev/null || echo "$COPY")"
FORGE_LOG=debug "$FSRT" --out "$ROOT/security-audit-artifacts/fsrt/report-wrapped.json" "$WIN_COPY" > "$ROOT/.harness/fsrt-wrapped.log" 2>&1
echo "checkers run:"; grep -oE 'checker="[A-Za-z]+"' "$ROOT/.harness/fsrt-wrapped.log" | sort | uniq -c
echo "entry points analysed by Authorization:"; grep -oE 'Dataflow: [A-Za-z]+ - bb0, def=DefId\([0-9]+\), checker="Authorization"' "$ROOT/.harness/fsrt-wrapped.log" | awk '{print $2}' | sort -u | grep -xE 'listScopes|scopeStatus|explain|resolutions|checkCommitment|simulate|verifyReceipt|inbox|propose|approve|accept|onProductEvent|onWork|onSweep|devHarness|devHarnessWork' | tr '\n' ' '; echo
cat "$ROOT/security-audit-artifacts/fsrt/report-wrapped.json"; echo
