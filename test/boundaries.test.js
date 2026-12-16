// §6.5 / A4: no silent elevation. asApp* adapters may be imported only by the
// modules that record observed source state; nobody else may call api.asApp().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src', import.meta.url));
// handlers/harness-live.js: development-only live tests (test data on the dev site, app-side reads);
// not in the production manifest, and only handlers/harness.js may import it (checked below).
const ALLOWED_ASAPP_IMPORTERS = new Set(['services/sync.js', 'services/fingerprint.js', 'services/notify.js', 'handlers/harness-live.js']);

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(m?js|jsx|tsx?)$/.test(n) ? [p] : [];
  });
}

test('asApp* adapters are imported only by sync, fingerprint and notify', () => {
  const offenders = [];
  for (const f of files(root)) {
    const rel = relative(root, f).split(sep).join('/');
    if (rel.startsWith('adapters/')) continue;
    const src = readFileSync(f, 'utf8');
    const usesAsApp = /\basApp[A-Z]\w*/.test(src) && /from\s+['"][^'"]*adapters\//.test(src);
    if (usesAsApp && !ALLOWED_ASAPP_IMPORTERS.has(rel)) offenders.push(rel);
    if (/\.asApp\s*\(/.test(src)) offenders.push(`${rel} (direct api.asApp)`);
  }
  assert.deepEqual(offenders, []);
});

test('the dev-only live harness and devsite adapter are imported only by the harness', () => {
  const offenders = [];
  for (const f of files(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const src = readFileSync(f, 'utf8');
    if (/from\s+['"][^'"]*harness-live\.js['"]/.test(src) && rel !== 'handlers/harness.js') offenders.push(rel);
    if (/from\s+['"][^'"]*adapters\/devsite\.js['"]/.test(src) && rel !== 'handlers/harness-live.js') offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('only adapters/ and store/forge.js import @forge/api or @forge/kvs', () => {
  const offenders = [];
  for (const f of files(root)) {
    const rel = relative(root, f).split(sep).join('/');
    const src = readFileSync(f, 'utf8');
    if (/from\s+['"]@forge\/api['"]/.test(src) && !rel.startsWith('adapters/') && !rel.startsWith('handlers/')) offenders.push(rel);
    if (/from\s+['"]@forge\/kvs['"]/.test(src) && rel !== 'store/forge.js' && rel !== 'handlers/harness.js') offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('domain/ stays pure: no store, services, adapters or network', () => {
  const offenders = [];
  for (const f of files(join(root, 'domain'))) {
    const src = readFileSync(f, 'utf8');
    if (/from\s+['"](\.\.\/(store|services|adapters|authz)|@forge)/.test(src)) offenders.push(relative(root, f));
  }
  assert.deepEqual(offenders, []);
});
