// @ts-check
/**
 * Canonical "Atlas launch" scenario (blueprint §0 / §4.7).
 *
 *   Engineering starts Jan 8 and takes 12 days       → done ≥ Wed, Jan 20
 *   Legal needs ≥ 10 days after Engineering           → approval ≥ Sat, Jan 30
 *   Marketing needs 7 days after Legal approval       → ready ≥ Sat, Feb 6
 *   Launch cannot precede Marketing ready
 *   Sales promised launch by Mon, Feb 1               → impossible by 5 days
 *
 * The Docs branch (Docs ready ≤ Jan 28, 5 days after Engineering) has 3 days
 * of slack; the two-agent race in the demo spends it twice.
 *
 * Issue ids are numeric (stable across key moves); keys are for display only.
 */

/** @type {{id:string, key:string, summary:string, lane:string}[]} */
export const ATLAS_ISSUES = [
  { id: '10101', key: 'PLAT-101', summary: 'Engineering complete', lane: 'Engineering' },
  { id: '10107', key: 'LEGAL-7', summary: 'Legal approval', lane: 'Legal' },
  { id: '10103', key: 'MKT-3', summary: 'Marketing launch prep', lane: 'Marketing' },
  { id: '10188', key: 'SALES-88', summary: 'Launch', lane: 'Sales' },
  { id: '10112', key: 'DOCS-12', summary: 'Docs ready', lane: 'Docs' },
];

/** @returns {import('../domain/model.js').EventDef[]} */
export function atlasEvents() {
  return ATLAS_ISSUES.flatMap((i) => [
    { id: `e:${i.id}:s`, label: `${i.summary} starts`, kind: /** @type {const} */ ('start'), task: i.id, lane: i.lane },
    { id: `e:${i.id}:f`, label: i.summary, kind: /** @type {const} */ ('finish'), task: i.id, lane: i.lane },
  ]);
}

const owner = (/** @type {string} */ team) => ({ accountId: `sample-${team.toLowerCase()}`, name: `${team} owner`, team });

/** @returns {import('../domain/model.js').Commitment[]} */
export function atlasCommitments() {
  return [
    {
      id: 'j:10101:start', kind: 'RELEASE', subject: { event: 'e:10101:s' }, value: '2027-01-08', strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Engineering'), source: { type: 'jira-field', ref: 'PLAT-101', label: 'PLAT-101 · Start date', version: 'sample' },
    },
    {
      id: 'j:10101:est', kind: 'DURATION', subject: { task: '10101' }, value: 12, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Engineering'), source: { type: 'jira-field', ref: 'PLAT-101', label: 'PLAT-101 · Original estimate (12d)', version: 'sample' },
    },
    {
      id: 'c:sample-legal:policy', kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10107:f' }, value: 10, strength: 'NEGOTIABLE', flex: 3, cost: 1, status: 'CONFIRMED',
      owner: owner('Legal'),
      source: { type: 'confluence-macro', ref: 'Legal review policy', label: 'Legal review policy · v4', version: 4, quote: 'Reviews require a minimum of ten calendar days after engineering completion.' },
    },
    {
      id: 'jl:sample-1', kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10107:s' }, value: 0, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Legal'), source: { type: 'jira-link', ref: 'PLAT-101 blocks LEGAL-7', label: 'PLAT-101 blocks LEGAL-7', version: 'sample' },
    },
    {
      id: 'jl:sample-2', kind: 'PRECEDENCE', subject: { from: 'e:10107:f', to: 'e:10103:s' }, value: 0, strength: 'NEGOTIABLE', flex: 4, cost: 1, status: 'CONFIRMED',
      owner: owner('Marketing'), source: { type: 'jira-link', ref: 'LEGAL-7 blocks MKT-3', label: 'LEGAL-7 blocks MKT-3 · overlap up to 4 days', version: 'sample' },
    },
    {
      id: 'j:10103:est', kind: 'DURATION', subject: { task: '10103' }, value: 7, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Marketing'), source: { type: 'jira-field', ref: 'MKT-3', label: 'MKT-3 · Original estimate (7d)', version: 'sample' },
    },
    {
      id: 'jl:sample-3', kind: 'PRECEDENCE', subject: { from: 'e:10103:f', to: 'e:10188:s' }, value: 0, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Sales'), source: { type: 'jira-link', ref: 'MKT-3 blocks SALES-88', label: 'MKT-3 blocks SALES-88', version: 'sample' },
    },
    {
      id: 'j:10188:due', kind: 'DEADLINE', subject: { event: 'e:10188:f' }, value: '2027-02-01', strength: 'NEGOTIABLE', flex: 7, cost: 3, promise: true, status: 'CONFIRMED',
      owner: owner('Sales'), source: { type: 'jira-field', ref: 'SALES-88', label: 'SALES-88 · Due date', version: 'sample' },
    },
    {
      id: 'jl:sample-4', kind: 'PRECEDENCE', subject: { from: 'e:10101:f', to: 'e:10112:s' }, value: 0, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Docs'), source: { type: 'jira-link', ref: 'PLAT-101 blocks DOCS-12', label: 'PLAT-101 blocks DOCS-12', version: 'sample' },
    },
    {
      id: 'j:10112:est', kind: 'DURATION', subject: { task: '10112' }, value: 5, strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Docs'), source: { type: 'jira-field', ref: 'DOCS-12', label: 'DOCS-12 · Original estimate (5d)', version: 'sample' },
    },
    {
      id: 'j:10112:due', kind: 'DEADLINE', subject: { event: 'e:10112:f' }, value: '2027-01-28', strength: 'HARD', status: 'CONFIRMED',
      owner: owner('Docs'), source: { type: 'jira-field', ref: 'DOCS-12', label: 'DOCS-12 · Due date', version: 'sample' },
    },
  ];
}

/** @returns {{events: import('../domain/model.js').EventDef[], commitments: import('../domain/model.js').Commitment[]}} */
export function atlasModel() {
  return { events: atlasEvents(), commitments: atlasCommitments() };
}
