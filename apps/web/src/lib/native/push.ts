// M-1 store app: native push (APNs on iOS, FCM on Android) through @capacitor/push-notifications. The token is registered
import { L } from '../../i18n';
// with the API (POST /api/push/native/register → push_subscriptions, platform + native_token); the server sends critical cards
// at once (time-sensitive on iOS, HIGH + "critical" channel on Android) and routine items in the twice-daily digest (§15).
// Tapping a notification acknowledges a critical one (stops the WhatsApp / SMS fallback) and opens its page.
import type { NativePlatform } from '@mice/shared';
import { api, apiUrl, getToken } from '../../api/client';
import type { PushState } from '../push';
import { platformName } from '../platform';

const TOKEN_PREF = 'mice.push.nativeToken';
const plugin = () => import('@capacitor/push-notifications').then((m) => m.PushNotifications);
const prefs = () => import('@capacitor/preferences').then((m) => m.Preferences);

async function storedToken(): Promise<string | null> {
  return (await (await prefs()).get({ key: TOKEN_PREF })).value;
}

async function serverEnabled(): Promise<boolean> {
  const s = await api.nativePush.status().catch(() => null);
  const p = platformName();
  return !!s && (p === 'ios' ? s.ios : p === 'android' ? s.android : false);
}

/** Pure: plugin permission + stored token + server credentials → the profile sheet state. */
export function nativePushStateFor(env: { serverEnabled: boolean; permission: 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'; registered: boolean }): PushState {
  if (!env.serverEnabled) return 'disabled_on_server';
  if (env.permission === 'denied') return 'denied';
  return env.permission === 'granted' && env.registered ? 'on' : 'off';
}

export async function nativePushState(): Promise<PushState> {
  const p = await plugin();
  const [enabled, perm, token] = await Promise.all([serverEnabled(), p.checkPermissions(), storedToken()]);
  return nativePushStateFor({ serverEnabled: enabled, permission: perm.receive, registered: !!token });
}

/** Android notification channels: critical cards may sound + heads-up; digests stay quiet. */
async function ensureChannels(): Promise<void> {
  if (platformName() !== 'android') return;
  const p = await plugin();
  await p.createChannel({ id: 'critical', name: L('Kritik kararlar', 'Critical decisions'), description: L('Opsiyon bitimi, acil ödeme, sözleşme riski', 'Option expiry, urgent payment, contract risk'), importance: 5, visibility: 0, vibration: true });
  await p.createChannel({ id: 'digest', name: L('Günlük özet', 'Daily digest'), description: L('Sabah / akşam rutin özet', 'Morning / evening routine summary'), importance: 2, visibility: 0, vibration: false });
}

function nextToken(timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    void plugin().then(async (p) => {
      const handles: { remove: () => Promise<void> }[] = [];
      const done = () => handles.forEach((h) => void h.remove());
      const timer = setTimeout(() => { done(); reject(new Error(L('Bildirim kaydı zaman aşımına uğradı', 'Notification registration timed out'))); }, timeoutMs);
      handles.push(await p.addListener('registration', (t) => { clearTimeout(timer); done(); resolve(t.value); }));
      handles.push(await p.addListener('registrationError', (e) => { clearTimeout(timer); done(); reject(new Error(e.error)); }));
      await p.register();
    }).catch(reject);
  });
}

async function sendToken(token: string): Promise<void> {
  await api.nativePush.register({ platform: platformName() as NativePlatform, token, appId: import.meta.env.VITE_APP_ID as string | undefined });
  await (await prefs()).set({ key: TOKEN_PREF, value: token });
}

/** Must follow a user gesture (permission prompt). */
export async function enableNativePush(): Promise<PushState> {
  if (!(await serverEnabled())) return 'disabled_on_server';
  const p = await plugin();
  let perm = await p.checkPermissions();
  if (perm.receive !== 'granted') perm = await p.requestPermissions();
  if (perm.receive !== 'granted') return perm.receive === 'denied' ? 'denied' : 'off';
  await ensureChannels();
  await sendToken(await nextToken());
  return 'on';
}

export async function disableNativePush(): Promise<PushState> {
  const token = await storedToken();
  if (token) await api.nativePush.unregister(token).catch(() => undefined);
  await (await prefs()).remove({ key: TOKEN_PREF });
  await (await plugin()).unregister().catch(() => undefined);
  return 'off';
}

/** Pure: notification data → page to open (only in-app paths) and the ack link (only our ack endpoint). */
export function notificationTarget(data: Record<string, unknown> | undefined): { path: string; ack: string | null } {
  const url = typeof data?.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/';
  const ack = typeof data?.ack === 'string' && data.ack.startsWith('/api/push/ack/') ? data.ack : null;
  return { path: url, ack };
}

/** App start: token refresh (APNs / FCM rotate tokens) + notification taps. */
export async function initNativePush(navigate: (path: string) => void): Promise<void> {
  const p = await plugin();
  await p.addListener('pushNotificationActionPerformed', (a) => {
    const { path, ack } = notificationTarget(a.notification.data as Record<string, unknown> | undefined);
    if (ack) void fetch(apiUrl(ack), { method: 'POST' }).catch(() => undefined);
    navigate(path);
  });
  await p.addListener('registration', (t) => {
    void storedToken().then((old) => {
      if (old && old !== t.value && getToken()) void sendToken(t.value).catch(() => undefined);
    });
  });
  // re-register silently at start when the user had push on (token may have rotated while the app was closed)
  if ((await storedToken()) && (await p.checkPermissions()).receive === 'granted' && getToken()) await p.register().catch(() => undefined);
}
