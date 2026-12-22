#!/usr/bin/env node
/**
 * Build the production source tree in .production/ (gitignored). Deploys nothing.
 *
 *   node tools/prepare-production.mjs
 *
 * The development harness and its test-data adapter need Confluence write scopes that
 * production must not request, and `forge lint` (run by every deploy) scans all of src, so
 * a production deploy from the repository root is refused. This tree is the committed code
 * without them, with the production manifest. The repository itself is not changed.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildManifest, toYaml } from './gen-manifest.mjs';

export const DEV_ONLY = /^src\/(handlers\/harness[^/]*|adapters\/devsite)\.js$/;
const HARNESS_EXPORT = /^export \{[^}]*\} from '\.\/handlers\/harness\.js';\r?\n/m;

/** src/index.js without the harness entry points. @param {string} source */
export function stripIndex(source) {
  if (!HARNESS_EXPORT.test(source)) throw new Error('src/index.js: harness export not found; update prepare-production.mjs');
  return source.replace(HARNESS_EXPORT, '');
}

/** Tracked files the deployed app needs. @param {string[]} tracked */
export const productionFiles = (tracked) =>
  tracked.filter((f) => /^(src|rovo|skills)\//.test(f) || f === 'package.json' || f === 'package-lock.json').filter((f) => !DEV_ONLY.test(f));

if (process.argv[1] && process.argv[1].endsWith('prepare-production.mjs')) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const out = join(root, '.production');
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  if (git('status', '--porcelain').trim()) throw new Error('Commit or stash changes first: production is built from committed code.');
  if (!existsSync(join(root, 'static/app/dist/index.html'))) throw new Error('Build the UI first: npm --prefix static/app run build');
  const appId = readFileSync(join(root, 'manifest.yml'), 'utf8').match(/^\s+id:\s*"?(ari:cloud:ecosystem::app\/[0-9a-f-]+)"?/m)?.[1];
  if (!appId) throw new Error('manifest.yml has no app id.');
  rmSync(out, { recursive: true, force: true });
  for (const f of productionFiles(git('ls-files').split('\n').filter(Boolean))) {
    mkdirSync(dirname(join(out, f)), { recursive: true });
    cpSync(join(root, f), join(out, f));
  }
  writeFileSync(join(out, 'src/index.js'), stripIndex(readFileSync(join(out, 'src/index.js'), 'utf8')));
  cpSync(join(root, 'static/app/dist'), join(out, 'static/app/dist'), { recursive: true });
  const m = `# Production manifest, written by tools/prepare-production.mjs.\n${toYaml(buildManifest({ appId, harness: false }))}\n`;
  writeFileSync(join(out, 'manifest.yml'), m);
  const left = readdirSync(join(out, 'src'), { recursive: true }).map(String).filter((f) => /harness|devsite/.test(f));
  if (left.length || /harness|webtrigger/i.test(m)) throw new Error(`Test code left in the production tree: ${left.join(', ') || 'manifest'}`);
  console.log(`.production ready from ${git('rev-parse', '--short', 'HEAD').trim()}: no harness, no test scopes. Nothing deployed.`);
}
