// @ts-check
/** Per-invocation wiring of services to live Forge adapters. */
import { Queue } from '@forge/events';
import { createForgeStore } from '../store/forge.js';
import { createOracle } from '../authz/oracle.js';
import { liveBackend } from '../authz/live.js';
import { asUserResolveKeys, asUserSearch, asUserDateFields, asUserIsAdmin, asUserFindProjects, asUserFindIssues, asUserIssueByKey } from '../adapters/jira.js';
import { asUserReadPages, asUserPagesTitled, asUserRecentPages, asUserPageTitles } from '../adapters/confluence.js';
import { refreshSources } from '../services/fingerprint.js';

/** Structured logs: ids and codes only (no bodies, quotes, tokens or emails). @param {Record<string, unknown>} o */
export const log = (o) => console.log(JSON.stringify({ app: 'impasse', ...o }));

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Hand a stored job to the work queue (the sweep re-pushes anything lost). @param {string} key */
const push = async (key) => {
  await new Queue({ key: 'impasse-work' }).push({ body: { key } });
};

/** @param {{accountId?: string|null, channel: string}} o */
export function makeDeps({ accountId, channel }) {
  const store = createForgeStore({ log });
  const base = { store, now: () => Date.now(), sleep, log, channel, push };
  return {
    ...base,
    oracle: createOracle(liveBackend(accountId ?? '')),
    resolveIssueKeys: asUserResolveKeys,
    jira: { asUserSearch, asUserDateFields },
    confluence: { asUserReadPages },
    isAdmin: asUserIsAdmin,
    // Read-only, as the user: source pickers for guided analysis creation.
    pickers: { findProjects: asUserFindProjects, findIssues: asUserFindIssues, issueByKey: asUserIssueByKey, pagesTitled: asUserPagesTitled, recentPages: asUserRecentPages, pageTitles: asUserPageTitles },
    refreshSources: async (/** @type {string[]} */ cids) => {
      return refreshSources(base, cids);
    },
  };
}

/**
 * The invoking account, from the platform context only (never from inputs).
 * Actions receive (payload, context); resolvers receive req.context.
 * @param {any} context
 */
export function accountIdOf(context) {
  const id = context?.accountId ?? context?.principal?.accountId ?? null;
  return typeof id === 'string' && id.length > 0 ? id : null;
}
