// M-1 store app: Face ID / Touch ID / fingerprint step-up the server can verify (auth/device-key.ts on the API).
import { L } from '../../i18n';
// Enrolment: ECDSA P-256 key pair (WebCrypto) → private key stored with NativeBiometric.setData(accessControl
// BIOMETRY_CURRENT_SET): iOS Keychain item with SecAccessControl .biometryCurrentSet, Android Keystore key that needs a
// BiometricPrompt (CryptoObject) for every read — the OS, not this code, enforces the biometric check, and a new fingerprint /
// face enrolment invalidates the key. Approval: server challenge (bound to the decision) → OS biometric prompt releases the key →
// signature → DecisionInput.biometric = { method: 'device_key', … }. The private key exists in JS memory only for that signature.
// Trade-off vs. a Secure Enclave key that never leaves hardware: docs/13-mobil-uygulama.md §Biyometrik.
import { deviceKeyMessage, type DecisionInput, type NativePlatform } from '@mice/shared';
import { api } from '../../api/client';
import { platformName } from '../platform';

const KEY = 'mice.deviceKey.v1'; // biometric-protected: { keyId, pkcs8 }
const ID_KEY = 'mice.deviceKey.id'; // not protected: lets the app know a key exists without a prompt

const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const c of u) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

const plugin = () => import('@capgo/capacitor-native-biometric');
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error(L('Bu cihaz güvenli imzayı desteklemiyor', 'This device does not support secure signing'));
  return globalThis.crypto.subtle;
};

async function sign(key: CryptoKey, message: string): Promise<string> {
  return b64u(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(message)));
}

/** Face ID / Touch ID / fingerprint enrolled and usable (strong biometrics only: no PIN fallback for approvals). */
export async function nativeBiometricAvailable(): Promise<boolean> {
  try {
    const { NativeBiometric } = await plugin();
    const r = await NativeBiometric.isAvailable({ useFallback: false });
    return r.isAvailable;
  } catch {
    return false;
  }
}

export async function hasDeviceKey(): Promise<boolean> {
  try {
    const { NativeBiometric } = await plugin();
    return (await NativeBiometric.isDataSaved({ key: ID_KEY })).isSaved;
  } catch {
    return false;
  }
}

/** Enrols this phone (the server re-checks the password first). The OS shows its biometric prompt while storing the key. */
export async function registerDeviceKey(password: string, deviceLabel: string): Promise<boolean> {
  const { NativeBiometric, AccessControl } = await plugin();
  if (!(await nativeBiometricAvailable())) throw new Error(L('Bu telefonda Face ID / parmak izi açık değil (Ayarlar’dan etkinleştirin)', 'Face ID / fingerprint is not enabled on this phone (turn it on in Settings)'));
  const opts = await api.auth.deviceKeyRegisterOptions(password);
  const kp = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keyId = b64u(globalThis.crypto.getRandomValues(new Uint8Array(24)));
  const signature = await sign(kp.privateKey, deviceKeyMessage('register', opts.challenge, keyId));
  const publicKey = b64u(await subtle().exportKey('spki', kp.publicKey));
  const pkcs8 = b64u(await subtle().exportKey('pkcs8', kp.privateKey));
  await NativeBiometric.setData({
    key: KEY, value: JSON.stringify({ keyId, pkcs8 }), accessControl: AccessControl.BIOMETRY_CURRENT_SET,
    authValidityDuration: 0, title: L('Onay anahtarını koru', 'Protect the approval key'), negativeButtonText: L('Vazgeç', 'Cancel'),
  });
  const r = await api.auth.deviceKeyRegisterVerify({
    challenge: opts.challenge, keyId, publicKey, signature, platform: platformName() as NativePlatform, deviceLabel, protection: 'biometry_current_set',
  });
  await NativeBiometric.setData({ key: ID_KEY, value: keyId });
  return !!r?.verified;
}

/** Runs the OS biometric prompt and returns the DecisionInput.biometric payload (bound to `decisionId` when given). */
export async function deviceKeyAssertion(decisionId?: string): Promise<NonNullable<DecisionInput['biometric']>> {
  const { NativeBiometric } = await plugin();
  const ch = await api.auth.deviceKeyAuthOptions(decisionId ?? null);
  let stored: { keyId: string; pkcs8: string };
  try {
    const r = await NativeBiometric.getSecureData({
      key: KEY, reason: L('Onaylamak için doğrulayın', 'Verify to approve'), title: L('Onayla', 'Approve'), subtitle: L('Face ID / parmak izi', 'Face ID / fingerprint'), negativeButtonText: L('Vazgeç', 'Cancel'),
    });
    stored = JSON.parse(r.value);
  } catch (e) {
    const code = String((e as { code?: string | number }).code ?? '');
    // 21 = no protected data (never enrolled, or invalidated after a biometric enrolment change)
    if (code === '21') throw new Error(L('Bu telefon için Face ID onayı kurulmamış ya da biyometri değişmiş — profil menüsünden yeniden etkinleştirin', 'Face ID approval is not set up on this phone or the biometrics changed — re-enable it from the profile menu'));
    throw e;
  }
  if (!ch.keyIds?.includes(stored.keyId)) throw new Error(L('Bu telefonun onay anahtarı sunucuda kayıtlı değil — profil menüsünden yeniden etkinleştirin', 'This phone’s approval key is not registered on the server — re-enable it from the profile menu'));
  const key = await subtle().importKey('pkcs8', unb64u(stored.pkcs8), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await sign(key, deviceKeyMessage('authenticate', ch.challenge, stored.keyId, decisionId ?? null));
  return { method: 'device_key', assertion: { keyId: stored.keyId, challenge: ch.challenge, signature, decisionId: decisionId ?? null } };
}

/** Lost / handed-over phone: forget the key on this device and on the server. */
export async function removeDeviceKey(): Promise<void> {
  const { NativeBiometric } = await plugin();
  try {
    const id = (await NativeBiometric.getData({ key: ID_KEY })).value;
    if (id) await api.auth.deviceKeyRevoke(id).catch(() => undefined);
  } catch {
    /* nothing stored */
  }
  await NativeBiometric.deleteData({ key: KEY }).catch(() => undefined);
  await NativeBiometric.deleteData({ key: ID_KEY }).catch(() => undefined);
}
