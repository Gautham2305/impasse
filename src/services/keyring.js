// @ts-check
/**
 * Per-installation receipt signing keys (blueprint §8, A6.6).
 *
 * Ed25519 via node:crypto (spike S9 confirms it in the Forge runtime; if it
 * fails, HMAC-SHA256 is used and receipts are verifiable only by this
 * installation; the UI and docs say so).
 *
 * Init and rotation are race-safe: the private key is stored as a secret under a
 * fresh kid FIRST, then the keyring record is CAS'd (notExists / version). The
 * loser deletes its orphan secret (best effort) and uses the winner's kid.
 */
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ulid } from '../domain/ids.js';
import { TxnConflictError, ImpasseError } from '../store/errors.js';

export const KEYRING_KEY = 'keyring';

/** @param {'Ed25519'|'HS256'} alg */
function newKey(alg) {
  if (alg === 'Ed25519') {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    return {
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      secret: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    };
  }
  return { publicKey: null, secret: randomBytes(32).toString('base64') };
}

/**
 * @param {any} store
 * @param {{now:number, alg?:'Ed25519'|'HS256'}} o
 * @returns {Promise<any>} the keyring
 */
export async function ensureKeyring(store, { now, alg = 'Ed25519' }) {
  const existing = await store.get('settings', KEYRING_KEY);
  if (existing) return existing;
  const kid = `k_${ulid(now)}`;
  const k = newKey(alg);
  await store.setSecret(`signing:${kid}`, k.secret);
  const ring = { version: 1, active: kid, keys: { [kid]: { alg, publicKey: k.publicKey, createdAt: now } } };
  try {
    await store.transact([{ op: 'set', entity: 'settings', key: KEYRING_KEY, value: ring, cond: [{ attr: 'version', op: 'notExists' }] }]);
    return ring;
  } catch (err) {
    if (!(err instanceof TxnConflictError)) throw err;
    await store.deleteSecret(`signing:${kid}`).catch(() => {});
    return store.get('settings', KEYRING_KEY);
  }
}

/** @param {any} store @param {{now:number, alg?:'Ed25519'|'HS256'}} o */
export async function rotateKey(store, { now, alg = 'Ed25519' }) {
  const ring = await ensureKeyring(store, { now, alg });
  const kid = `k_${ulid(now)}`;
  const k = newKey(alg);
  await store.setSecret(`signing:${kid}`, k.secret);
  const next = {
    version: ring.version + 1,
    active: kid,
    keys: { ...ring.keys, [ring.active]: { ...ring.keys[ring.active], retiredAt: now }, [kid]: { alg, publicKey: k.publicKey, createdAt: now } },
  };
  try {
    await store.transact([{ op: 'set', entity: 'settings', key: KEYRING_KEY, value: next, cond: [{ attr: 'version', op: 'equalTo', value: ring.version }] }]);
    return next;
  } catch (err) {
    if (!(err instanceof TxnConflictError)) throw err;
    await store.deleteSecret(`signing:${kid}`).catch(() => {});
    return store.get('settings', KEYRING_KEY);
  }
}

/**
 * Sign a content hash with the active key read in the same snapshot.
 * @param {any} store @param {string} contentHash
 * @returns {Promise<{kid:string, alg:string, signature:string}>}
 */
export async function signHash(store, contentHash, { now = Date.now() } = {}) {
  const ring = await ensureKeyring(store, { now });
  const kid = ring.active;
  const meta = ring.keys[kid];
  const secret = await store.getSecret(`signing:${kid}`);
  if (!secret) throw new ImpasseError('SIGNING_UNAVAILABLE', 'Signing key unavailable.');
  if (meta.alg === 'Ed25519') {
    const key = createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
    return { kid, alg: 'Ed25519', signature: sign(null, Buffer.from(contentHash, 'utf8'), key).toString('base64') };
  }
  return { kid, alg: 'HS256', signature: createHmac('sha256', Buffer.from(secret, 'base64')).update(contentHash).digest('base64') };
}

/**
 * Verify a signature against the keyring. Retired keys still verify; revoked keys are flagged.
 * @param {any} store @param {{kid:string, alg:string, signature:string, contentHash:string}} s
 * @returns {Promise<{ok:boolean, reason?:string}>}
 */
export async function verifySignature(store, { kid, alg, signature, contentHash }) {
  const ring = await store.get('settings', KEYRING_KEY);
  const meta = ring?.keys?.[kid];
  if (!meta || meta.alg !== alg) return { ok: false, reason: 'UNKNOWN_KEY' };
  if (meta.revokedAt) return { ok: false, reason: 'REVOKED_KEY' };
  if (alg === 'Ed25519') {
    const key = createPublicKey({ key: Buffer.from(meta.publicKey, 'base64'), format: 'der', type: 'spki' });
    const ok = verify(null, Buffer.from(contentHash, 'utf8'), key, Buffer.from(signature, 'base64'));
    return ok ? { ok } : { ok, reason: 'BAD_SIGNATURE' };
  }
  const secret = await store.getSecret(`signing:${kid}`);
  if (!secret) return { ok: false, reason: 'UNKNOWN_KEY' };
  const expected = createHmac('sha256', Buffer.from(secret, 'base64')).update(contentHash).digest();
  const given = Buffer.from(signature, 'base64');
  const ok = given.length === expected.length && timingSafeEqual(given, expected);
  return ok ? { ok } : { ok, reason: 'BAD_SIGNATURE' };
}

/** Public keys for the open verifier (no secrets). @param {any} store */
export async function publicKeys(store) {
  const ring = await store.get('settings', KEYRING_KEY);
  if (!ring) return [];
  return Object.entries(ring.keys)
    .filter(([, m]) => /** @type {any} */ (m).alg === 'Ed25519')
    .map(([kid, m]) => ({ kid, alg: 'Ed25519', publicKey: /** @type {any} */ (m).publicKey, active: kid === ring.active, retiredAt: /** @type {any} */ (m).retiredAt ?? null, revokedAt: /** @type {any} */ (m).revokedAt ?? null }));
}
