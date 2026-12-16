// The generated manifest stays in step with the code's tool and entity tables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildManifest, toYaml } from '../tools/gen-manifest.mjs';
import { TOOLS } from '../src/services/tools.js';
import * as entry from '../src/index.js';

test('manifest.yml matches the generator output', () => {
  const onDisk = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const appId = onDisk.match(/^\s+id:\s*"?(ari:cloud:ecosystem::app\/[0-9a-f-]+)"?/m)?.[1];
  const production = onDisk.split('\n')[0].includes('--production');
  const confluenceTestData = onDisk.split('\n')[0].includes('--confluence-test-data');
  const body = onDisk.split('\n').slice(1).join('\n').trim();
  assert.equal(body, toYaml(buildManifest({ appId, harness: !production, confluenceTestData })).trim(), 'run node tools/gen-manifest.mjs');
});

test('every function handler is exported by src/index.js; every tool is exposed over MCP and to the agent', () => {
  const m = buildManifest({});
  for (const f of m.modules.function) assert.equal(typeof entry[f.handler.replace('index.', '')], 'function', f.handler);
  const mcp = m.modules['rovo:mcp'][0].tools;
  assert.deepEqual(mcp, TOOLS.map((t) => t.key));
  assert.ok(mcp.length <= 50);
  assert.deepEqual(m.modules['rovo:agent'][0].actions, mcp);
  assert.ok(m.modules['rovo:agent'][0].name.length <= 30);
  assert.ok(m.modules['rovo:mcp'][0].name.length <= 30);
  const keys = Object.values(m.modules).flat().map((x) => x.key);
  assert.equal(new Set(keys).size, keys.length, 'module keys unique');
  // The only write scope: Apply to Jira (as the user) and approval notification comments (as the app), §9.4.
  assert.deepEqual(m.permissions.scopes.filter((s) => /^(write|delete|manage):/.test(s)), ['write:jira-work']);
});

test('app.rovo metadata within documented limits; ignoreSelf only on Jira triggers', () => {
  const m = buildManifest({});
  const r = m.app.rovo;
  assert.ok(r.tag.length <= 8 && r.description.length <= 100 && r.keywords.join('').length <= 50);
  for (const t of m.modules.trigger) if (t.filter?.ignoreSelf) assert.ok(t.events.every((e) => e.startsWith('avi:jira:')));
});

test('production manifest has no web trigger and no harness function', () => {
  const m = buildManifest({ harness: false });
  assert.equal(m.modules.webtrigger, undefined);
  assert.ok(!m.modules.function.some((f) => f.key.startsWith('fn-harness')));
  assert.ok(!m.modules.consumer.some((c) => c.queue === 'impasse-harness'));
  const d = buildManifest({ harness: true });
  assert.equal(d.modules.webtrigger[0].response.type, 'static');
  // Confluence test-data write scopes exist only in a development harness build that asks for them.
  const writes = (x) => x.permissions.scopes.filter((s) => /^(write|delete|manage):/.test(s));
  assert.deepEqual(writes(buildManifest({ harness: false, confluenceTestData: true })), ['write:jira-work']);
  assert.deepEqual(writes(d), ['write:jira-work']);
  assert.deepEqual(writes(buildManifest({ harness: true, confluenceTestData: true })), ['write:jira-work', 'write:page:confluence']);
});

test('agent prompt requires an action result before any factual claim', async () => {
  const { readFileSync: r } = await import('node:fs');
  const p = r(new URL('../rovo/prompt.txt', import.meta.url), 'utf8');
  assert.match(p, /unless it came from an Impasse action result/);
  assert.match(p, /never say a plan holds unless an action returned/i);
});

test('no custom content security policy: the page stays Runs-on-Atlassian eligible', () => {
  const m = buildManifest({});
  assert.equal(m.permissions.content, undefined);
  assert.equal(m.permissions.external, undefined);
  assert.ok(m.resources.some((r) => r.key === 'main' && r.path === 'static/app/dist'));
});

test('the built page has no inline script or style (default CSP)', async () => {
  const { existsSync, readFileSync: r } = await import('node:fs');
  const p = new URL('../static/app/dist/index.html', import.meta.url);
  if (!existsSync(p)) return; // built before deploy; checked when present
  const html = r(p, 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, 'inline <script>');
  assert.doesNotMatch(html, /<style[\s>]/, 'inline <style>');
  assert.doesNotMatch(html, /\sstyle=/, 'style attribute');
});
