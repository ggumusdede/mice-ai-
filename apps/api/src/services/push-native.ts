// M-1 store app: native push behind the same NotificationService (§15 bildirim: kritik anında, rutin günde iki özet).
// - iOS: APNs (token-based auth, .p8 ES256 JWT, HTTP/2 — node:http2). Critical → interruption-level "time-sensitive"
//   (needs the Time Sensitive Notifications capability in the app), digest → passive, collapsed by apns-collapse-id.
// - Android: FCM HTTP v1 (service-account RS256 JWT → OAuth2 access token → messages:send). Critical → priority HIGH, channel
//   "critical"; digest → NORMAL, channel "digest".
// - Tokens live in push_subscriptions (platform ios/android, native_token; migration 022). Unregistered tokens are deactivated
//   (never deleted), like expired Web Push subscriptions.
// - KVKK: payloads carry the same titles as Web Push (no guest data); NATIVE_PUSH_MINIMAL_PAYLOAD=1 sends a generic text only.
// Both providers take an injectable transport so tests never reach Apple / Google.
import { createHash, createSign, randomUUID } from 'node:crypto';
import * as http2 from 'node:http2';
import type { NativePlatform } from '@mice/shared';
import type { Ctx } from '../context.js';
import type { Db } from '../db/pool.js';
import type { ApnsConfig, FcmConfig, NativePushConfig } from '../delivery-config.js';
import { badRequest } from '../errors.js';
import type { NotificationService, PushMessage } from './notifications.js';

export type NativeSendResult = { ok: true } | { ok: false; status: number; reason: string; unregistered: boolean };

