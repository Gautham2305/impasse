// @ts-check
/**
 * Live oracle backend: the products decide visibility, asked AS THE INVOKING
 * USER. It can only answer for that user; asking about anyone else fails
 * closed (there is no way to impersonate without admin rights, and we do not).
 */
import { asUserVisibleIssues, asUserBrowsableProjects } from '../adapters/jira.js';
import { asUserVisiblePages } from '../adapters/confluence.js';

/** @param {string} invoker @returns {import('./oracle.js').OracleBackend} */
export function liveBackend(invoker) {
  const only = (/** @type {string} */ p) => {
    if (p !== invoker) throw new Error('visibility can only be checked for the invoking user');
  };
  return {
    visibleIssues: async (p, ids) => (only(p), asUserVisibleIssues(ids)),
    visiblePages: async (p, ids) => (only(p), asUserVisiblePages(ids)),
    browsableProjects: async (p, keys) => (only(p), asUserBrowsableProjects(keys)),
  };
}
