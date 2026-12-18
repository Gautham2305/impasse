// @ts-check
/**
 * Visibility oracle V(principal, anchors) (blueprint §6.2, A4).
 *
 * Anchors are 'i:<issueId>' (Jira issue) and 'p:<pageId>' (Confluence page).
 * The live implementation asks the products AS THE USER (JQL `id in (…)`,
 * Confluence v2 page reads), so Jira project permissions, issue security and
 * Confluence restrictions are enforced by the products themselves.
 *
 * Any error is "not visible" (fail closed), except missing user consent, which is
 * thrown: answering "nothing" would hide the only thing the user can do about it.
 * Results are memoized per request only; never persisted.
 *
 * @typedef {{
 *   visibleIssues: (principal: string, ids: string[]) => Promise<Set<string>>,
 *   visiblePages: (principal: string, ids: string[]) => Promise<Set<string>>,
 *   browsableProjects: (principal: string, keys: string[]) => Promise<Set<string>>,
 * }} OracleBackend
 */

/** @param {string|null|undefined} src @returns {string[]} */
export const anchorsOf = (src) => (src ? src.split(',').filter(Boolean) : []);

/** The user has not allowed the app to act for them (Forge asUser). @param {any} err */
export const needsConsent = (err) => err?.name === 'NEEDS_AUTHENTICATION_ERR';

/** @param {OracleBackend} backend */
export function createOracle(backend) {
  /** @type {Map<string, Map<string, boolean>>} */
  const memo = new Map();
  let errors = 0;

  /** @param {string} principal @param {string[]} anchors @returns {Promise<Set<string>>} */
  async function visible(principal, anchors) {
    if (!principal) return new Set();
    let m = memo.get(principal);
    if (!m) memo.set(principal, (m = new Map()));
    const todo = [...new Set(anchors)].filter((a) => !m.has(a));
    const issues = todo.filter((a) => a.startsWith('i:')).map((a) => a.slice(2));
    const pages = todo.filter((a) => a.startsWith('p:')).map((a) => a.slice(2));
    for (const a of todo) if (!a.startsWith('i:') && !a.startsWith('p:')) m.set(a, false);
    const run = async (/** @type {string[]} */ ids, /** @type {(p:string, ids:string[])=>Promise<Set<string>>} */ fn, /** @type {string} */ prefix, /** @type {number} */ size) => {
      for (let i = 0; i < ids.length; i += size) {
        const chunk = ids.slice(i, i + size);
        let ok = new Set();
        try {
          ok = await fn(principal, chunk);
        } catch (err) {
          if (needsConsent(err)) throw err;
          errors++;
        }
        for (const id of chunk) /** @type {Map<string, boolean>} */ (m).set(prefix + id, ok.has(id));
      }
    };
    await Promise.all([run(issues, backend.visibleIssues, 'i:', 100), run(pages, backend.visiblePages, 'p:', 250)]);
    return new Set(anchors.filter((a) => m.get(a) === true));
  }

  /** @param {string} principal @param {string[]} keys */
  async function projects(principal, keys) {
    try {
      return await backend.browsableProjects(principal, keys);
    } catch (err) {
      if (needsConsent(err)) throw err;
      errors++;
      return new Set();
    }
  }

  return {
    visible,
    projects,
    /** number of backend failures seen in this request (mutations fail closed on > 0) */
    get errors() {
      return errors;
    },
  };
}

/** Test/sample backend: a principal sees everything except listed anchors. @param {Record<string, Set<string>>} hidden */
export function staticBackend(hidden = {}, { failFor = new Set() } = {}) {
  /** @param {string} prefix */
  const make = (prefix) => async (/** @type {string} */ principal, /** @type {string[]} */ ids) => {
    if (failFor.has(principal)) throw new Error('backend unavailable');
    const h = hidden[principal] ?? new Set();
    return new Set(ids.filter((id) => !h.has(prefix + id)));
  };
  return {
    visibleIssues: make('i:'),
    visiblePages: make('p:'),
    browsableProjects: async (/** @type {string} */ principal, /** @type {string[]} */ keys) => {
      if (failFor.has(principal)) throw new Error('backend unavailable');
      const h = hidden[principal] ?? new Set();
      return new Set(keys.filter((k) => !h.has(`proj:${k}`)));
    },
  };
}