export interface NativePushProvider {
  readonly platform: NativePlatform;
  send(token: string, msg: PushMessage): Promise<NativeSendResult>;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Compact JWS (ES256 → P1363 signature as required by JOSE, RS256 → PKCS#1 v1.5). Pure. */
export function signJwt(alg: 'ES256' | 'RS256', header: Record<string, unknown>, claims: Record<string, unknown>, privateKeyPem: string): string {
  const input = `${b64url(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${b64url(JSON.stringify(claims))}`;
  const signer = createSign('SHA256');
  signer.update(input);
  const sig = alg === 'ES256' ? signer.sign({ key: privateKeyPem, dsaEncoding: 'ieee-p1363' }) : signer.sign(privateKeyPem);
  return `${input}.${b64url(sig)}`;
}

/** What the phone shows; identical text policy to Web Push (pushPayload in push.ts). Pure. */
export function nativeAlert(msg: PushMessage, minimal: boolean): { title: string; body: string } {
  if (minimal) return { title: 'World MICE Club', body: msg.priority === 'digest' ? 'Rutin bildirim özetiniz hazır' : 'Karar kutunuzda yeni bir iş var' };
  return { title: msg.title, body: msg.body ?? '' };
}

// ------------------------------------------------------------------ APNs

export interface Http2Response { status: number; body: string }
/** One HTTP/2 POST (APNs requires HTTP/2). */
export type ApnsTransport = (origin: string, path: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<Http2Response>;

const sessions = new Map<string, http2.ClientHttp2Session>();
export const http2Transport: ApnsTransport = (origin, path, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    let session = sessions.get(origin);
    if (!session || session.closed || session.destroyed) {
      session = http2.connect(origin);
      session.on('error', () => sessions.delete(origin));
      session.on('close', () => sessions.delete(origin));
      session.unref();
      sessions.set(origin, session);
    }
    const req = session.request({ ':method': 'POST', ':path': path, ...headers });
    req.setTimeout(timeoutMs, () => req.close(http2.constants.NGHTTP2_CANCEL));
    let status = 0;
    let data = '';
    req.on('response', (h) => { status = Number(h[':status'] ?? 0); });
    req.setEncoding('utf8');
    req.on('data', (c: string) => { data += c; });
    req.on('end', () => resolve({ status, body: data }));
    req.on('error', reject);
    req.end(body);
  });

/** APNs device tokens are hex (64+ chars). Pure. */
export const isApnsToken = (t: string) => /^[0-9a-fA-F]{64,200}$/.test(t);

export class ApnsProvider implements NativePushProvider {
  readonly platform = 'ios' as const;
  private jwt: { token: string; at: number } | null = null;
  constructor(private cfg: ApnsConfig, private opts: { ttlSeconds: number; timeoutMs: number; minimalPayload: boolean }, private transport: ApnsTransport = http2Transport, private now: () => number = Date.now) {}

  /** Provider token, refreshed every 50 minutes (Apple: not more often than every 20 min, valid for 60). */
  authToken(): string {
    const t = this.now();
    if (!this.jwt || t - this.jwt.at > 50 * 60_000) {
      this.jwt = { token: signJwt('ES256', { kid: this.cfg.keyId }, { iss: this.cfg.teamId, iat: Math.floor(t / 1000) }, this.cfg.privateKey), at: t };
    }
    return this.jwt.token;
  }

  request(token: string, msg: PushMessage): { origin: string; path: string; headers: Record<string, string>; body: string } {
    const critical = msg.priority === 'critical';
    const body = JSON.stringify({
      aps: {
        alert: nativeAlert(msg, this.opts.minimalPayload),
        sound: critical ? 'default' : undefined,
        'interruption-level': critical ? 'time-sensitive' : 'passive',
        'thread-id': critical ? 'mice-critical' : 'mice-digest',
      },
      url: msg.url ?? '/',
      priority: msg.priority,
      ...(msg.ackUrl ? { ack: msg.ackUrl } : {}),
    });
    const ttl = msg.priority === 'digest' ? Math.min(this.opts.ttlSeconds, 12 * 3600) : this.opts.ttlSeconds;
    const headers: Record<string, string> = {
      authorization: `bearer ${this.authToken()}`,
      'apns-topic': this.cfg.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': critical ? '10' : '5',
      'apns-expiration': String(Math.floor(this.now() / 1000) + ttl),
      'apns-id': randomUUID(),
      'content-type': 'application/json',
      ...(msg.priority === 'digest' ? { 'apns-collapse-id': 'mice-digest' } : {}),
    };
    return { origin: this.cfg.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com', path: `/3/device/${token}`, headers, body };
  }

  async send(token: string, msg: PushMessage): Promise<NativeSendResult> {
    if (!isApnsToken(token)) return { ok: false, status: 400, reason: 'BadDeviceToken', unregistered: true };
    const r = this.request(token, msg);
    const res = await this.transport(r.origin, r.path, r.headers, r.body, this.opts.timeoutMs);
    if (res.status === 200) return { ok: true };
    let reason = `HTTP ${res.status}`;
    try { reason = (JSON.parse(res.body) as { reason?: string }).reason ?? reason; } catch { /* empty body */ }
    if (res.status === 403 && reason === 'ExpiredProviderToken') this.jwt = null;
    const unregistered = res.status === 410 || (res.status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'));
    return { ok: false, status: res.status, reason, unregistered };
  }
}

// ------------------------------------------------------------------ FCM HTTP v1

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; text(): Promise<string> }>;

export class FcmProvider implements NativePushProvider {
  readonly platform = 'android' as const;
  private access: { token: string; exp: number } | null = null;
  constructor(private cfg: FcmConfig, private opts: { ttlSeconds: number; timeoutMs: number; minimalPayload: boolean }, private fetchImpl: FetchLike = fetch as unknown as FetchLike, private now: () => number = Date.now) {}

  /** OAuth2 access token for the service account (scope firebase.messaging), cached until 60 s before expiry. */
  async accessToken(): Promise<string> {
    const t = this.now();
    if (this.access && this.access.exp - 60_000 > t) return this.access.token;
    const iat = Math.floor(t / 1000);
    const assertion = signJwt('RS256', {}, {
      iss: this.cfg.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: this.cfg.tokenUri, iat, exp: iat + 3600,
    }, this.cfg.privateKey);
    const res = await this.fetchImpl(this.cfg.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`FCM OAuth ${res.status}: ${text.slice(0, 200)}`);
    const j = JSON.parse(text) as { access_token: string; expires_in?: number };
    this.access = { token: j.access_token, exp: t + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  message(token: string, msg: PushMessage): Record<string, unknown> {
    const critical = msg.priority === 'critical';
    const ttl = msg.priority === 'digest' ? Math.min(this.opts.ttlSeconds, 12 * 3600) : this.opts.ttlSeconds;
    return {
      message: {
        token,
        notification: nativeAlert(msg, this.opts.minimalPayload),
        // data values must be strings
        data: { url: msg.url ?? '/', priority: msg.priority, ...(msg.ackUrl ? { ack: msg.ackUrl } : {}) },
        android: {
          priority: critical ? 'HIGH' : 'NORMAL',
          ttl: `${ttl}s`,
          ...(msg.priority === 'digest' ? { collapse_key: 'mice-digest' } : {}),
          notification: { channel_id: critical ? 'critical' : 'digest', ...(msg.priority === 'digest' ? { tag: 'mice-digest' } : {}) },
        },
      },
    };
  }

  async send(token: string, msg: PushMessage): Promise<NativeSendResult> {
    const access = await this.accessToken();
    const res = await this.fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.cfg.projectId)}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
      body: JSON.stringify(this.message(token, msg)),
      signal: AbortSignal.timeout(this.opts.timeoutMs),
    });
    if (res.ok) return { ok: true };
    const text = await res.text();
    let reason = `HTTP ${res.status}`;
    let code = '';
    try {
      const e = (JSON.parse(text) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } }).error;
      code = e?.details?.find((d) => d.errorCode)?.errorCode ?? e?.status ?? '';
      reason = code || e?.message || reason;
    } catch { /* not JSON */ }
    if (res.status === 401) this.access = null;
    const unregistered = res.status === 404 || code === 'UNREGISTERED' || (res.status === 400 && code === 'INVALID_ARGUMENT' && /token/i.test(text));
    return { ok: false, status: res.status, reason, unregistered };
  }
}

