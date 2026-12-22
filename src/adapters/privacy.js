// @ts-check
/** Atlassian's personal data reporting API, called as the app (scope report:personal-data). */
import * as forge from '@forge/api';

/**
 * @param {{accountId:string, updatedAt:string}[]} accounts the helper sends them in requests of 90
 * @returns {Promise<{accountId:string, status:'closed'|'updated'}[]>}
 */
export async function reportPersonalData(accounts) {
  try {
    return await /** @type {any} */ (forge).privacy.reportPersonalData(accounts);
  } catch (err) {
    // The helper rejects with the raw response: keep only its status.
    const status = /** @type {any} */ (err)?.status;
    throw Object.assign(new Error('personal data report failed'), { code: status ? `REPORT_${status}` : 'REPORT_FAILED' });
  }
}
