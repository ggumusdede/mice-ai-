import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { blindIndexInputs, type BlindIndexInput } from '@mice/domain';

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

function scrypt(pw: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(pw, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Not a scrypt hash → verifyPassword() always fails; marks "invited, password not set yet" (services/invites.ts). */
export const PENDING_PASSWORD_HASH = '!invite-pending';

/** Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 32-byte random token (base64url). The plain value is only returned once / put into an outgoing message; only its SHA-256 is stored. */
export function newPublicToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

// ------------------------------------------------------------------ v0.6 K-1 customer contact data (docs/12 K-1)
/** pgcrypto options for customer contact fields: the passphrase is a derived 256-bit key, so the iterated S2K of the default
 *  mode (≈ 0,35 ms per call) buys nothing — salted S2K keeps lists of thousands of customers fast. */
export const CONTACT_PGP_OPTS = 's2k-mode=1, cipher-algo=aes256';

export interface CustomerDataKeys {
  /** pgp_sym_encrypt passphrase for customer contact fields */
  enc: string;
  /** HMAC key of the blind index */
  bidx: Buffer;
}

const keyCache = new Map<string, CustomerDataKeys>();
/** Keys derived from the existing key material (GUEST_DATA_KEY) with separate labels: encryption ≠ blind index ≠ guest PII. */
export function customerDataKeys(material: string): CustomerDataKeys {
  let k = keyCache.get(material);
  if (!k) {
    k = {
      enc: createHmac('sha256', material).update('mice/k1/customer-contact/enc/v1').digest('base64url'),
      bidx: createHmac('sha256', material).update('mice/k1/customer-contact/bidx/v1').digest(),
    };
    keyCache.set(material, k);
  }
  return k;
}

/** One blind-index token: "e:<32 hex>" (128-bit truncated HMAC-SHA256 of "kind:normalized"). */
export function blindToken(bidxKey: Buffer, i: BlindIndexInput): string {
  return `${i.kind}:${createHmac('sha256', bidxKey).update(`${i.kind}:${i.input}`).digest('hex').slice(0, 32)}`;
}

/** Tokens of every e-mail / phone (+ company domain) of a record. */
export function blindTokens(bidxKey: Buffer, v: { emails?: (string | null | undefined)[]; phones?: (string | null | undefined)[] }): string[] {
  return blindIndexInputs(v).map((i) => blindToken(bidxKey, i));
}
