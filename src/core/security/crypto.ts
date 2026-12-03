import 'server-only';
import {
  createHash,
  createHmac,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  hkdfSync,
} from 'node:crypto';
import { env } from '@core/env';
import { networkOf, wideNetworkOf } from './ip';

/**
 * Cryptographic primitives. Node's `crypto` only — no hand-rolled algorithms,
 * no third-party crypto dependency.
 */

export function newId(prefix = ''): string {
  const id = randomUUID().replace(/-/g, '');
  return prefix ? `${prefix}_${id}` : id;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Short identifier of a value, for telling two values apart on the System
 * screen. Not for secrets: 32 bits of an unkeyed hash is enough to confirm a
 * guess offline, so a secret is reported by presence and length only.
 */
export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8);
}

/** Constant-time string comparison that does not leak length via early exit. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // Still burn a comparison so timing does not reveal the length mismatch.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/**
 * What a signature is for. Each purpose signs under its own key, so a value
 * signed for one can never pass for another, whatever its text: a form token
 * any visitor can obtain by opening a page says nothing about a CSRF token.
 */
export type SigningPurpose = 'csrf' | 'form-token';

let signingKeys: { secret: string; keys: Map<SigningPurpose, Buffer> } | null = null;

/**
 * The key for one signing purpose, derived from `SESSION_SECRET` with HKDF.
 * `info` is distinct from the sealing keys' (`seal:…`), so a signing key is
 * never a sealing key either. Cached per secret: tests change the secret.
 */
function signingKey(purpose: SigningPurpose): Buffer {
  const secret = env.SESSION_SECRET;
  if (!signingKeys || signingKeys.secret !== secret) signingKeys = { secret, keys: new Map() };
  let key = signingKeys.keys.get(purpose);
  if (!key) {
    key = Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.alloc(0), Buffer.from(`sign:${purpose}`), 32));
    signingKeys.keys.set(purpose, key);
  }
  return key;
}

/** HMAC-SHA256 of `payload` under the key of `purpose`, base64url. */
export function signFor(purpose: SigningPurpose, payload: string): string {
  return createHmac('sha256', signingKey(purpose)).update(payload).digest('base64url');
}

// ── Password hashing (scrypt) ───────────────────────────────────────────────

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, SCRYPT_PARAMS.keylen, SCRYPT_PARAMS);
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1]!, 'base64');
    const expected = Buffer.from(parts[2]!, 'base64');
    const actual = scryptSync(password.normalize('NFKC'), salt, expected.length, SCRYPT_PARAMS);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// ── Sealed values the browser carries but cannot read ───────────────────────

/**
 * A key for one purpose, derived from `SESSION_SECRET` — which every
 * deployment has — so sealing needs no extra configuration and a value sealed
 * for one purpose cannot be opened as another.
 */
function sealingKey(purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(env.SESSION_SECRET), Buffer.alloc(0), Buffer.from(`seal:${purpose}`), 32));
}

/**
 * AES-256-GCM, for a value handed to the browser and read back later — the
 * outcome of a form posted without JavaScript, say. The browser can neither
 * read nor alter it. Output: `s1.<iv>.<tag>.<ciphertext>`, all base64url.
 */
export function sealBytes(plain: Buffer, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealingKey(purpose), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return ['s1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

/** The bytes `sealBytes` sealed for this purpose, or null for anything else. */
export function openBytes(sealed: string, purpose: string): Buffer | null {
  const [version, ivPart, tagPart, dataPart] = (sealed ?? '').split('.');
  if (version !== 's1' || !ivPart || !tagPart || dataPart === undefined) return null;
  try {
    // The full 16-byte tag, always: without `authTagLength` Node accepts a
    // tag cut down to 4 bytes, and a forger then needs about 2^32 guesses
    // instead of 2^128.
    const tag = Buffer.from(tagPart, 'base64url');
    if (tag.length !== 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', sealingKey(purpose), Buffer.from(ivPart, 'base64url'), { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]);
  } catch {
    return null;
  }
}

/**
 * Truncate then hash a client IP. The stored value supports rate limiting and
 * abuse investigation without retaining an identifying address.
 *
 * Truncation is to the network — /24 for IPv4, /64 for IPv6 — computed from the
 * parsed address, so every spelling of one network hashes the same. Anything
 * that is not an address hashes to nothing rather than to itself.
 */
export function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const network = networkOf(ip);
  if (!network) return null;
  return createHmac('sha256', env.SESSION_SECRET).update(network).digest('hex').slice(0, 32);
}

/** Like `hashIp`, for the wider network (`wideNetworkOf`); null where there is none. */
export function hashWideNetwork(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const network = wideNetworkOf(ip);
  if (!network) return null;
  return createHmac('sha256', env.SESSION_SECRET).update(`wide:${network}`).digest('hex').slice(0, 32);
}
