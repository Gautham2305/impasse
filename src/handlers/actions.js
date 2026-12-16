// @ts-check
/**
 * Forge action functions (Rovo agent + rovo:mcp tools). One export per tool.
 * Identity: context.accountId only. payload.* is model-supplied input and is
 * never used for authorization (Forge action docs).
 */
import { runTool } from '../services/tools.js';
import { makeDeps, accountIdOf, log } from './deps.js';
import { asUserProbeStatus } from '../adapters/jira.js';

/**
 * Label only (receipts' acceptedBy.channel); never used for authorization.
 * Measured 2026-12-16 (docs/evidence/s2-*.jsonl): both Rovo chat and external MCP
 * calls carry context.moduleKey; only Rovo chat carries context.agentId.
 * @param {any} payload
 */
export const channelOf = (payload) => (payload?.context?.agentId ? 'rovo' : 'mcp');

/** @param {string} key */
const action = (key) => async (/** @type {any} */ payload, /** @type {any} */ context) => {
  const accountId = accountIdOf(context);
  const channel = channelOf(payload);
  const { context: _platformCtx, ...input } = payload ?? {};
  const started = Date.now();
  const out = await runTool(makeDeps({ accountId, channel }), accountId, key, input);
  log({ event: 'action', tool: key, code: out.code, ms: Date.now() - started, hasAccount: !!accountId });
  if (process.env.IMPASSE_DEV_HARNESS === '1') {
    // S2 evidence (development only): key NAMES and status codes, never values.
    log({
      event: 's2_probe', tool: key, channel, hasAccount: !!accountId,
      contextKeys: Object.keys(context ?? {}).sort(), principalKeys: Object.keys(context?.principal ?? {}).sort(),
      payloadContextKeys: Object.keys(payload?.context ?? {}).sort(), asUserStatus: await asUserProbeStatus(),
      // Which product installation served the call (each has its own storage). No ids.
      installProduct: String(context?.installContext ?? '').split('::')[0],
      installationId: String(context?.installation?.ari?.installationId ?? context?.installation ?? '').split('/').pop(),
    });
  }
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