export function createNativeProviders(cfg: NativePushConfig, deps: { apnsTransport?: ApnsTransport; fetchImpl?: FetchLike } = {}): NativePushProvider[] {
  const opts = { ttlSeconds: cfg.ttlSeconds, timeoutMs: cfg.timeoutMs, minimalPayload: cfg.minimalPayload };
  const out: NativePushProvider[] = [];
  if (cfg.apns) out.push(new ApnsProvider(cfg.apns, opts, deps.apnsTransport));
  if (cfg.fcm) out.push(new FcmProvider(cfg.fcm, opts, deps.fetchImpl));
  return out;
}

// ------------------------------------------------------------------ delivery

const MAX_FAILURES = 10;

async function safely(db: Db, fn: () => Promise<unknown>): Promise<void> {
  await db.query('SAVEPOINT native_push');
  try {
    await fn();
    await db.query('RELEASE SAVEPOINT native_push');
  } catch (e) {
    await db.query('ROLLBACK TO SAVEPOINT native_push').catch(() => {});
    console.error('[push:native] bookkeeping failed', (e as Error).message);
  }
}

/** Web Push (or the console fallback) first, then the user's active native tokens. Never throws. */
export class NativePushNotificationService implements NotificationService {
  readonly name: string;
  constructor(private inner: NotificationService, private providers: NativePushProvider[]) {
    this.name = `${inner.name}+native`;
  }

