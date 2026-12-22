// The production tree must carry no test code, and nothing left in it may need it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { productionFiles, stripIndex, DEV_ONLY } from '../tools/prepare-production.mjs';
import { buildManifest } from '../tools/gen-manifest.mjs';

const root = new URL('../', import.meta.url);
const all = readdirSync(new URL('src', root), { recursive: true }).map((f) => `src/${String(f).replaceAll('\\', '/')}`).filter((f) => /\.jsx?$/.test(f));

test('no production file imports a development-only file, and every handler is still exported', () => {
  const kept = productionFiles(all);
  assert.ok(all.some((f) => DEV_ONLY.test(f)) && kept.length > 20 && kept.length < all.length);
  for (const f of kept) {
    const text = readFileSync(new URL(f, root), 'utf8');
    assert.doesNotMatch(f === 'src/index.js' ? stripIndex(text) : text, /(from|import\()\s*'[^']*\/(harness[^'/]*|devsite)\.js'/, f);
  }
  const index = stripIndex(readFileSync(new URL('src/index.js', root), 'utf8'));
  for (const fn of buildManifest({ harness: false }).modules.function) assert.match(index, new RegExp(`\\b${fn.handler.replace('index.', '')}\\b`), fn.handler);
});
