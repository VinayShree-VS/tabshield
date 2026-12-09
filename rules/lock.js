// Settings lock: a PIN protects settings from being changed (for example on a
// child's computer). Only a salted PBKDF2 hash of the PIN is stored.
// Pure apart from Web Crypto (available in Chrome and in Node 20+), unit-tested.
//
// Honest limit: anyone can still remove the extension at chrome://extensions,
// unless an administrator policy prevents it. This is a lock, not security.

export const PIN_MIN = 4;
export const PIN_MAX = 32;
export const UNLOCK_MS = 10 * 60000; // an unlock lasts 10 minutes
const ITERATIONS = 150000;

export function validatePin(pin) {
  const s = String(pin ?? '');
  if (s.length < PIN_MIN) return `Use at least ${PIN_MIN} characters.`;
  if (s.length > PIN_MAX) return `Use at most ${PIN_MAX} characters.`;
  return '';
}

const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

/** Returns { salt, hash, iterations } to store. */
export async function hashPin(pin, iterations = ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await derive(pin, salt, iterations);
  return { salt: toB64(salt), hash: toB64(bits), iterations };
}

export async function verifyPin(pin, lock) {
  if (!lock || !lock.hash || !lock.salt) return false;
  let bits;
  try {
    bits = new Uint8Array(await derive(pin, fromB64(lock.salt), lock.iterations || ITERATIONS));
  } catch {
    return false;
  }
  const want = fromB64(lock.hash);
  if (want.length !== bits.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ want[i]; // constant time
  return diff === 0;
}

/** After 5 wrong PINs, wait 30 s, doubling each further miss, up to 15 min. */
export function lockoutMs(failures) {
  if (failures < 5) return 0;
  return Math.min(30000 * 2 ** (failures - 5), 15 * 60000);
}

export function isValidLock(lock) {
  return !!lock && typeof lock.hash === 'string' && typeof lock.salt === 'string' && lock.hash.length > 10;
}

// ---- recovery code -----------------------------------------------------------------
// Shown once when a PIN is set, to write down. Entering it removes the PIN, so a
// forgotten PIN doesn't mean reinstalling. Only its hash is stored, like the PIN.

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_GROUPS = 3;
const CODE_GROUP_LEN = 4;

/** A random code like "K7QF-3MXP-9TBA" (about 59 bits). */
export function makeRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_GROUPS * CODE_GROUP_LEN));
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  const groups = [];
  for (let i = 0; i < CODE_GROUPS; i++) groups.push(chars.slice(i * CODE_GROUP_LEN, (i + 1) * CODE_GROUP_LEN).join(''));
  return groups.join('-');
}

/** What the user typed -> the form that is hashed ("k7qf 3mxp-9tba" -> "K7QF3MXP9TBA"). */
export function normalizeRecoveryCode(input) {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function isRecoveryCodeShaped(input) {
  return normalizeRecoveryCode(input).length === CODE_GROUPS * CODE_GROUP_LEN;
}
