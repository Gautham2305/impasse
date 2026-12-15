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

export function buildManifest({ appId, ui = [] } = {}) {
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
        prompt: 'resource:agent;prompt.txt',
        conversationStarters: ['Can we promise Feb 3 for SALES-88?', 'Why is the Atlas launch impossible?', 'What needs my approval?'],
        actions: TOOLS.map((t) => t.key),
      }],
      trigger: [
        {
          key: 'impasse-jira-events',
          function: 'fn-events',
          events: ['avi:jira:updated:issue', 'avi:jira:deleted:issue', 'avi:jira:created:issuelink', 'avi:jira:deleted:issuelink'],
          filter: { ignoreSelf: true },
        },
        // ignoreSelf is Jira-only (forge lint); the handler drops selfGenerated Confluence events itself.
        { key: 'impasse-confluence-events', function: 'fn-events', events: ['avi:confluence:updated:page'] },
      ],
      consumer: [{ key: 'impasse-work-consumer', queue: 'impasse-work', function: 'fn-work' }],
      scheduledTrigger: [{ key: 'impasse-sweep', function: 'fn-sweep', interval: 'hour' }],
      ...Object.fromEntries(ui.map((u) => [u.type, u.entries])),
      function: [
        ...Object.values(HANDLER).map((h) => fn(`fn-${h}`, h)),
        fn('fn-resolver', 'resolver'),
        fn('fn-events', 'onProductEvent'),
        fn('fn-work', 'onWork', { timeoutSeconds: 300 }),
        fn('fn-sweep', 'onSweep', { timeoutSeconds: 300 }),
      ],
    },
    resources: [{ key: 'agent', path: 'rovo' }],
    permissions: { scopes: ['read:jira-work', 'read:page:confluence', 'read:confluence-content.summary', 'storage:app'] },
    app: {
      ...(appId ? { id: appId } : {}),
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
  const ui = existsSync('tools/manifest-ui.mjs') ? (await import('./manifest-ui.mjs')).UI_MODULES : [];
  writeFileSync('manifest.yml', `# Generated by tools/gen-manifest.mjs — edit the generator, not this file.\n${toYaml(buildManifest({ appId, ui }))}\n`);
  console.log(`manifest.yml written${appId ? '' : ' (no app.id yet: run forge register)'}`);
}
