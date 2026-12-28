// M-1 store app (Capacitor): device-bound biometric key step-up (server-verified, §15 / ana çatı 5) and native push
// token registration + APNs / FCM HTTP v1 delivery (mocked transports — nothing reaches Apple / Google).
import { createPublicKey, createVerify, generateKeyPairSync, webcrypto } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceKeyMessage } from '@mice/shared';
import { buildApp } from '../src/server.js';
import { withSystemCtx, type Ctx } from '../src/context.js';
import { loadDeliveryConfig, loadNativePushConfig } from '../src/delivery-config.js';
import { CapturingEmailProvider } from '../src/services/email.js';
import { ConsoleNotificationService, notify, setNotificationService, type PushMessage } from '../src/services/notifications.js';
import { createNotificationService } from '../src/services/push.js';
import { ApnsProvider, FcmProvider, nativeEndpoint, type ApnsTransport, type FetchLike } from '../src/services/push-native.js';
import { parseP256PublicKey, verifyDeviceSignature } from '../src/auth/device-key.js';
import { client, clock, closeApp, login, newTenant, ownerSql, resetClock, type Client } from './helpers.js';

const subtle = webcrypto.subtle;
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64url');

/** What apps/web/src/lib/native/deviceKey.ts does on the phone (WebCrypto P-256, P1363 signature). */
async function deviceKey() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = b64u(await subtle.exportKey('spki', kp.publicKey));
  const sign = async (msg: string) => b64u(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(msg)));
  return { spki, sign };
}
const keyId = (s: string) => `key_${s}_${'x'.repeat(20)}`.slice(0, 40);

// ---------------------------------------------------------------- pure
describe('device key crypto (pure)', () => {
  it('accepts only P-256 SPKI keys and verifies P1363 and DER signatures', async () => {
    const k = await deviceKey();
    const pub = parseP256PublicKey(k.spki);
    const sig = await k.sign('hello');
    expect(verifyDeviceSignature(pub, 'hello', sig)).toBe(true);
    expect(verifyDeviceSignature(pub, 'hello!', sig)).toBe(false);
    expect(verifyDeviceSignature(pub, 'hello', 'AAAA')).toBe(false);
    // DER (Android Keystore / Secure Enclave format)
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { createSign } = await import('node:crypto');
    const der = createSign('SHA256').update('m').sign(privateKey);
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    expect(verifyDeviceSignature(parseP256PublicKey(spki), 'm', der.toString('base64url'))).toBe(true);
    // RSA / other curves refused
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    expect(() => parseP256PublicKey(rsa)).toThrow(/P-256/);
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    expect(() => parseP256PublicKey(p384)).toThrow(/P-256/);
    expect(() => parseP256PublicKey('not a key!')).toThrow();
  });

  it('message format binds purpose, challenge, key and decision', () => {
    expect(deviceKeyMessage('authenticate', 'c', 'k', 'd')).toBe('mice-device-key-v1\nauthenticate\nc\nk\nd');
    expect(deviceKeyMessage('register', 'c', 'k')).toBe('mice-device-key-v1\nregister\nc\nk\n');
  });
});

