// M-1 platform bridge: web fallbacks stay exactly as before, native paths go through the (mocked) Capacitor plugins.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldPackData } from '@mice/shared';

const cap = vi.hoisted(() => ({ native: false, platform: 'web' as 'web' | 'ios' | 'android' }));
const store = vi.hoisted(() => new Map<string, string>());
const calls = vi.hoisted(() => ({ haptic: 0, netListener: null as null | ((s: { connected: boolean }) => void) }));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => cap.native, getPlatform: () => cap.platform } }));
vi.mock('@capacitor/haptics', () => ({ Haptics: { notification: async () => { calls.haptic++; } }, NotificationType: { Success: 'SUCCESS' } }));
vi.mock('@capacitor/network', () => ({
  Network: {
    addListener: async (_e: string, cb: (s: { connected: boolean }) => void) => { calls.netListener = cb; return { remove: async () => { calls.netListener = null; } }; },
    getStatus: async () => ({ connected: false, connectionType: 'none' }),
  },
}));
vi.mock('@capgo/capacitor-native-biometric', () => ({
  NativeBiometric: {
    isDataSaved: async ({ key }: { key: string }) => ({ isSaved: store.has(key) }),
    getData: async ({ key }: { key: string }) => ({ value: store.get(key)! }),
    setData: async ({ key, value }: { key: string; value: string }) => { store.set(key, value); },
    deleteData: async ({ key }: { key: string }) => { store.delete(key); },
  },
}));

import { deepLinkPath, deviceKind, hapticSuccess, isNative, isOnlineNow, nativeHomePath, onNetworkChange, platformName, secureStore } from '../platform';
import { encryptPack, importPackKey, NativePackStore } from '../fieldPack';

beforeEach(() => {
  cap.native = false;
  cap.platform = 'web';
  store.clear();
  calls.haptic = 0;
});

describe('platform detection and pure helpers', () => {
  it('web by default; ios / android only inside the native shell', () => {
    expect(isNative()).toBe(false);
    expect(platformName()).toBe('web');
    cap.native = true;
    cap.platform = 'ios';
    expect(isNative()).toBe(true);
    expect(platformName()).toBe('ios');
  });

  it('role home: field → Saha, everyone else → Karar kutusu', () => {
    expect(nativeHomePath('field')).toBe('/saha');
    expect(nativeHomePath('admin')).toBe('/');
    expect(nativeHomePath('accountant')).toBe('/finans');
    expect(nativeHomePath(undefined)).toBe('/');
  });

  it('deep links: only our host / scheme, never the API', () => {
    const hosts = ['app.worldmiceclub.com'];
    expect(deepLinkPath('https://app.worldmiceclub.com/q/abc123', hosts)).toBe('/q/abc123');
    expect(deepLinkPath('https://App.WorldMiceClub.com/s/rfq/tok?x=1', hosts)).toBe('/s/rfq/tok?x=1');
    expect(deepLinkPath('https://app.worldmiceclub.com/api/push/ack/x', hosts)).toBeNull();
    expect(deepLinkPath('https://evil.example.net/q/abc', hosts)).toBeNull();
    expect(deepLinkPath('http://app.worldmiceclub.com/q/abc', hosts)).toBeNull();
    expect(deepLinkPath('worldmiceclub://ilet?text=Merhaba%20d%C3%BCnya&title=WA', hosts)).toBe('/ilet?text=Merhaba%20d%C3%BCnya&title=WA');
    expect(deepLinkPath('worldmiceclub://yonetim/kullanicilar', hosts)).toBeNull();
    expect(deepLinkPath('not a url', hosts)).toBeNull();
  });

  it('device kind for decision records', () => {
    expect(deviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(deviceKind('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('Android');
  });
});

describe('adapters', () => {
  it('haptics only in the app', async () => {
    await hapticSuccess();
    expect(calls.haptic).toBe(0);
    cap.native = true;
    await hapticSuccess();
    expect(calls.haptic).toBe(1);
  });

  it('connectivity: @capacitor/network in the app', async () => {
    cap.native = true;
    const seen: boolean[] = [];
    const off = onNetworkChange((o) => seen.push(o));
    await vi.waitFor(() => expect(calls.netListener).not.toBeNull());
    calls.netListener!({ connected: true });
    expect(seen).toContain(false); // initial status
    expect(seen.at(-1)).toBe(true);
    expect(await isOnlineNow()).toBe(false);
    off();
    await vi.waitFor(() => expect(calls.netListener).toBeNull());
  });

  it('secure storage: none on web (callers keep IndexedDB), Keychain / Keystore in the app', async () => {
    expect(secureStore()).toBeNull();
    cap.native = true;
    const s = secureStore()!;
    expect(await s.get('k')).toBeNull();
    await s.set('k', 'v');
    expect(await s.get('k')).toBe('v');
    await s.remove('k');
    expect(await s.get('k')).toBeNull();
  });

  it('field pack in the app: key in secure storage, ciphertext only in app storage', async () => {
    cap.native = true;
    const ls = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => ls.set(k, v), removeItem: (k: string) => ls.delete(k) });
    const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const data: FieldPackData = { packId: 'p1', date: '2026-11-24', issuedAt: '2026-11-24T05:00:00Z', expiresAt: '2026-11-25T09:00:00Z', userName: 'Saha', projects: [{ id: 'x', code: 'PRJ-1', title: 'Bayi', venue: null, startDate: null, endDate: null, guests: [{ name: 'Şükrü Öztürk', room: '204', group: null, phone: '+90532' }] }] };
    const key = await importPackKey(raw);
    const s1 = new NativePackStore(secureStore()!);
    await s1.save(await encryptPack(data, key), key, raw);
    expect(store.get('mice.fieldPack.key')).toBe(raw);
    expect(ls.get('mice.fieldPack')).not.toContain('Öztürk'); // guest data only as ciphertext
    // a fresh app start (no key in memory) reads the key back from secure storage
    const loaded = await new NativePackStore(secureStore()!).load();
    expect(loaded?.pack.packId).toBe('p1');
    await s1.wipe();
    expect(store.has('mice.fieldPack.key')).toBe(false);
    expect(await new NativePackStore(secureStore()!).load()).toBeNull();
    vi.unstubAllGlobals();
  });
});
