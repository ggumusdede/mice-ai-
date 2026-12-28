// Pilot blockers (docs/15 §9): production bootstrap, staff invites (password + SSO), KVKK aydınlatma metni link,
// worker heartbeat, AI-provider startup warning.
import { afterEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { DEFAULT_RULES, passwordProblem, isValidKvkkNoticeUrl } from '@mice/shared';
import { client, clock, makeWorld, ownerSql, scenarioSuite, type World } from './_scenario.js';
import { login } from '../helpers.js';
import { setIntegrationFetch } from '../../src/services/integrations-http.js';
import { bootstrapTenant, BootstrapError, parseArgs, slugify } from '../../src/db/bootstrap-tenant.js';
import { aiProviderWarning } from '../../src/config.js';
import { workerHeartbeat } from '../../src/routes/health.js';
import { sha256Hex } from '../../src/lib/crypto.js';

const IDP = 'https://idp.test';
const S = scenarioSuite({
  env: {
    SSO_GOOGLE_CLIENT_ID: 'gid', SSO_GOOGLE_CLIENT_SECRET: 'gsecret', SSO_GOOGLE_AUTH_URL: `${IDP}/authorize`, SSO_GOOGLE_TOKEN_URL: `${IDP}/token`,
  },
});
afterEach(() => setIntegrationFetch(null));

const OWNER_URL = process.env.MIGRATION_DATABASE_URL!;
const STRONG = 'Kirmizi-Lale-2027';
const tokenOf = (link: string) => link.split('/davet/')[1];
let n = 0;
const uniq = (p: string) => `${p}-${Date.now().toString(36)}-${n++}`;

describe('üretim açılış komutu (bootstrap)', () => {
  it('PILOT-01 tek gerçek acenta + ilk yönetici: varsayılan kurallar, demo verisi yok, şifre yok, tek kullanımlık kurulum bağlantısı', async () => {
    const slug = uniq('acme');
    const email = `${slug}@acme.example`;
    const r = await bootstrapTenant({ agency: 'Acme MICE Turizm', adminEmail: email, adminName: 'Ayşe Kurucu', baseCurrency: 'TRY', iata: 'no', slug },
      { ownerUrl: OWNER_URL, publicBaseUrl: 'https://app.example', now: clock.now });
    expect(r.status).toBe('created');
    expect(r.setupLink).toMatch(/^https:\/\/app\.example\/davet\/[A-Za-z0-9_-]{43}$/);
    const t = (await ownerSql('SELECT * FROM tenants WHERE id = $1', [r.tenantId]))[0];
    expect(t).toMatchObject({ slug, name: 'Acme MICE Turizm', base_currency: 'TRY', status: 'active' });
    // DEFAULT_RULES only (+ IATA answer); PRD v0.5 §20.12: empty lists, nothing copied
    const rules = await ownerSql('SELECT key, value FROM rules WHERE tenant_id = $1', [r.tenantId]);
    expect(rules.map((x) => x.key).sort()).toEqual(Object.keys(DEFAULT_RULES).sort());
    expect(rules.find((x) => x.key === 'iataStatus')!.value).toBe('non_iata');
    for (const table of ['checklist_questions', 'suppliers', 'customers', 'projects', 'price_history', 'fx_rates']) {
      expect([table, (await ownerSql(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1`, [r.tenantId]))[0].n]).toEqual([table, 0]);
    }
    const users = await ownerSql('SELECT * FROM users WHERE tenant_id = $1', [r.tenantId]);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ email, role: 'admin', authority_level: 'full', can_sign: true, active: false });
    expect(users[0].password_hash).not.toMatch(/^scrypt\$/);
    // the token itself is never stored — only its SHA-256
    const inv = (await ownerSql('SELECT * FROM user_invites WHERE tenant_id = $1', [r.tenantId]))[0];
    expect(inv).toMatchObject({ purpose: 'bootstrap', created_by: null, token_hash: sha256Hex(tokenOf(r.setupLink)) });
    expect(JSON.stringify(await ownerSql('SELECT * FROM audit_log WHERE tenant_id = $1', [r.tenantId]))).not.toContain(tokenOf(r.setupLink));
    // no login before the link is used (no default password)
    for (const pw of ['demo1234', '', 'admin']) {
      expect((await S.T.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: pw || 'x' } })).statusCode).toBe(401);
    }

    // idempotent: a second run refuses and changes nothing
    await expect(bootstrapTenant({ agency: 'Acme MICE Turizm', adminEmail: email, adminName: 'Ayşe Kurucu', slug }, { ownerUrl: OWNER_URL, publicBaseUrl: '' }))
      .rejects.toBeInstanceOf(BootstrapError);
    expect((await ownerSql('SELECT count(*)::int AS n FROM users WHERE tenant_id = $1', [r.tenantId]))[0].n).toBe(1);

    // --reissue-link: fresh link, the old one stops working
    const again = await bootstrapTenant({ agency: 'x', adminEmail: email, adminName: 'x', slug, reissueLink: true }, { ownerUrl: OWNER_URL, publicBaseUrl: 'https://app.example', now: clock.now });
    expect(again.status).toBe('reissued');
    const pub = client(S.T.app);
    expect((await pub.get(`/api/public/invite/${tokenOf(r.setupLink)}`)).body.error.code).toBe('INVITE_REVOKED');
    const view = await pub.get(`/api/public/invite/${tokenOf(again.setupLink)}`);
    expect(view.body).toMatchObject({ email, fullName: 'Ayşe Kurucu', agencyName: 'Acme MICE Turizm', role: 'admin', purpose: 'bootstrap', passwordLoginEnabled: true });

    // first login: password strength, then a session; the link is single use
    expect((await pub.post(`/api/public/invite/${tokenOf(again.setupLink)}/accept`, { password: 'kisa1' })).body.error.code).toBe('WEAK_PASSWORD');
    expect((await pub.post(`/api/public/invite/${tokenOf(again.setupLink)}/accept`, { password: 'parola12345' })).body.error.code).toBe('WEAK_PASSWORD');
    const acc = await pub.post(`/api/public/invite/${tokenOf(again.setupLink)}/accept`, { password: STRONG });
    expect(acc.status).toBe(200);
    expect(acc.body.user).toMatchObject({ email, role: 'admin', active: true, invitePending: false });
    const me = await client(S.T.app, acc.body.token).get('/api/auth/me');
    expect(me.body.tenant.name).toBe('Acme MICE Turizm');
    expect((await pub.post(`/api/public/invite/${tokenOf(again.setupLink)}/accept`, { password: STRONG })).body.error.code).toBe('INVITE_USED');
    await login(S.T.app, email, STRONG);
    // after acceptance a new link is refused (not a password reset)
    await expect(bootstrapTenant({ agency: 'x', adminEmail: email, adminName: 'x', slug, reissueLink: true }, { ownerUrl: OWNER_URL, publicBaseUrl: '' })).rejects.toThrow(/zaten açtı/);
  });

  it('PILOT-02 yarım kalan kurulum tamamlanır; kayıtlı e-posta reddedilir; argüman doğrulama', async () => {
    const slug = uniq('yarim');
    await ownerSql('INSERT INTO tenants (name, slug) VALUES ($1, $2)', ['Yarım Acenta', slug]);
    const r = await bootstrapTenant({ agency: 'Yarım Acenta', adminEmail: `${slug}@x.example`, adminName: 'Y', slug }, { ownerUrl: OWNER_URL, publicBaseUrl: '' });
    expect(r.status).toBe('resumed');
    expect(r.setupLink.startsWith('/davet/')).toBe(true);
    const w = await makeWorld(S, 'pilot02');
    await expect(bootstrapTenant({ agency: 'B', adminEmail: w.user('clerk').email, adminName: 'B', slug: uniq('b') }, { ownerUrl: OWNER_URL, publicBaseUrl: '' }))
      .rejects.toThrow(/başka bir kullanıcıda/);

    expect(parseArgs(['--agency', 'Çağrı Öğün Turizm', '--admin-email', 'A@B.com', '--admin-name', 'A B', '--base-currency', 'tl', '--iata', 'yes']))
      .toMatchObject({ agency: 'Çağrı Öğün Turizm', adminEmail: 'a@b.com', baseCurrency: 'TRY', iata: 'yes', slug: 'cagri-ogun-turizm', reissueLink: false });
    expect(slugify('İstanbul Kongre & Etkinlik')).toBe('istanbul-kongre-etkinlik');
    expect(() => parseArgs(['--agency', 'A'])).toThrow(BootstrapError);
    expect(() => parseArgs(['--agency', 'A', '--admin-email', 'nope', '--admin-name', 'B'])).toThrow(/Geçersiz e-posta/);
    expect(() => parseArgs(['--agency', 'A', '--admin-email', 'a@b.co', '--admin-name', 'B', '--base-currency', 'GBP'])).toThrow(/base-currency/);
  });
});

describe('kullanıcı daveti (POST /api/users)', () => {
  it('PILOT-03 yönetici davet eder: pasif kullanıcı, kendi adresinden insan onaylı e-posta, tek kullanımlık + süreli bağlantı', async () => {
    const w = await makeWorld(S, 'pilot03');
    const email = `${uniq('yeni')}@${w.t.domain}`;
    const before = w.mails.length;
    const r = await w.admin.post('/api/users', { fullName: 'Yeni Satışçı', email: email.toUpperCase(), role: 'clerk_sales', authorityLevel: 'scoped', languages: ['tr', 'en'] });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ email, role: 'clerk_sales', authorityLevel: 'scoped', active: false, invitePending: true });
    const token = tokenOf(r.body.inviteLink);
    // e-mail: from the admin's own address, not autonomous, link only in the outgoing copy
    const mail = w.mails.slice(before).find((m) => m.to === email)!;
    expect(mail.from).toBe(w.user('admin').email);
    expect(mail.autonomous ?? false).toBe(false);
    expect(mail.systemNotice ?? null).toBeNull();
    expect(mail.body).toContain(`/davet/${token}`);
    const out = (await ownerSql(`SELECT * FROM outbox WHERE tenant_id = $1 AND to_address = $2`, [w.t.tenantId, email]))[0];
    expect(out).toMatchObject({ from_address: w.user('admin').email, autonomous: false, system_notice: null });
    expect(out.body).not.toContain(token);
    expect((await ownerSql('SELECT token_hash FROM user_invites WHERE user_id = $1', [r.body.user.id]))[0].token_hash).toBe(sha256Hex(token));
    // listed as pending; cannot log in; admin cannot just switch it on
    expect((await w.admin.get('/api/users')).body.items.find((u: any) => u.id === r.body.user.id).invitePending).toBe(true);
    expect((await S.T.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: STRONG } })).statusCode).toBe(401);
    expect((await w.admin.patch(`/api/users/${r.body.user.id}`, { active: true })).body.error.code).toBe('INVITE_PENDING');

    // accept → active, logged in; audit trail of the invite + activation
    const acc = await w.pub.post(`/api/public/invite/${token}/accept`, { password: STRONG });
    expect(acc.status).toBe(200);
    expect(acc.body.user).toMatchObject({ email, active: true, role: 'clerk_sales' });
    expect((await client(S.T.app, acc.body.token).get('/api/auth/me')).status).toBe(200);
    expect((await w.pub.post(`/api/public/invite/${token}/accept`, { password: STRONG })).body.error.code).toBe('INVITE_USED');
    expect((await w.pub.get(`/api/public/invite/${token}`)).status).toBe(410);
    const audit = await ownerSql(`SELECT entity, action FROM audit_log WHERE tenant_id = $1 AND entity IN ('users', 'user_invites')
      AND entity_id IN ($2::text, (SELECT id::text FROM user_invites WHERE user_id::text = $2::text))`, [w.t.tenantId, r.body.user.id]);
    expect(audit.filter((a) => a.entity === 'user_invites').length).toBeGreaterThanOrEqual(2);
    expect(audit.filter((a) => a.entity === 'users').length).toBeGreaterThanOrEqual(2);
    // the DB refuses re-opening a used invite
    await expect(ownerSql(`UPDATE user_invites SET accepted_at = NULL WHERE user_id = $1`, [r.body.user.id])).rejects.toThrow(/already used/);
    // the address is taken now
    expect((await w.admin.post('/api/users', { fullName: 'X', email, role: 'field' })).body.error.code).toBe('EMAIL_TAKEN');
    expect((await w.admin.post('/api/users', { fullName: 'X', email: w.user('ops').email, role: 'field' })).body.error.code).toBe('EMAIL_TAKEN');
  });

  it('PILOT-04 süresi dolan / yenilenen bağlantı; yetkisiz roller 403; mali müşavir salt okur', async () => {
    const w = await makeWorld(S, 'pilot04');
    const email = `${uniq('gec')}@${w.t.domain}`;
    const first = await w.admin.post('/api/users', { fullName: 'Geç Kalan', email, role: 'clerk_ops' });
    clock.now = new Date(clock.now.getTime() + 73 * 3_600_000);
    expect((await w.pub.post(`/api/public/invite/${tokenOf(first.body.inviteLink)}/accept`, { password: STRONG })).body.error.code).toBe('INVITE_EXPIRED');
    // re-invite: a new link, the old one revoked
    const second = await w.admin.post('/api/users', { fullName: 'Geç Kalan', email, role: 'clerk_ops' });
    expect(second.body.user.id).toBe(first.body.user.id);
    expect((await w.pub.get(`/api/public/invite/${tokenOf(first.body.inviteLink)}`)).body.error.code).toBe('INVITE_REVOKED');
    expect((await w.pub.get(`/api/public/invite/${tokenOf(second.body.inviteLink)}`)).status).toBe(200);
    expect((await w.pub.get(`/api/public/invite/${'x'.repeat(43)}`)).status).toBe(404);

    for (const k of ['clerk', 'ops', 'field', 'finance'] as const) {
      expect((await w.as[k].post('/api/users', { fullName: 'X', email: `${uniq(k)}@${w.t.domain}`, role: 'admin' })).status).toBe(403);
    }
    // read-only accountant: may list, may not invite
    const accEmail = `${uniq('mm')}@${w.t.domain}`;
    await ownerSql(`INSERT INTO users (tenant_id, email, password_hash, full_name, role) SELECT tenant_id, $2, password_hash, 'Mali Müşavir', 'accountant' FROM users WHERE id = $1`, [w.user('admin').id, accEmail]);
    const mm = client(S.T.app, await login(S.T.app, accEmail));
    expect((await mm.post('/api/users', { fullName: 'X', email: `${uniq('z')}@${w.t.domain}`, role: 'clerk_sales' })).status).toBe(403);
    expect((await ownerSql('SELECT count(*)::int AS n FROM users WHERE tenant_id = $1 AND full_name = $2', [w.t.tenantId, 'X']))[0].n).toBe(0);
  });

  it('PILOT-05 SSO hesabı daveti aynı e-postayla Google girişi yaparak kabul eder', async () => {
    const w = await makeWorld(S, 'pilot05');
    const email = `${uniq('sso')}@${w.t.domain}`;
    const inv = await w.admin.post('/api/users', { fullName: 'SSO Kişi', email, role: 'clerk_sales' });
    const out = await ssoLogin(w, email);
    const code = out.location.searchParams.get('code');
    expect(out.location.searchParams.get('error')).toBeNull();
    const ex = await w.pub.post('/api/auth/sso/exchange', { code, verifier: out.verifier });
    expect(ex.status).toBe(200);
    expect(ex.body.user).toMatchObject({ id: inv.body.user.id, active: true });
    expect((await ownerSql('SELECT accepted_via FROM user_invites WHERE user_id = $1', [inv.body.user.id]))[0].accepted_via).toBe('google');
    expect((await w.pub.get(`/api/public/invite/${tokenOf(inv.body.inviteLink)}`)).body.error.code).toBe('INVITE_USED');
    // a deactivated (not invited) account still cannot sign in via SSO
    await w.admin.patch(`/api/users/${w.user('field').id}`, { active: false });
    const blocked = await ssoLogin(w, w.user('field').email);
    expect(blocked.location.searchParams.get('error')).toBe('no_account');
  });
});

describe('KVKK aydınlatma metni linki, worker sağlığı, AI uyarısı', () => {
  it('PILOT-06 kvkkNoticeUrl kuralı: boş → nötr metin; yönetici https link girer; geçersiz link reddedilir', async () => {
    const w = await makeWorld(S, 'pilot06');
    const token = randomBytes(32).toString('base64url');
    await ownerSql(`INSERT INTO public_tokens (tenant_id, purpose, token_hash, entity_type, entity_id) VALUES ($1, 'rooming', $2, 'project', gen_random_uuid())`, [w.t.tenantId, sha256Hex(token)]);
    expect((await w.pub.get(`/api/public/kvkk-notice/rooming/${token}`)).body).toEqual({ url: null, agencyName: `Test pilot06` });
    expect((await w.admin.patch('/api/rules', { kvkkNoticeUrl: 'javascript:alert(1)' })).body.error.code).toBe('INVALID_RULE_VALUE');
    expect((await w.admin.patch('/api/rules', { kvkkNoticeUrl: 'http://acenta.example/kvkk' })).body.error.code).toBe('INVALID_RULE_VALUE');
    expect((await w.clerk.patch('/api/rules', { kvkkNoticeUrl: 'https://acenta.example/kvkk' })).status).toBe(403);
    await w.rules({ kvkkNoticeUrl: 'https://acenta.example/kvkk' });
    expect((await w.pub.get(`/api/public/kvkk-notice/rooming/${token}`)).body.url).toBe('https://acenta.example/kvkk');
    expect((await w.pub.get(`/api/public/kvkk-notice/quote/${token}`)).status).toBe(404); // wrong kind
    expect(isValidKvkkNoticeUrl('')).toBe(true);
    expect(isValidKvkkNoticeUrl('http://localhost:5173/kvkk')).toBe(true);
    expect(passwordProblem('Kirmizi-Lale-2027', 'ayse@x.com')).toBeNull();
    expect(passwordProblem('ayse2027abc', 'ayse@x.com')).toMatch(/e-posta/);
  });

  it('PILOT-07 worker kalp atışı: tur sonunda yazılır; /api/ready bilgi verir, /api/health/worker eskiyince 503', async () => {
    const w = await makeWorld(S, 'pilot07');
    await w.worker(new Date());
    // the newest pass across all tenants of this (shared) test DB — other suites run the worker on fixed future clocks
    const latest = new Date((await ownerSql('SELECT max(last_run_at) AS t FROM worker_heartbeats'))[0].t);
    expect(await workerHeartbeat(new Date(latest.getTime() + 60_000), 300_000)).toMatchObject({ stale: false, ageSeconds: 60 });
    expect(await workerHeartbeat(new Date(latest.getTime() + 16 * 60_000), 300_000)).toMatchObject({ stale: true, ageSeconds: 960 });
    expect((await workerHeartbeat(new Date(latest.getTime() + 16 * 60_000), 600_000)).stale).toBe(false); // 3 × interval
    expect((await workerHeartbeat(new Date(latest.getTime() + 120_000), 300_000, { WORKER_STALE_SECONDS: '60' })).stale).toBe(true);
    const h = await S.T.app.inject({ method: 'GET', url: '/api/health/worker' });
    expect(h.statusCode).toBe(h.json().stale ? 503 : 200);
    const ready = await S.T.app.inject({ method: 'GET', url: '/api/ready' });
    expect(ready.statusCode).toBe(200); // informational only: a stale worker never makes the API unready
    expect(ready.json().worker).toHaveProperty('lastRunAt');
    expect((await ownerSql('SELECT count(*)::int AS n FROM worker_heartbeats WHERE tenant_id = $1', [w.t.tenantId]))[0].n).toBe(1);
  });

  it('PILOT-08 üretimde AI_PROVIDER=mock (veya anahtarsız) açılışta uyarı verir', () => {
    expect(aiProviderWarning({ NODE_ENV: 'production', AI_PROVIDER: 'mock', ANTHROPIC_API_KEY: 'k' })).toMatch(/MOCK/);
    expect(aiProviderWarning({ NODE_ENV: 'production', AI_PROVIDER: 'claude' })).toMatch(/ANTHROPIC_API_KEY/);
    expect(aiProviderWarning({ NODE_ENV: 'production', AI_PROVIDER: 'claude', ANTHROPIC_API_KEY: 'k' })).toBeNull();
    expect(aiProviderWarning({ NODE_ENV: 'development', AI_PROVIDER: 'mock' })).toBeNull();
  });
});

// ------------------------------------------------------------------ SSO helper (mock IdP, as in v05-rules-b)
const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
async function ssoLogin(w: World, email: string) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const start = await w.T.app.inject({ method: 'GET', url: `/api/auth/sso/google/start?client=web&challenge=${challenge}` });
  const auth = new URL(start.headers.location as string);
  const nonce = auth.searchParams.get('nonce')!;
  setIntegrationFetch(async () => new Response(JSON.stringify({
    access_token: 'at', token_type: 'Bearer',
    id_token: idToken({ iss: 'https://accounts.google.com', aud: 'gid', exp: Math.floor(Date.now() / 1000) + 3600, nonce, email, email_verified: true }),
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const cb = await w.T.app.inject({ method: 'GET', url: `/api/auth/sso/google/callback?code=idp-code&state=${encodeURIComponent(auth.searchParams.get('state')!)}` });
  return { location: new URL(cb.headers.location as string, 'http://app.test'), verifier };
}
