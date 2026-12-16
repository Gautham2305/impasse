export function randomBytes(n) { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b; }
export function createHash() { throw new Error('Hashing is server-side only.'); }