  async deliver(msg: PushMessage, db?: Db): Promise<void> {
    await this.inner.deliver(msg, db);
    if (!db || !this.providers.length) return;
    let subs: { id: string; platform: NativePlatform; native_token: string; failure_count: number }[] = [];
    await safely(db, async () => {
      subs = (await db.query(
        `SELECT id, platform, native_token, failure_count FROM push_subscriptions WHERE user_id = $1 AND active AND platform IN ('ios', 'android')`,
        [msg.userId])).rows;
    });
    for (const s of subs) {
      const provider = this.providers.find((p) => p.platform === s.platform);
      if (!provider) continue;
      let r: NativeSendResult;
      try {
        r = await provider.send(s.native_token, msg);
      } catch (e) {
        r = { ok: false, status: 0, reason: String((e as Error).message ?? e).slice(0, 300), unregistered: false };
      }
      if (r.ok) {
        await safely(db, () => db.query('UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0, last_error = NULL, updated_at = now() WHERE id = $1', [s.id]));
        continue;
      }
      const fail = r;
      const off = fail.unregistered || s.failure_count + 1 >= MAX_FAILURES;
      await safely(db, () => db.query(
        `UPDATE push_subscriptions SET failure_count = failure_count + 1, last_failure_at = now(), last_error = $2, updated_at = now(),
                active = CASE WHEN $3 THEN false ELSE active END, deactivated_at = CASE WHEN $3 THEN now() ELSE deactivated_at END,
                deactivated_reason = CASE WHEN $3 THEN $4 ELSE deactivated_reason END WHERE id = $1`,
        [s.id, `${fail.status} ${fail.reason}`.slice(0, 300), off, fail.unregistered ? 'expired' : 'failures']));
      if (!fail.unregistered) console.error(`[push:native] ${s.platform} delivery failed sub=${s.id} status=${fail.status}: ${fail.reason}`);
    }
  }
}

// ------------------------------------------------------------------ registration

/** Stable synthetic endpoint for a native token (keeps the UNIQUE (tenant_id, endpoint) upsert of push_subscriptions). Pure. */
export function nativeEndpoint(platform: NativePlatform, token: string): string {
  return `native://${platform}/${createHash('sha256').update(token).digest('hex')}`;
}

export interface NativeRegisterInput { platform: NativePlatform; token: string; appId?: string | null; deviceLabel?: string | null; userAgent?: string | null }

export async function registerNativePush(ctx: Ctx, input: NativeRegisterInput): Promise<{ id: string; active: true }> {
  const token = input.token.trim();
  const valid = input.platform === 'ios' ? isApnsToken(token) : /^[A-Za-z0-9_:\-.]{20,4096}$/.test(token);
  if (!valid) throw badRequest('Geçersiz bildirim anahtarı', undefined, 'PUSH_TOKEN_INVALID');
  const { rows } = await ctx.db.query(
    `INSERT INTO push_subscriptions (tenant_id, user_id, endpoint, platform, native_token, app_id, user_agent, device)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (tenant_id, endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, native_token = EXCLUDED.native_token, app_id = EXCLUDED.app_id,
       user_agent = EXCLUDED.user_agent, device = EXCLUDED.device, active = true, failure_count = 0, last_error = NULL,
       deactivated_at = NULL, deactivated_reason = NULL, updated_at = now()
     RETURNING id`,
    [ctx.user!.id, nativeEndpoint(input.platform, token), input.platform, token, input.appId?.slice(0, 200) ?? null,
      input.userAgent?.slice(0, 300) ?? null, (input.deviceLabel ?? ctx.actor.device)?.slice(0, 200) ?? null]);
  return { id: rows[0].id, active: true };
}

export async function unregisterNativePush(ctx: Ctx, token: string): Promise<{ ok: true; deactivated: number }> {
  const { rowCount } = await ctx.db.query(
    `UPDATE push_subscriptions SET active = false, deactivated_at = $3, deactivated_reason = 'user', updated_at = $3
      WHERE native_token = $1 AND user_id = $2 AND active AND platform IN ('ios', 'android')`, [token.trim(), ctx.user!.id, ctx.now()]);
  return { ok: true, deactivated: rowCount ?? 0 };
}
