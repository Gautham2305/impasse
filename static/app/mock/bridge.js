// Stand-in for @forge/bridge in the local UI preview only (vite.mock.config.js).
import fixtures from './fixtures.json';

const later = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 120));
const fail = (summary) => ({ ok: false, code: 'PREVIEW', summary });
const extra = {
  'impasse-approve': { ok: true, code: 'OK', summary: 'Accepted. A receipt was issued.', data: { receiptId: 'preview' } },
  'unreadable-commitments': { ok: true, data: [{ cid: 'j:10112:due', kind: 'DEADLINE' }] },
  'release-source': { ok: true, data: {} },
  'discover-preview': { ok: true, data: { counts: { issues: 12, commitments: 9, needConfirmation: 2 } } },
  'apply-to-jira': fail('Preview only: nothing is written to Jira.'),
};

export const invoke = (name) => later(fixtures[name] ?? extra[name] ?? fail('Preview only: this action needs the real app.'));
export const view = { theme: { enable: async () => {} } };
