// @ts-check
/**
 * Forge action functions (Rovo agent + rovo:mcp tools). One export per tool.
 * Identity: context.accountId only. payload.* is model-supplied input and is
 * never used for authorization (Forge action docs).
 */
import { runTool } from '../services/tools.js';
import { makeDeps, accountIdOf, log } from './deps.js';

/** @param {string} key */
const action = (key) => async (/** @type {any} */ payload, /** @type {any} */ context) => {
  const accountId = accountIdOf(context);
  const channel = payload?.context?.moduleKey ? 'rovo' : 'mcp';
  const { context: _platformCtx, ...input } = payload ?? {};
  const started = Date.now();
  const out = await runTool(makeDeps({ accountId, channel }), accountId, key, input);
  log({ event: 'action', tool: key, code: out.code, ms: Date.now() - started, hasAccount: !!accountId });
  return out;
};

export const listScopes = action('impasse-list-scopes');
export const scopeStatus = action('impasse-scope-status');
export const explain = action('impasse-explain');
export const resolutions = action('impasse-resolutions');
export const checkCommitment = action('impasse-check-commitment');
export const simulate = action('impasse-simulate');
export const verifyReceipt = action('impasse-verify-receipt');
export const inbox = action('impasse-inbox');
export const propose = action('impasse-propose');
export const approve = action('impasse-approve');
export const accept = action('impasse-accept');