describe('native push providers (mocked transports)', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const apnsKey = ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fcmKey = rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const opts = { ttlSeconds: 86400, timeoutMs: 1000, minimalPayload: false };
  const msg: PushMessage = { tenantId: 't', userId: 'u', title: 'Ödeme onayı bekliyor', body: '5.000 EUR', priority: 'critical', url: '/?d=1', ackUrl: 'https://x/ack' };
  const apnsToken = 'a'.repeat(64);

  it('loads credentials from env (APNs .p8, FCM service account) and stays off without them', () => {
    expect(loadNativePushConfig({})).toMatchObject({ apns: null, fcm: null });
    const sa = JSON.stringify({ project_id: 'mice-prj', client_email: 'push@mice-prj.iam.gserviceaccount.com', private_key: fcmKey });
    const c = loadNativePushConfig({ APNS_TEAM_ID: 'TEAM123456', APNS_KEY_ID: 'KEY1234567', APNS_PRIVATE_KEY: apnsKey.replace(/\n/g, '\\n'), FCM_SERVICE_ACCOUNT_JSON: sa, NODE_ENV: 'production' });
    expect(c.apns).toMatchObject({ teamId: 'TEAM123456', bundleId: 'com.worldmiceclub.app', production: true });
    expect(c.apns!.privateKey).toContain('\n');
    expect(c.fcm).toMatchObject({ projectId: 'mice-prj', tokenUri: 'https://oauth2.googleapis.com/token' });
    expect(() => loadNativePushConfig({ FCM_SERVICE_ACCOUNT_JSON: '{bad' })).toThrow(/service-account/);
    expect(loadDeliveryConfig({}).push.native.apns).toBeNull();
  });

  it('APNs: ES256 provider token, time-sensitive critical alert, 410 = unregistered', async () => {
    const calls: { origin: string; path: string; headers: Record<string, string>; body: any }[] = [];
    let status = 200;
    const transport: ApnsTransport = async (origin, path, headers, body) => {
      calls.push({ origin, path, headers, body: JSON.parse(body) });
      return { status, body: status === 200 ? '' : JSON.stringify({ reason: 'Unregistered' }) };
    };
    const p = new ApnsProvider({ teamId: 'TEAM123456', keyId: 'KEY1234567', privateKey: apnsKey, bundleId: 'com.worldmiceclub.app', production: false }, opts, transport, () => 1_800_000_000_000);
    expect(await p.send(apnsToken, msg)).toEqual({ ok: true });
    const c = calls[0];
    expect(c.origin).toBe('https://api.sandbox.push.apple.com');
    expect(c.path).toBe(`/3/device/${apnsToken}`);
    expect(c.headers).toMatchObject({ 'apns-topic': 'com.worldmiceclub.app', 'apns-push-type': 'alert', 'apns-priority': '10' });
    expect(c.body).toMatchObject({ aps: { alert: { title: 'Ödeme onayı bekliyor', body: '5.000 EUR' }, 'interruption-level': 'time-sensitive' }, url: '/?d=1', ack: 'https://x/ack' });
    // the provider JWT verifies with the .p8 key's public half
    const [h, cl, s] = c.headers.authorization.replace('bearer ', '').split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toMatchObject({ alg: 'ES256', kid: 'KEY1234567' });
    expect(JSON.parse(Buffer.from(cl, 'base64url').toString())).toMatchObject({ iss: 'TEAM123456', iat: 1_800_000_000 });
    expect(createVerify('SHA256').update(`${h}.${cl}`).verify({ key: createPublicKey(apnsKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
    // digest: passive + collapsed
    await p.send(apnsToken, { ...msg, priority: 'digest' });
    expect(calls[1].headers).toMatchObject({ 'apns-priority': '5', 'apns-collapse-id': 'mice-digest' });
    expect(calls[1].body.aps['interruption-level']).toBe('passive');
    status = 410;
    expect(await p.send(apnsToken, msg)).toMatchObject({ ok: false, status: 410, reason: 'Unregistered', unregistered: true });
    expect(await p.send('not-hex', msg)).toMatchObject({ ok: false, unregistered: true });
    // minimal payload (KVKK / lock screen)
    const pm = new ApnsProvider({ teamId: 'T', keyId: 'K', privateKey: apnsKey, bundleId: 'b', production: true }, { ...opts, minimalPayload: true }, transport);
    status = 200;
    await pm.send(apnsToken, msg);
    expect(calls.at(-1)!.body.aps.alert).toEqual({ title: 'World MICE Club', body: 'Karar kutunuzda yeni bir iş var' });
    expect(calls.at(-1)!.origin).toBe('https://api.push.apple.com');
  });

  it('FCM HTTP v1: service-account OAuth (cached), HIGH priority critical, UNREGISTERED = unregistered', async () => {
    const calls: { url: string; init: any }[] = [];
    let sendStatus = 200;
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url.includes('oauth2')) return { status: 200, ok: true, text: async () => JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }) };
      if (sendStatus === 200) return { status: 200, ok: true, text: async () => '{"name":"projects/p/messages/1"}' };
      return { status: sendStatus, ok: false, text: async () => JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }) };
    };
    const p = new FcmProvider({ projectId: 'mice-prj', clientEmail: 'push@x.iam', privateKey: fcmKey, tokenUri: 'https://oauth2.googleapis.com/token' }, opts, fetchImpl, () => 1_800_000_000_000);
    expect(await p.send('fcm-token-0123456789abcdef', msg)).toEqual({ ok: true });
    expect(await p.send('fcm-token-0123456789abcdef', { ...msg, priority: 'digest' })).toEqual({ ok: true });
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1); // access token cached
    const assertion = new URLSearchParams(calls[0].init.body).get('assertion')!;
    const [h, cl, s] = assertion.split('.');
    expect(JSON.parse(Buffer.from(cl, 'base64url').toString())).toMatchObject({ iss: 'push@x.iam', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });
    expect(createVerify('SHA256').update(`${h}.${cl}`).verify(rsa.publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    const send = calls[1];
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/mice-prj/messages:send');
    expect(send.init.headers.authorization).toBe('Bearer ya29.test');
    expect(JSON.parse(send.init.body).message).toMatchObject({
      token: 'fcm-token-0123456789abcdef', notification: { title: 'Ödeme onayı bekliyor' }, data: { url: '/?d=1', priority: 'critical', ack: 'https://x/ack' },
      android: { priority: 'HIGH', notification: { channel_id: 'critical' } },
    });
    expect(JSON.parse(calls[2].init.body).message.android).toMatchObject({ priority: 'NORMAL', collapse_key: 'mice-digest', notification: { channel_id: 'digest' } });
    sendStatus = 404;
    expect(await p.send('fcm-token-0123456789abcdef', msg)).toMatchObject({ ok: false, status: 404, reason: 'UNREGISTERED', unregistered: true });
  });
});

