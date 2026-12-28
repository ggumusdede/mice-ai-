// M-1 (v0.5 kararı, 23.11.2026): iOS / Android mağaza uygulaması = aynı apps/web kodu Capacitor ile sarılır (apps/mobile).
// Additive HTTP contract for the two things a store app needs beyond the PWA: a biometric step-up the server can verify
// (device-bound key) and native push tokens (APNs / FCM). Docs: docs/13-mobil-uygulama.md.

export type NativePlatform = 'ios' | 'android';

// ---------- Device-bound key (Face ID / Touch ID / parmak izi step-up in the store app) ----------
// The app generates an ECDSA P-256 key pair. The private key is kept in the iOS Keychain / Android Keystore behind an
// OS-enforced biometric access control (BIOMETRY_CURRENT_SET: a new fingerprint / Face invalidates it) and is unlocked only by
// the OS biometric prompt, then used to sign the server's one-time challenge. The server verifies the signature against the
// registered public key — same decision record model as WebAuthn (decisions.biometric_method = 'device_key').
//
// POST /api/auth/device-key/register/options     body { password }                       -> DeviceKeyChallenge
//      (re-authenticates with the password, like WebAuthn registration: a stolen session token alone cannot enrol a key)
// POST /api/auth/device-key/register/verify      body DeviceKeyRegisterRequest           -> { verified: true; keyId }
// POST /api/auth/device-key/authenticate/options body { decisionId? }                    -> DeviceKeyChallenge
// POST /api/auth/device-key/revoke               body { keyId }                          -> { ok: true; revoked: number }
// GET  /api/auth/device-keys                                                              -> { items: DeviceKeyInfo[] }
// Step-up: DecisionInput.biometric = { method: 'device_key', assertion: DeviceKeyAssertion }.

/** Message the device signs (UTF-8): `${DEVICE_KEY_PROTOCOL}\n${purpose}\n${challenge}\n${keyId}\n${decisionId ?? ''}` */
export const DEVICE_KEY_PROTOCOL = 'mice-device-key-v1';
export type DeviceKeyPurpose = 'register' | 'authenticate';

export function deviceKeyMessage(purpose: DeviceKeyPurpose, challenge: string, keyId: string, decisionId?: string | null): string {
  return [DEVICE_KEY_PROTOCOL, purpose, challenge, keyId, decisionId ?? ''].join('\n');
}

export interface DeviceKeyChallenge {
  challenge: string;
  expiresAt: string;
  /** authenticate: the user's active keys (the app picks the one it holds) */
  keyIds?: string[];
  /** authenticate: the challenge is bound to this decision (null = generic step-up, e.g. urgent handover) */
  decisionId?: string | null;
}

export interface DeviceKeyRegisterRequest {
  /** client-generated random id (base64url, 16–64 chars); stored next to the private key on the device */
  keyId: string;
  /** SubjectPublicKeyInfo (DER), base64url — ECDSA P-256 */
  publicKey: string;
  /** signature (P1363 r||s or DER), base64url, over deviceKeyMessage('register', challenge, keyId) */
  signature: string;
  platform: NativePlatform;
  deviceLabel?: string;
  /** what protects the key on the device: 'biometry_current_set' (required for step-up) */
  protection: 'biometry_current_set' | 'biometry_any';
}

export interface DeviceKeyAssertion {
  keyId: string;
  challenge: string;
  /** base64url signature over deviceKeyMessage('authenticate', challenge, keyId, decisionId) */
  signature: string;
  decisionId?: string | null;
}

export interface DeviceKeyInfo {
  keyId: string;
  platform: NativePlatform;
  deviceLabel: string | null;
  protection: string;
  createdAt: string;
  lastUsedAt: string | null;
}

// ---------- Native push (APNs on iOS, FCM HTTP v1 on Android) ----------
// GET  /api/push/native/status                                    -> NativePushStatus
// POST /api/push/native/register    body NativePushRegisterRequest -> { id; active: true }
// POST /api/push/native/unregister  body { token }                 -> { ok: true; deactivated: number }
// Stored additively in push_subscriptions (platform + native_token, migration 022). Nothing is deleted.
export interface NativePushRegisterRequest {
  platform: NativePlatform;
  /** APNs device token (hex) or FCM registration token */
  token: string;
  /** bundle id / application id (APNs topic) — defaults to the server's configured app id */
  appId?: string;
  deviceLabel?: string;
}

export interface NativePushStatus { ios: boolean; android: boolean }
