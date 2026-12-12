// §15 Onay hareketi: tek dokunuş + Face ID (WebAuthn step-up) for money/contract decisions.
// M-1: inside the store app the same functions use the device-bound key + OS biometric prompt (native/deviceKey.ts); callers
// (decision inbox, money rules, handover) do not change.
import { L } from '../i18n/lang';
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { DecisionInput } from '@mice/shared';
import { api } from '../api/client';
import { deviceKind, isNative } from './platform';

type AuthOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];
type RegOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];

/** Server may return the options directly or wrapped ({options} / {optionsJSON}). */
function unwrap<T>(resp: Record<string, unknown>): T {
  const inner = (resp.optionsJSON ?? resp.options ?? resp) as T;
  return inner;
}

export function webauthnSupported(): boolean {
  if (isNative()) return true; // native biometric (the prompt itself reports an unavailable / unenrolled sensor)
  try {
    return typeof window !== 'undefined' && window.isSecureContext && browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

export async function platformAuthenticatorAvailable(): Promise<boolean> {
  if (isNative()) return (await import('./native/deviceKey')).nativeBiometricAvailable();
  if (!webauthnSupported()) return false;
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

/** Runs the Face ID / Touch ID assertion and returns the DecisionInput.biometric payload. */
export async function biometricAssertion(decisionId?: string): Promise<NonNullable<DecisionInput['biometric']>> {
  if (isNative()) return (await import('./native/deviceKey')).deviceKeyAssertion(decisionId);
  const opts = unwrap<AuthOptions>(await api.auth.webauthnAuthOptions(decisionId ? { decisionId } : undefined));
  const assertion = await startAuthentication({ optionsJSON: opts });
  return { method: 'webauthn', assertion };
}

/** Register this device's platform authenticator for the logged-in user (the server re-checks the password first). */
export async function registerBiometric(password: string): Promise<boolean> {
  if (isNative()) return (await import('./native/deviceKey')).registerDeviceKey(password, deviceLabel());
  const opts = unwrap<RegOptions>(await api.auth.webauthnRegisterOptions(password));
  const response = await startRegistration({ optionsJSON: opts });
  const r = await api.auth.webauthnRegisterVerify(response, deviceLabel());
  return !!r?.verified;
}

/** A short device descriptor stored with the decision (kim / ne zaman / hangi cihaz). */
export function deviceLabel(): string {
  const kind = deviceKind(navigator.userAgent);
  const dev = kind === 'Linux' ? 'Web' : kind;
  if (isNative()) return `${dev} (${L('Uygulama', 'App')})`;
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches;
  return `${dev}${standalone ? ' (PWA)' : ''}`;
}
