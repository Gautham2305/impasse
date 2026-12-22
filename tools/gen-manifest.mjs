// Generates manifest.yml from the code's own tables (tools, entities) so they
// cannot drift. Preserves app.id from an existing manifest. Run: node tools/gen-manifest.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { TOOLS } from '../src/services/tools.js';
import { ENTITIES } from '../src/store/entities.js';

const HANDLER = {
  'impasse-list-scopes': 'listScopes', 'impasse-scope-status': 'scopeStatus', 'impasse-explain': 'explain',
  'impasse-resolutions': 'resolutions', 'impasse-check-commitment': 'checkCommitment', 'impasse-simulate': 'simulate',
  'impasse-verify-receipt': 'verifyReceipt', 'impasse-inbox': 'inbox', 'impasse-propose': 'propose',
  'impasse-approve': 'approve', 'impasse-accept': 'accept',
};

/** @param {{appId?:string, harness?:boolean, confluenceTestData?:boolean}} [o] */
export function buildManifest({ appId, harness = false, confluenceTestData = false } = {}) {
  // Confluence test-data scopes (live test L13 creates a labelled page as the app): development harness only.
  const testDataScopes = harness && confluenceTestData ? ['write:page:confluence', 'read:space:confluence'] : [];
  const fn = (key, handler, extra = {}) => ({ key, handler: `index.${handler}`, ...extra });
  return {
    modules: {
      action: TOOLS.map((t) => ({
        key: t.key,
        name: t.key.replace('impasse-', 'Impasse ').replace(/-/g, ' '),
        function: `fn-${HANDLER[t.key]}`,
        actionVerb: t.verb,
        description: t.description,
        ...(Object.keys(t.inputs).length ? { inputs: Object.fromEntries(Object.entries(t.inputs).map(([k, v]) => [k, { title: k, type: v.type, required: !!v.required, description: v.description }])) } : {}),
      })),
      'rovo:mcp': [{ key: 'impasse-mcp', name: 'Impasse', tools: TOOLS.map((t) => t.key) }],
      'rovo:agent': [{
        key: 'impasse-agent',
        name: 'Impasse',
        description: 'Checks whether commitments across Jira and Confluence can all hold, proves it, and negotiates the smallest way out.',
        icon: 'resource:main;mark.svg',
        prompt: 'resource:agent;prompt.txt',
        conversationStarters: ['What needs my approval?', 'List my Impasse scopes and whether each one holds', 'Explain why my scope is impossible and the smallest fix'],
        actions: TOOLS.map((t) => t.key),
        skills: ['commitment-preflight', 'negotiate-resolution'],
      }],
      'rovo:skill': [
        { key: 'commitment-preflight', source: { dir: 'skills/commitment-preflight' }, dependencies: { tools: ['impasse-check-commitment', 'impasse-list-scopes', 'impasse-scope-status', 'impasse-explain', 'impasse-resolutions', 'impasse-simulate'] } },
        { key: 'negotiate-resolution', source: { dir: 'skills/negotiate-resolution' }, dependencies: { tools: ['impasse-resolutions', 'impasse-simulate', 'impasse-propose', 'impasse-inbox', 'impasse-approve', 'impasse-accept', 'impasse-verify-receipt'] } },
      ],
      trigger: [
        {
          key: 'impasse-jira-events',
          function: 'fn-events',
          events: ['avi:jira:updated:issue', 'avi:jira:deleted:issue', 'avi:jira:created:issuelink', 'avi:jira:deleted:issuelink'],
          filter: { ignoreSelf: true },
        },
        // ignoreSelf is Jira-only (forge lint); the handler drops selfGenerated Confluence events itself.
        { key: 'impasse-confluence-events', function: 'fn-events', events: ['avi:confluence:updated:page', 'avi:confluence:restored:page'] },
      ],
      consumer: [
        { key: 'impasse-work-consumer', queue: 'impasse-work', function: 'fn-work' },
        ...(harness ? [{ key: 'impasse-harness-consumer', queue: 'impasse-harness', function: 'fn-harness-work' }] : []),
      ],
      scheduledTrigger: [{ key: 'impasse-sweep', function: 'fn-sweep', interval: 'hour' }],
      // Development-only spike harness: STATIC response (Runs-on-Atlassian safe), omitted with --production.
      ...(harness ? { webtrigger: [{
        key: 'impasse-dev-harness', function: 'fn-harness', urlFormat: 'v2',
        response: { type: 'static', outputs: [{ key: 'accepted', statusCode: 202, contentType: 'text/plain', body: 'accepted' }, { key: 'not-found', statusCode: 404, contentType: 'text/plain', body: 'Not found' }] },
      }] } : {}),
      // Main page: Custom UI, static CSS + design tokens only (no unsafe-inline; S5).
      'jira:globalPage': [{ key: 'impasse-home', resource: 'main', resolver: { function: 'fn-resolver' }, title: 'Impasse', icon: 'resource:main;mark.svg' }],
      // Small surfaces: UI Kit (native components).
      'jira:issuePanel': [{ key: 'impasse-issue-panel', resource: 'issue-panel', render: 'native', resolver: { function: 'fn-resolver' }, title: 'Commitments', icon: 'resource:main;mark.svg' }],
      'jira:adminPage': [{ key: 'impasse-admin', resource: 'admin', render: 'native', resolver: { function: 'fn-resolver' }, title: 'Impasse' }],
      macro: [{ key: 'impasse-commitment', resource: 'macro', render: 'native', resolver: { function: 'fn-resolver' }, title: 'Impasse commitment', icon: 'resource:main;mark.svg', description: 'State a commitment so Impasse can check it against everyone else\'s.', category: 'data-and-charts', config: true }],
      function: [
        ...Object.values(HANDLER).map((h) => fn(`fn-${h}`, h)),
        fn('fn-resolver', 'resolver'),
        fn('fn-events', 'onProductEvent'),
        fn('fn-work', 'onWork', { timeoutSeconds: 300 }),
        fn('fn-sweep', 'onSweep', { timeoutSeconds: 300 }),
        ...(harness ? [fn('fn-harness', 'devHarness'), fn('fn-harness-work', 'devHarnessWork', { timeoutSeconds: 300 })] : []),
      ],
    },
    resources: [
      { key: 'agent', path: 'rovo' },
      { key: 'main', path: 'static/app/dist' },
      { key: 'issue-panel', path: 'src/frontend/issue-panel.jsx' },
      { key: 'admin', path: 'src/frontend/admin.jsx' },
      { key: 'macro', path: 'src/frontend/macro.jsx' },
    ],
    permissions: { scopes: ['read:jira-work', 'write:jira-work', 'read:page:confluence', 'read:confluence-content.summary', 'storage:app', 'report:personal-data', ...testDataScopes] },
    app: {
      ...(appId ? { id: appId } : {}),
      // One installation, one storage and one ledger across both products.
      compatibility: { jira: { required: true }, confluence: { required: false } },
      rovo: { tag: 'impasse', description: 'Prove whether Jira and Confluence commitments can all hold; negotiate a way out.', keywords: ['commitments', 'feasibility', 'deadlines', 'negotiation'] },
      runtime: { name: 'nodejs24.x', memoryMB: 512, architecture: 'arm64' },
      storage: {
        entities: Object.entries(ENTITIES).map(([name, def]) => ({
          name,
          attributes: { ...Object.fromEntries(Object.entries(def.attrs).map(([a, t]) => [a, { type: t }])), d: { type: 'any' } },
          ...(def.indexes.length ? { indexes: def.indexes } : {}),
        })),
      },
    },
  };
}