// ---------------------------------------------------------------- integration
let app: FastifyInstance;
let t: Awaited<ReturnType<typeof newTenant>>;
let admin: Client, clerk: Client;
const apnsCalls: { path: string; body: any }[] = [];
const fcmSends: any[] = [];
let apnsStatus = 200;

beforeAll(async () => {
  resetClock();
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const rsaKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const cfg = loadDeliveryConfig({});
  const native = loadNativePushConfig({ APNS_TEAM_ID: 'TEAM123456', APNS_KEY_ID: 'KEY1234567', APNS_PRIVATE_KEY: ec, FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: 'p', client_email: 'e@x', private_key: rsaKey }) });
  const opts = { ttlSeconds: 3600, timeoutMs: 1000, minimalPayload: false };
  const providers = [
    new ApnsProvider(native.apns!, opts, async (_o, path, _h, body) => { apnsCalls.push({ path, body: JSON.parse(body) }); return { status: apnsStatus, body: apnsStatus === 200 ? '' : '{"reason":"Unregistered"}' }; }),
    new FcmProvider(native.fcm!, opts, async (url, init) => {
      if (url.includes('oauth2')) return { status: 200, ok: true, text: async () => '{"access_token":"a","expires_in":3600}' };
      fcmSends.push(JSON.parse(init.body));
      return { status: 200, ok: true, text: async () => '{}' };
    }),
  ];
  app = await buildApp({ email: new CapturingEmailProvider(), notifications: createNotificationService(cfg, undefined, providers), now: () => clock.now, logger: false });
  t = await newTenant('mobile');
  admin = client(app, await login(app, t.users.admin.email));
  clerk = client(app, await login(app, t.users.clerk.email));
});
afterAll(async () => {
  setNotificationService(new ConsoleNotificationService());
  await closeApp({ app, email: null as never });
});
const sys = <T>(fn: (ctx: Ctx) => Promise<T>) => withSystemCtx<T>(app.deps, t.tenantId, { type: 'system', id: null }, fn);

