// M-1 store app: Face ID / Touch ID / fingerprint step-up with a device-bound key (native equivalent of WebAuthn, §15).
//
// Why not WebAuthn inside the app: Capacitor serves the app from capacitor://localhost (iOS) / https://localhost (Android), so a
// WebAuthn assertion made in the WebView carries an origin that is not our RP origin (and Android WebView has no reliable
// WebAuthn). Instead the app holds an ECDSA P-256 key whose private half sits in the iOS Keychain / Android Keystore behind an
// OS-enforced biometric access control; only a successful OS biometric prompt releases it to sign the server's challenge.
// The server keeps the public key and verifies every signature — a missing / wrong / replayed signature is refused exactly like
// a failed WebAuthn assertion. Registration re-checks the password (routes/auth.ts), like WebAuthn registration.
import { createPublicKey, randomBytes, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { deviceKeyMessage, type DeviceKeyAssertion, type DeviceKeyChallenge, type DeviceKeyInfo, type DeviceKeyRegisterRequest } from '@mice/shared';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { badRequest, forbidden } from '../errors.js';

const CHALLENGE_TTL_MS = 2 * 60_000;
const KEY_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

const fromB64url = (s: string) => Buffer.from(s.replace(/=+$/, ''), 'base64url');

/** Parses an SPKI (DER, base64url) public key and requires ECDSA P-256. Pure. */
export function parseP256PublicKey(spkiB64url: string): KeyObject {
  if (!B64URL_RE.test(spkiB64url) || spkiB64url.length > 400) throw badRequest('Geçersiz cihaz anahtarı', undefined, 'DEVICE_KEY_INVALID');
  let key: KeyObject;
  try {
    key = createPublicKey({ key: fromB64url(spkiB64url), format: 'der', type: 'spki' });
  } catch {
    throw badRequest('Geçersiz cihaz anahtarı', undefined, 'DEVICE_KEY_INVALID');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw badRequest('Cihaz anahtarı ECDSA P-256 olmalı', undefined, 'DEVICE_KEY_INVALID');
  }
  return key;
}

/** ECDSA P-256 / SHA-256 signature check; accepts WebCrypto's raw r||s (64 bytes) and DER (Keystore / Secure Enclave). Pure. */
export function verifyDeviceSignature(key: KeyObject, message: string, signatureB64url: string): boolean {
  if (!B64URL_RE.test(signatureB64url) || signatureB64url.length > 200) return false;
  const sig = fromB64url(signatureB64url);
  try {
    return cryptoVerify('sha256', Buffer.from(message, 'utf8'), { key, dsaEncoding: sig.length === 64 ? 'ieee-p1363' : 'der' }, sig);
  } catch {
    return false;
  }
}

async function issueChallenge(ctx: Ctx, purpose: 'device_register' | 'device_authenticate', decisionId: string | null): Promise<{ challenge: string; expiresAt: Date }> {
  const user = requireUser(ctx);
  const challenge = randomBytes(32).toString('base64url');
  const expiresAt = new Date(ctx.now().getTime() + CHALLENGE_TTL_MS);
  await ctx.db.query(
    `INSERT INTO auth_challenges (tenant_id, user_id, purpose, challenge, expires_at, decision_id) VALUES (app_tenant_id(), $1, $2, $3, $4, $5)`,
    [user.id, purpose, challenge, expiresAt, decisionId],
  );
  return { challenge, expiresAt };
}

/** One-time: the exact challenge string, this user, this purpose, unused and not expired. */
async function consumeChallenge(ctx: Ctx, purpose: 'device_register' | 'device_authenticate', challenge: string): Promise<{ decisionId: string | null }> {
  const user = requireUser(ctx);
  if (typeof challenge !== 'string' || !B64URL_RE.test(challenge) || challenge.length > 100) throw forbidden('Doğrulama isteği bulunamadı veya süresi doldu', 'DEVICE_KEY_CHALLENGE_MISSING');
  const { rows } = await ctx.db.query(
    `UPDATE auth_challenges SET used_at = $4
      WHERE id = (SELECT id FROM auth_challenges WHERE user_id = $1 AND purpose = $2 AND challenge = $3 AND used_at IS NULL AND expires_at > $4
                   ORDER BY created_at DESC LIMIT 1)
      RETURNING decision_id`,
    [user.id, purpose, challenge, ctx.now()],
  );
  if (!rows[0]) throw forbidden('Doğrulama isteği bulunamadı veya süresi doldu', 'DEVICE_KEY_CHALLENGE_MISSING');
  return { decisionId: rows[0].decision_id ?? null };
}

export async function deviceKeyRegistrationOptions(ctx: Ctx): Promise<DeviceKeyChallenge> {
  const c = await issueChallenge(ctx, 'device_register', null);
  return { challenge: c.challenge, expiresAt: c.expiresAt.toISOString() };
}

export async function deviceKeyRegistrationVerify(ctx: Ctx, input: DeviceKeyRegisterRequest & { challenge: string }): Promise<{ verified: true; keyId: string }> {
  const user = requireUser(ctx);
  if (!KEY_ID_RE.test(input.keyId)) throw badRequest('Geçersiz anahtar kimliği', undefined, 'DEVICE_KEY_INVALID');
  // Step-up keys must be invalidated when the enrolled biometrics change (a new fingerprint / face cannot inherit approvals).
  if (input.protection !== 'biometry_current_set') throw badRequest('Onay anahtarı yalnız kayıtlı biyometriyle korunabilir', undefined, 'DEVICE_KEY_PROTECTION');
  const key = parseP256PublicKey(input.publicKey);
  await consumeChallenge(ctx, 'device_register', input.challenge);
  // proof of possession: the device signs the registration challenge with the new key
  if (!verifyDeviceSignature(key, deviceKeyMessage('register', input.challenge, input.keyId), input.signature)) {
    throw badRequest('Cihaz anahtarı imzası doğrulanamadı', undefined, 'DEVICE_KEY_INVALID');
  }
  const exists = await ctx.db.query('SELECT 1 FROM device_keys WHERE key_id = $1', [input.keyId]);
  if (exists.rows[0]) throw badRequest('Bu anahtar zaten kayıtlı', undefined, 'DEVICE_KEY_EXISTS');
  await ctx.db.query(
    `INSERT INTO device_keys (tenant_id, user_id, key_id, public_key, platform, protection, device_label)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6)`,
    [user.id, input.keyId, key.export({ format: 'der', type: 'spki' }), input.platform, input.protection, input.deviceLabel?.slice(0, 120) ?? null],
  );
  return { verified: true, keyId: input.keyId };
}

export async function deviceKeyAuthenticationOptions(ctx: Ctx, decisionId?: string | null): Promise<DeviceKeyChallenge> {
  const user = requireUser(ctx);
  if (decisionId) {
    const d = await ctx.db.query('SELECT 1 FROM decisions WHERE id = $1', [decisionId]);
    if (!d.rows[0]) throw badRequest('Karar bulunamadı', undefined, 'DECISION_NOT_FOUND');
  }
  const keys = await ctx.db.query('SELECT key_id FROM device_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at', [user.id]);
  const c = await issueChallenge(ctx, 'device_authenticate', decisionId ?? null);
  return { challenge: c.challenge, expiresAt: c.expiresAt.toISOString(), keyIds: keys.rows.map((r) => r.key_id), decisionId: decisionId ?? null };
}

/**
 * Verifies a step-up signature. `bindTo.decisionId` is the decision being decided: a challenge issued for another decision (or a
 * generic one) is refused, and a decision-bound challenge cannot be spent on a generic step-up.
 */
export async function verifyDeviceKeyAssertion(ctx: Ctx, assertion: DeviceKeyAssertion, bindTo: { decisionId?: string | null } = {}): Promise<{ credentialId: string }> {
  const user = requireUser(ctx);
  if (!assertion || typeof assertion !== 'object' || typeof assertion.keyId !== 'string' || !KEY_ID_RE.test(assertion.keyId)) {
    throw forbidden('Geçersiz cihaz doğrulaması', 'BIOMETRIC_FAILED');
  }
  const { rows } = await ctx.db.query('SELECT id, key_id, public_key FROM device_keys WHERE user_id = $1 AND key_id = $2 AND revoked_at IS NULL', [user.id, assertion.keyId]);
  if (!rows[0]) throw forbidden('Bu cihaz kayıtlı değil', 'DEVICE_KEY_UNKNOWN');
  const ch = await consumeChallenge(ctx, 'device_authenticate', assertion.challenge);
  const expected = bindTo.decisionId ?? null;
  if (ch.decisionId !== expected || (assertion.decisionId ?? null) !== expected) {
    throw forbidden('Doğrulama bu karar için alınmadı', 'DEVICE_KEY_WRONG_DECISION');
  }
  const key = createPublicKey({ key: rows[0].public_key, format: 'der', type: 'spki' });
  if (!verifyDeviceSignature(key, deviceKeyMessage('authenticate', assertion.challenge, assertion.keyId, expected), assertion.signature)) {
    throw forbidden('Biyometrik doğrulama başarısız', 'BIOMETRIC_FAILED');
  }
  await ctx.db.query('UPDATE device_keys SET last_used_at = $2 WHERE id = $1', [rows[0].id, ctx.now()]);
  return { credentialId: rows[0].key_id };
}

export async function listDeviceKeys(ctx: Ctx): Promise<{ items: DeviceKeyInfo[] }> {
  const { rows } = await ctx.db.query(
    'SELECT key_id, platform, device_label, protection, created_at, last_used_at FROM device_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at',
    [requireUser(ctx).id]);
  return {
    items: rows.map((r) => ({
      keyId: r.key_id, platform: r.platform, deviceLabel: r.device_label, protection: r.protection,
      createdAt: new Date(r.created_at).toISOString(), lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
    })),
  };
}

/** The user's own key (lost phone → also revoked by an admin through session revocation + this endpoint). Never deleted. */
export async function revokeDeviceKey(ctx: Ctx, keyId: string): Promise<{ ok: true; revoked: number }> {
  const { rowCount } = await ctx.db.query(
    `UPDATE device_keys SET revoked_at = $3, revoke_reason = 'user' WHERE key_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [keyId, requireUser(ctx).id, ctx.now()]);
  return { ok: true, revoked: rowCount ?? 0 };
}

