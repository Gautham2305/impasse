// Scans tracked and untracked (non-ignored) files for secret-like strings.
// Runs in `npm run verify` and in the pre-commit hook. Exits 1 on any hit.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  { name: 'Atlassian API token', re: /ATATT[0-9A-Za-z_\-=]{20,}/ },
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Bearer token', re: /Bearer\s+[A-Za-z0-9\-_.=]{20,}/ },
  { name: 'Generic api_token assignment', re: /api[_-]?token\s*[:=]\s*['"][^'"\s]{12,}['"]/i },
  { name: 'Forge token env', re: /FORGE_API_TOKEN\s*=\s*\S{8,}/ },
];
// Evidence files must never contain email addresses (personal data).
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

const files = execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8' })
  .split('\n').filter(Boolean).filter((f) => !f.startsWith('node_modules/'));

const hits = [];
for (const file of files) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { continue; }
  if (file === 'scripts/check-secrets.mjs') continue;
  for (const { name, re } of PATTERNS) if (re.test(text)) hits.push(`${file}: ${name}`);
  if (file.startsWith('docs/evidence/') && EMAIL.test(text)) hits.push(`${file}: email address in evidence`);
}
if (hits.length) {
  console.error('Secret scan FAILED:\n' + hits.map((h) => '  ' + h).join('\n'));
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files).`);
