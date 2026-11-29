// M-1 store app: biometric step-up with the device-bound key (mocked NativeBiometric + API) and native push helpers.
// The signatures produced here are verified with WebCrypto exactly as the API verifies them (apps/api/src/auth/device-key.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceKeyMessage } from '@mice/shared';

const cap = vi.hoisted(() => ({ native: true, platform: 'ios' as 'ios' | 'android' | 'web' }));
const bio = vi.hoisted(() => ({ available: true, data: new Map<string, { value: string; protected: boolean }>(), setCalls: [] as any[], failGetSecure: null as null | { code: string } }));
const server = vi.hoisted(() => ({ registered: null as null | { keyId: string; publicKey: string; signature: string; challenge: string; protection: string; platform: string }, keyIds: [] as string[], lastAuth: null as null | { decisionId: string | null } }));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => cap.native, getPlatform: () => cap.platform } }));
vi.mock('@capgo/capacitor-native-biometric', () => ({
  AccessControl: { NONE: 0, BIOMETRY_CURRENT_SET: 1, BIOMETRY_ANY: 2 },
  NativeBiometric: {
    isAvailable: async () => ({ isAvailable: bio.available }),
    setData: async (o: { key: string; value: string; accessControl?: number }) => { bio.setCalls.push(o); bio.data.set(o.key, { value: o.value, protected: !!o.accessControl }); },
    getData: async ({ key }: { key: string }) => { const d = bio.data.get(key); if (!d || d.protected) throw new Error('not found'); return { value: d.value }; },
    getSecureData: async ({ key }: { key: string }) => {
      if (bio.failGetSecure) throw Object.assign(new Error('fail'), bio.failGetSecure);
      const d = bio.data.get(key);
      if (!d?.protected) throw Object.assign(new Error('No protected data found'), { code: '21' });
      return { value: d.value };
    },
    isDataSaved: async ({ key }: { key: string }) => ({ isSaved: bio.data.has(key) }),
    deleteData: async ({ key }: { key: string }) => { bio.data.delete(key); },
  },
}));
vi.mock('../../api/client', () => ({
  api: {
    auth: {
      deviceKeyRegisterOptions: async (password: string) => {
        if (password !== 'demo1234') throw new Error('REAUTH_FAILED');
        return { challenge: 'reg-challenge-0123456789', expiresAt: '2026-11-29T12:00:00Z' };
      },
      deviceKeyRegisterVerify: async (b: any) => { server.registered = b; server.keyIds.push(b.keyId); return { verified: true, keyId: b.keyId }; },
      deviceKeyAuthOptions: async (decisionId: string | null) => { server.lastAuth = { decisionId }; return { challenge: 'auth-challenge-0123456789', expiresAt: '', keyIds: server.keyIds, decisionId }; },
      deviceKeyRevoke: async () => ({ ok: true, revoked: 1 }),
      webauthnAuthOptions: async () => { throw new Error('WebAuthn must not be used in the app'); },
    },
  },
}));

import { biometricAssertion, deviceLabel, registerBiometric, webauthnSupported } from '../webauthn';
import { hasDeviceKey, removeDeviceKey } from '../native/deviceKey';
import { nativePushStateFor, notificationTarget } from '../native/push';

const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
async function verify(spki: string, msg: string, sig: string) {
  const k = await crypto.subtle.importKey('spki', unb64u(spki), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unb64u(sig), new TextEncoder().encode(msg));
}

beforeEach(() => {
  cap.native = true;
  cap.platform = 'ios';
  bio.available = true;
  bio.failGetSecure = null;
});

describe('device-key step-up in the store app', () => {
  it('existing callers transparently use the native path', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
    expect(webauthnSupported()).toBe(true);
    expect(deviceLabel()).toBe('iPhone (Uygulama)');
    vi.unstubAllGlobals();
  });

  it('enrolment stores the private key behind BIOMETRY_CURRENT_SET and proves possession to the server', async () => {
    vi.stubGlobal('navigator', { userAgent: 'iPhone' });
    await expect(registerBiometric('wrong')).rejects.toThrow('REAUTH_FAILED');
    expect(await registerBiometric('demo1234')).toBe(true);
    vi.unstubAllGlobals();
    const r = server.registered!;
    expect(r).toMatchObject({ platform: 'ios', protection: 'biometry_current_set' });
    expect(r.keyId).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(await verify(r.publicKey, deviceKeyMessage('register', r.challenge, r.keyId), r.signature)).toBe(true);
    const protectedWrite = bio.setCalls.find((c) => c.key === 'mice.deviceKey.v1');
    expect(protectedWrite).toMatchObject({ accessControl: 1, authValidityDuration: 0 });
    expect(await hasDeviceKey()).toBe(true);
  });

  it('approval: OS prompt releases the key, signature is bound to the decision', async () => {
    const b = await biometricAssertion('11111111-2222-3333-4444-555555555555');
    expect(server.lastAuth).toEqual({ decisionId: '11111111-2222-3333-4444-555555555555' });
    expect(b.method).toBe('device_key');
    const a = (b as { method: 'device_key'; assertion: { keyId: string; challenge: string; signature: string; decisionId: string | null } }).assertion;
    expect(a).toMatchObject({ keyId: server.registered!.keyId, challenge: 'auth-challenge-0123456789', decisionId: '11111111-2222-3333-4444-555555555555' });
    expect(await verify(server.registered!.publicKey, deviceKeyMessage('authenticate', a.challenge, a.keyId, a.decisionId), a.signature)).toBe(true);
    // the same signature does not verify for another decision
    expect(await verify(server.registered!.publicKey, deviceKeyMessage('authenticate', a.challenge, a.keyId, 'other'), a.signature)).toBe(false);
  });

  it('cancelled prompt, changed biometrics or a key unknown to the server → clear errors, never a silent approval', async () => {
    bio.failGetSecure = { code: '16' };
    await expect(biometricAssertion('d')).rejects.toThrow();
    bio.failGetSecure = null;
    server.keyIds = [];
    await expect(biometricAssertion('d')).rejects.toThrow(/sunucuda kayıtlı değil/);
    await removeDeviceKey();
    expect(await hasDeviceKey()).toBe(false);
    await expect(biometricAssertion('d')).rejects.toThrow(/yeniden etkinleştirin/);
  });

  it('no enrolled biometrics → enrolment refused (no PIN-only approvals)', async () => {
    bio.available = false;
    await expect(registerBiometric('demo1234')).rejects.toThrow(/Face ID/);
  });
});

describe('native push helpers', () => {
  it('profile sheet state', () => {
    expect(nativePushStateFor({ serverEnabled: false, permission: 'granted', registered: true })).toBe('disabled_on_server');
    expect(nativePushStateFor({ serverEnabled: true, permission: 'denied', registered: false })).toBe('denied');
    expect(nativePushStateFor({ serverEnabled: true, permission: 'prompt', registered: false })).toBe('off');
    expect(nativePushStateFor({ serverEnabled: true, permission: 'granted', registered: true })).toBe('on');
  });
  it('notification tap opens only in-app paths and acknowledges only our ack endpoint', () => {
    expect(notificationTarget({ url: '/?d=1', ack: '/api/push/ack/abc' })).toEqual({ path: '/?d=1', ack: '/api/push/ack/abc' });
    expect(notificationTarget({ url: 'https://evil.example/x', ack: 'https://evil.example/ack' })).toEqual({ path: '/', ack: null });
    expect(notificationTarget({ url: '//evil.example' })).toEqual({ path: '/', ack: null });
    expect(notificationTarget(undefined)).toEqual({ path: '/', ack: null });
  });
});
