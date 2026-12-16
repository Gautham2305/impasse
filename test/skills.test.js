import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildManifest } from '../tools/gen-manifest.mjs';
import { TOOLS } from '../src/services/tools.js';

const front = (p) => {
  const m = readFileSync(p, 'utf8').match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, `${p} has frontmatter`);
  return Object.fromEntries(m[1].split('\n').filter((l) => /^[a-z-]+:/.test(l)).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
};

test('Rovo skills follow the rovo:skill rules and reference only real actions', () => {
  const m = buildManifest({ appId: 'ari:cloud:ecosystem::app/x' });
  const actions = new Set(TOOLS.map((t) => t.key));
  assert.deepEqual(m.modules['rovo:agent'][0].skills, m.modules['rovo:skill'].map((s) => s.key));
  for (const s of m.modules['rovo:skill']) {
    const f = front(`${s.source.dir}/SKILL.md`);
    assert.equal(f.name, s.source.dir.split('/').pop(), 'name matches directory');
    assert.match(f.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(f.name.length <= 55);
    assert.ok(f.description.length >= 50 && f.description.length <= 1024);
    const allowed = new Set(f['allowed-tools'].split(/\s+/));
    for (const t of s.dependencies.tools) {
      assert.ok(actions.has(t), `${t} is an action`);
      assert.ok(allowed.has(t), `${t} listed in allowed-tools`);
    }
  }
});

test('open agent skill names the real MCP endpoint for this app', () => {
  const f = front('agent-skills/impasse/SKILL.md');
  assert.equal(f.name, 'impasse');
  const body = readFileSync('agent-skills/impasse/SKILL.md', 'utf8');
  const appId = readFileSync('manifest.yml', 'utf8').match(/ari:cloud:ecosystem::app\/([0-9a-f-]{36})/)[1];
  assert.ok(body.includes(`https://mcp.atlassian.com/forge/${appId}`));
  for (const t of body.match(/impasse-[a-z-]+/g).filter((x) => x.startsWith('impasse-') && x !== 'impasse-app')) assert.ok(TOOLS.some((x) => x.key === t), `${t} exists`);
});