async function enrol(api: Client, id: string) {
  const k = await deviceKey();
  const opts = await api.post('/api/auth/device-key/register/options', { password: 'demo1234' });
  expect(opts.status).toBe(200);
  const r = await api.post('/api/auth/device-key/register/verify', {
    challenge: opts.body.challenge, keyId: id, publicKey: k.spki, platform: 'ios', deviceLabel: 'iPhone (uygulama)', protection: 'biometry_current_set',
    signature: await k.sign(deviceKeyMessage('register', opts.body.challenge, id)),
  });
  expect(r.status).toBe(200);
  return k;
}

async function newBiometricDecision(): Promise<string> {
  // base_currency_change is an admin-only Face ID card; pick a currency different from the current base
  let r = await admin.post('/api/settings/base-currency', { currency: 'EUR', reason: 'mobil test' });
  if (r.status === 409) r = await admin.post('/api/settings/base-currency', { currency: 'TRY', reason: 'mobil test' });
  expect(r.status).toBe(200);
  const d = await admin.get(`/api/decisions/${r.body.decisionId}`);
  expect(d.body.requiresBiometric).toBe(true);
  return r.body.decisionId;
}

describe('device-key step-up (store app Face ID)', () => {
  it('enrolment re-checks the password, requires proof of possession and a biometry-bound key', async () => {
    expect((await admin.post('/api/auth/device-key/register/options', { password: 'wrong' })).body.error.code).toBe('REAUTH_FAILED');
    const k = await deviceKey();
    const other = await deviceKey();
    const id = keyId('pop');
    let o = await admin.post('/api/auth/device-key/register/options', { password: 'demo1234' });
    // signed with another key → refused
    let r = await admin.post('/api/auth/device-key/register/verify', { challenge: o.body.challenge, keyId: id, publicKey: k.spki, platform: 'ios', protection: 'biometry_current_set', signature: await other.sign(deviceKeyMessage('register', o.body.challenge, id)) });
    expect(r.body.error.code).toBe('DEVICE_KEY_INVALID');
    o = await admin.post('/api/auth/device-key/register/options', { password: 'demo1234' });
    r = await admin.post('/api/auth/device-key/register/verify', { challenge: o.body.challenge, keyId: id, publicKey: k.spki, platform: 'ios', protection: 'biometry_any', signature: await k.sign(deviceKeyMessage('register', o.body.challenge, id)) });
    expect(r.body.error.code).toBe('DEVICE_KEY_PROTECTION');
    // a used challenge cannot be replayed
    r = await admin.post('/api/auth/device-key/register/verify', { challenge: o.body.challenge, keyId: id, publicKey: k.spki, platform: 'ios', protection: 'biometry_current_set', signature: await k.sign(deviceKeyMessage('register', o.body.challenge, id)) });
    expect(r.status).toBe(200);
    r = await admin.post('/api/auth/device-key/register/verify', { challenge: o.body.challenge, keyId: keyId('pop2'), publicKey: k.spki, platform: 'ios', protection: 'biometry_current_set', signature: await k.sign(deviceKeyMessage('register', o.body.challenge, keyId('pop2'))) });
    expect(r.body.error.code).toBe('DEVICE_KEY_CHALLENGE_MISSING');
    const list = await admin.get('/api/auth/device-keys');
    expect(list.body.items.map((x: any) => x.keyId)).toContain(id);
  });

  it('a decision requiring Face ID is approved only with a fresh signature bound to that decision', async () => {
    const id = keyId('adm');
    const k = await enrol(admin, id);
    const d1 = await newBiometricDecision();
    // no biometric → refused (invariant 5)
    expect((await admin.post(`/api/decisions/${d1}/decide`, { action: 'approve' })).body.error.code).toBe('BIOMETRIC_REQUIRED');
    // challenge issued for a generic step-up cannot approve the decision
    const generic = await admin.post('/api/auth/device-key/authenticate/options', {});
    let res = await admin.post(`/api/decisions/${d1}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion: { keyId: id, challenge: generic.body.challenge, signature: await k.sign(deviceKeyMessage('authenticate', generic.body.challenge, id, d1)), decisionId: d1 } } });
    expect(res.body.error.code).toBe('DEVICE_KEY_WRONG_DECISION');
    // wrong signature
    let ch = await admin.post('/api/auth/device-key/authenticate/options', { decisionId: d1 });
    expect(ch.body).toMatchObject({ decisionId: d1 });
    expect(ch.body.keyIds).toContain(id);
    res = await admin.post(`/api/decisions/${d1}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion: { keyId: id, challenge: ch.body.challenge, signature: await k.sign('something else'), decisionId: d1 } } });
    expect(res.body.error.code).toBe('BIOMETRIC_FAILED');
    // a stolen session cannot use another user's key
    ch = await clerk.post('/api/auth/device-key/authenticate/options', { decisionId: d1 });
    res = await clerk.post(`/api/decisions/${d1}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion: { keyId: id, challenge: ch.body.challenge, signature: await k.sign(deviceKeyMessage('authenticate', ch.body.challenge, id, d1)), decisionId: d1 } } });
    expect(res.status).toBe(403);
    // valid
    ch = await admin.post('/api/auth/device-key/authenticate/options', { decisionId: d1 });
    const assertion = { keyId: id, challenge: ch.body.challenge, signature: await k.sign(deviceKeyMessage('authenticate', ch.body.challenge, id, d1)), decisionId: d1 };
    res = await admin.post(`/api/decisions/${d1}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion }, device: 'iPhone (uygulama)' });
    expect(res.status).toBe(200);
    const row = (await ownerSql('SELECT biometric_method, webauthn_credential_id, decided_device FROM decisions WHERE id = $1', [d1]))[0];
    expect(row).toMatchObject({ biometric_method: 'device_key', webauthn_credential_id: id, decided_device: 'iPhone (uygulama)' });
    // replay of the same signature on a new decision is refused
    const d2 = await newBiometricDecision();
    res = await admin.post(`/api/decisions/${d2}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion } });
    expect(res.status).toBe(403);
    // revoked key no longer works
    expect((await admin.post('/api/auth/device-key/revoke', { keyId: id })).body).toEqual({ ok: true, revoked: 1 });
    ch = await admin.post('/api/auth/device-key/authenticate/options', { decisionId: d2 });
    res = await admin.post(`/api/decisions/${d2}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion: { keyId: id, challenge: ch.body.challenge, signature: await k.sign(deviceKeyMessage('authenticate', ch.body.challenge, id, d2)), decisionId: d2 } } });
    expect(res.body.error.code).toBe('DEVICE_KEY_UNKNOWN');
    expect((await ownerSql('SELECT revoked_at FROM device_keys WHERE key_id = $1', [id]))[0].revoked_at).not.toBeNull();
    await admin.post(`/api/decisions/${d2}/decide`, { action: 'reject', reason: 'test' });
  });

  it('expired challenges are refused; the app role cannot delete keys', async () => {
    const id = keyId('exp');
    const k = await enrol(admin, id);
    const d = await newBiometricDecision();
    const ch = await admin.post('/api/auth/device-key/authenticate/options', { decisionId: d });
    clock.now = new Date(clock.now.getTime() + 3 * 60_000);
    const res = await admin.post(`/api/decisions/${d}/decide`, { action: 'approve', biometric: { method: 'device_key', assertion: { keyId: id, challenge: ch.body.challenge, signature: await k.sign(deviceKeyMessage('authenticate', ch.body.challenge, id, d)), decisionId: d } } });
    expect(res.body.error.code).toBe('DEVICE_KEY_CHALLENGE_MISSING');
    await expect(ownerSql(`SET ROLE mice_app; DELETE FROM device_keys WHERE key_id = '${id}'`)).rejects.toThrow();
    resetClock();
    await admin.post(`/api/decisions/${d}/decide`, { action: 'reject', reason: 'test' });
  });
});

