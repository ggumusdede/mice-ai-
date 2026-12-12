// M-1 platform bridge — ONE code base for the PWA and the iOS / Android store apps (apps/mobile wraps this build with Capacitor).
// Every native capability has a web fallback here, so pages never branch on the platform themselves:
//   biometric step-up → lib/webauthn.ts (WebAuthn on web, device-bound key + OS biometric prompt in the app: native/deviceKey.ts)
//   push              → lib/push.ts (Web Push on web, APNs / FCM in the app: native/push.ts)
//   connectivity      → onNetworkChange (navigator.onLine on web, @capacitor/network in the app)
//   secure storage    → secureStore (null on web — callers keep their IndexedDB path; Keychain / Keystore in the app)
//   haptics, share, file open, deep links (universal / app links + share intent "Projeye ilet")
// Native plugins are imported lazily, so the web bundle only carries @capacitor/core's tiny runtime check.
import { Capacitor } from '@capacitor/core';

export type PlatformName = 'web' | 'ios' | 'android';

export function platformName(): PlatformName {
  try {
    const p = Capacitor.getPlatform();
    return p === 'ios' || p === 'android' ? p : 'web';
  } catch {
    return 'web';
  }
}

/** true only inside the store app (Capacitor native shell). */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** true when this bundle was built for the store app (`vite build --mode native`, VITE_PLATFORM=native). */
export const NATIVE_BUILD = import.meta.env.VITE_PLATFORM === 'native';

/** Short device descriptor for decision / audit records (kim / ne zaman / hangi cihaz). Pure. */
export function deviceKind(ua: string): string {
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Web';
}

// ------------------------------------------------------------------ connectivity

/** Calls `cb(online)` on every connectivity change; returns the unsubscribe function. */
export function onNetworkChange(cb: (online: boolean) => void): () => void {
  if (isNative()) {
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    void import('@capacitor/network').then(async ({ Network }) => {
      const h = await Network.addListener('networkStatusChange', (s) => cb(s.connected));
      if (cancelled) void h.remove();
      else handle = h;
      cb((await Network.getStatus()).connected);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      void handle?.remove();
    };
  }
  const on = () => cb(true);
  const off = () => cb(false);
  window.addEventListener('online', on);
  window.addEventListener('offline', off);
  return () => {
    window.removeEventListener('online', on);
    window.removeEventListener('offline', off);
  };
}

export async function isOnlineNow(): Promise<boolean> {
  if (isNative()) {
    try {
      const { Network } = await import('@capacitor/network');
      return (await Network.getStatus()).connected;
    } catch {
      /* fall through */
    }
  }
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

// ------------------------------------------------------------------ secure storage (Keychain / Keystore)

export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Encrypted at rest by the OS (iOS Keychain, Android Keystore-wrapped). No biometric prompt — for that see native/deviceKey.ts. */
export function secureStore(): SecureStore | null {
  if (!isNative()) return null;
  const plugin = () => import('@capgo/capacitor-native-biometric').then((m) => m.NativeBiometric);
  return {
    async get(key) {
      const p = await plugin();
      if (!(await p.isDataSaved({ key })).isSaved) return null;
      return (await p.getData({ key })).value;
    },
    async set(key, value) {
      await (await plugin()).setData({ key, value });
    },
    async remove(key) {
      await (await plugin()).deleteData({ key }).catch(() => undefined);
    },
  };
}

// ------------------------------------------------------------------ haptics / share / files

/** Light confirmation tap after an approval (no-op on web). */
export async function hapticSuccess(): Promise<void> {
  if (!isNative()) return;
  try {
    const { Haptics, NotificationType } = await import('@capacitor/haptics');
    await Haptics.notification({ type: NotificationType.Success });
  } catch {
    /* optional */
  }
}

/** Share a link (native share sheet / Web Share API); false when neither exists (caller copies to clipboard). */
export async function shareLink(input: { title?: string; text?: string; url: string }): Promise<boolean> {
  if (isNative()) {
    const { Share } = await import('@capacitor/share');
    await Share.share({ ...input, dialogTitle: input.title });
    return true;
  }
  if (typeof navigator !== 'undefined' && 'share' in navigator) {
    await navigator.share(input);
    return true;
  }
  return false;
}

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** In the app a PDF / Excel opens in the OS share / preview sheet (a WebView has no download bar). false on web. */
export async function openFileNative(blob: Blob, filename: string): Promise<boolean> {
  if (!isNative()) return false;
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const safe = filename.replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'belge';
  const w = await Filesystem.writeFile({ path: safe, data: await blobToBase64(blob), directory: Directory.Cache });
  await Share.share({ title: safe, url: w.uri, dialogTitle: safe });
  return true;
}

// ------------------------------------------------------------------ deep links

/** Paths the app opens itself (universal links / app links): public token pages + every app page on our own host. */
export const DEEP_LINK_PREFIXES = ['/q/', '/s/rfq/', '/r/', '/e/', '/survey/'];

/**
 * URL the OS handed to the app → router path, or null (unknown host / scheme → ignored). Pure.
 * - https://<app host>/q/<token> (universal / app link) → /q/<token>
 * - worldmiceclub://ilet?text=… (Android share intent "Projeye ilet", see MainActivity) → /ilet?text=…
 */
export function deepLinkPath(raw: string, appHosts: string[]): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol === 'worldmiceclub:') {
    const path = `/${u.host}${u.pathname === '/' ? '' : u.pathname}`;
    return path === '/ilet' || path.startsWith('/projeler') || path === '/saha' || path === '/' ? `${path}${u.search}` : null;
  }
  if (u.protocol !== 'https:' || !appHosts.map((h) => h.toLowerCase()).includes(u.hostname.toLowerCase())) return null;
  if (u.pathname.startsWith('/api/')) return null;
  return `${u.pathname}${u.search}${u.hash}`;
}

/** Hosts whose links open in the app (VITE_APP_LINK_HOSTS, comma separated; default: the API host). */
export function appLinkHosts(): string[] {
  const env = (import.meta.env.VITE_APP_LINK_HOSTS as string | undefined) ?? '';
  const hosts = env.split(',').map((s) => s.trim()).filter(Boolean);
  if (hosts.length) return hosts;
  try {
    const base = import.meta.env.VITE_API_BASE_URL as string | undefined;
    return base ? [new URL(base).hostname] : [];
  } catch {
    return [];
  }
}

/** Role → first screen of the store app (owner's rule: no menus to dig through). Pure. */
export function nativeHomePath(role: string | undefined): string {
  if (role === 'accountant') return '/finans'; // v0.5 §20.13: read-only accountant has no decision inbox
  return role === 'field' ? '/saha' : '/';
}