/** Minimal YAML emitter: maps, sequences, strings (JSON-quoted), numbers, booleans. */
export function toYaml(v, indent = 0) {
  const pad = ' '.repeat(indent);
  const scalar = (x) => (typeof x === 'string' ? JSON.stringify(x) : String(x));
  if (Array.isArray(v)) {
    return v.map((item) => {
      if (item !== null && typeof item === 'object') {
        const body = toYaml(item, indent + 2).replace(/^\s+/, '');
        return `${pad}- ${body}`;
      }
      return `${pad}- ${scalar(item)}`;
    }).join('\n');
  }
  return Object.entries(v).map(([k, x]) => {
    if (x !== null && typeof x === 'object') {
      if (Array.isArray(x) && x.length === 0) return `${pad}${k}: []`;
      if (!Array.isArray(x) && Object.keys(x).length === 0) return `${pad}${k}: {}`;
      return `${pad}${k}:\n${toYaml(x, indent + 2)}`;
    }
    return `${pad}${k}: ${scalar(x)}`;
  }).join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('gen-manifest.mjs')) {
  const prev = existsSync('manifest.yml') ? readFileSync('manifest.yml', 'utf8') : '';
  const appId = prev.match(/^\s+id:\s*"?(ari:cloud:ecosystem::app\/[0-9a-f-]+)"?/m)?.[1];
  const production = process.argv.includes('--production');
  const confluenceTestData = !production && process.argv.includes('--confluence-test-data');
  const flags = `${production ? ' --production' : ''}${confluenceTestData ? ' --confluence-test-data' : ''}`;
  writeFileSync('manifest.yml', `# Generated by tools/gen-manifest.mjs${flags} — edit the generator, not this file.\n${toYaml(buildManifest({ appId, harness: !production, confluenceTestData }))}\n`);
  console.log(`manifest.yml written (${production ? 'production: no harness' : 'development: includes dev harness'})${appId ? '' : ' (no app.id yet)'}`);
}
