// Password hashing helpers. Uses Node's built-in crypto (scrypt) so no new
// npm dependency is required — just this file plus the two edits in
// lib/mongodb.js and app/api/[[...path]]/route.js.
import crypto from 'crypto';

const KEY_LEN = 64;

// Returns a string of the form "salt:hash" — safe to store in a single TEXT column.
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, KEY_LEN).toString('hex');
  return `${salt}:${hash}`;
}

// Compares a plaintext password against a stored "salt:hash" string.
export function verifyPassword(password, stored) {
  if (!password || !stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  try {
    const hashBuf = Buffer.from(hash, 'hex');
    const testBuf = crypto.scryptSync(String(password), salt, KEY_LEN);
    if (hashBuf.length !== testBuf.length) return false;
    return crypto.timingSafeEqual(hashBuf, testBuf);
  } catch {
    return false;
  }
}
