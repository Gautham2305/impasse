// Stand-in for @forge/bridge in the local UI preview only (vite.mock.config.js).
import fixtures from './fixtures.json';
import light from '../../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-light-brand-refresh.js';
import dark from '../../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-dark-brand-refresh.js';
import typography from '../../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-typography-refreshed.js';
import spacing from '../../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-spacing.js';
import shape from '../../../node_modules/@atlaskit/tokens/dist/esm/artifacts/themes/atlassian-shape.js';

const later = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 120));
const fail = (summary) => ({ ok: false, code: 'PREVIEW', summary });
const extra = {
  'impasse-approve': { ok: true, code: 'OK', summary: 'Accepted. A receipt was issued.', data: { receiptId: 'preview' } },
  'unreadable-commitments': { ok: true, data: [{ cid: 'j:10112:due', kind: 'DEADLINE' }] },
  'release-source': { ok: true, data: {} },
  // Shapes follow the real resolvers; the values are made up for the preview.
  'discover-preview': { ok: true, data: { projects: ['PLAT', 'MKT'], invalid: [], attention: [{ quote: 'Legal review usually takes about two weeks.', pageId: '98305' }],
    counts: { issues: 12, commitments: 9, needConfirmation: 2, couldNotRead: 0, notDoneAsOf: 4, asOf: '2026-12-20', asOfBasis: 'UTC+05:30', truncated: false, maxIssues: 200, capacityUsedPct: 3, capacityAfterPct: 5, fits: true } } },
  'create-scope': { ok: true, data: { scopeId: 'scope:atlas' } },
  'find-projects': { ok: true, data: [{ key: 'PLAT', name: 'Platform' }, { key: 'MKT', name: 'Marketing' }, { key: 'LEGAL', name: 'Legal' }, { key: 'SALES', name: 'Sales' }] },
  'find-issues': { ok: true, data: [{ key: 'PLAT-101', summary: 'Engineering complete' }, { key: 'LEGAL-7', summary: 'Legal approval' }, { key: 'MKT-3', summary: 'Marketing launch prep' }] },
  'find-pages': { ok: true, data: { available: true, pages: [{ id: '98305', title: 'Atlas launch plan', spaceId: '1' }, { id: '98306', title: 'Legal review policy', spaceId: '1' }] } },
  'page-titles': { ok: true, data: [{ id: '98305', title: 'Atlas launch plan', spaceId: '1' }] },
  'propose-relax': fail('Preview only: proposals need the real app.'),
  'apply-to-jira': fail('Preview only: nothing is written to Jira.'),
};

// Search answers depend on the text, slowly enough to see the pending state; "fail" shows the error state.
const search = {
  'find-issues': (q) => extra['find-issues'].data.filter((i) => `${i.key} ${i.summary}`.toLowerCase().includes(q)),
  'find-projects': (q) => extra['find-projects'].data.filter((p) => `${p.key} ${p.name}`.toLowerCase().includes(q)),
};
export const invoke = (name, payload = {}) => {
  const q = String(payload.query ?? '').toLowerCase();
  if (name in search) return new Promise((r) => setTimeout(() => r(q === 'fail' ? fail('Jira didn’t answer this search. Try again.') : { ok: true, data: search[name](q) }), 600));
  return later(fixtures[name] ?? extra[name] ?? fail('Preview only: this action needs the real app.'));
};
// The real Atlassian theme CSS (light, dark, typography, spacing, shape), as Forge's
// view.theme.enable() would load it. Pick a mode with ?theme=dark (default light).
const THEME_CSS = [light, dark, typography, spacing, shape].join('\n');
export const view = {
  getContext: async () => ({ timezone: 'Asia/Kolkata' }),
  theme: {
    enable: async () => {
      const style = document.createElement('style');
      style.textContent = THEME_CSS;
      document.head.appendChild(style);
      const mode = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
      const html = document.documentElement;
      html.setAttribute('data-color-mode', mode);
      html.setAttribute('data-theme', 'dark:dark light:light spacing:spacing typography:typography-refreshed shape:shape');
    },
  },
};