describe('native push tokens', () => {
  const iosToken = 'ab'.repeat(32);
  const androidToken = 'fcm:APA91b-test_token-0123456789';

  it('registers tokens per platform (upsert, validation, status) and unregisters without DELETE', async () => {
    expect((await admin.get('/api/push/native/status')).status).toBe(200);
    expect((await admin.post('/api/push/native/register', { platform: 'ios', token: 'not-a-hex-token-but-long' })).body.error.code).toBe('PUSH_TOKEN_INVALID');
    expect((await admin.post('/api/push/native/register', { platform: 'windows', token: iosToken })).status).toBe(400);
    const a = await admin.post('/api/push/native/register', { platform: 'ios', token: iosToken, appId: 'com.worldmiceclub.app', deviceLabel: 'iPhone (uygulama)' });
    expect(a.status).toBe(200);
    const again = await admin.post('/api/push/native/register', { platform: 'ios', token: iosToken });
    expect(again.body.id).toBe(a.body.id);
    expect((await admin.post('/api/push/native/register', { platform: 'android', token: androidToken })).status).toBe(200);
    const rows = await ownerSql('SELECT platform, native_token, endpoint, p256dh, active FROM push_subscriptions WHERE id = $1', [a.body.id]);
    expect(rows[0]).toMatchObject({ platform: 'ios', native_token: iosToken, endpoint: nativeEndpoint('ios', iosToken), p256dh: null, active: true });
    // a native row without a token is refused by the DB
    await expect(ownerSql(`INSERT INTO push_subscriptions (tenant_id, user_id, endpoint, platform) VALUES ($1, $2, 'native://ios/x', 'ios')`, [t.tenantId, t.users.admin.id])).rejects.toThrow(/platform_fields/);
    // clerk cannot unregister admin's token
    expect((await clerk.post('/api/push/native/unregister', { token: androidToken })).body.deactivated).toBe(0);
  });

  it('critical notifications go to APNs + FCM; Unregistered deactivates the token', async () => {
    apnsCalls.length = 0;
    fcmSends.length = 0;
    await sys((ctx) => notify(ctx, { userIds: [t.users.admin.id], priority: 'critical', title: 'Ödeme onayı bekliyor', body: '5.000 EUR', entityType: 'decision' }));
    expect(apnsCalls).toHaveLength(1);
    expect(apnsCalls[0].path).toBe(`/3/device/${iosToken}`);
    expect(apnsCalls[0].body.aps.alert.title).toBe('Ödeme onayı bekliyor');
    expect(fcmSends).toHaveLength(1);
    expect(fcmSends[0].message).toMatchObject({ token: androidToken, android: { priority: 'HIGH' } });
    apnsStatus = 410;
    await sys((ctx) => notify(ctx, { userIds: [t.users.admin.id], priority: 'critical', title: 'X' }));
    const rows = await ownerSql(`SELECT active, deactivated_reason FROM push_subscriptions WHERE native_token = $1`, [iosToken]);
    expect(rows[0]).toMatchObject({ active: false, deactivated_reason: 'expired' });
    apnsStatus = 200;
    expect((await admin.post('/api/push/native/unregister', { token: androidToken })).body).toEqual({ ok: true, deactivated: 1 });
  });
});
