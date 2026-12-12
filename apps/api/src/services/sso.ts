// PRD v0.5 §20.13 / §23-10 — "Google / Microsoft hesabıyla giriş" (OpenID Connect, authorization code + PKCE).
//
//  GET  /api/auth/sso/:provider/start?client=web|mobile&challenge=<S256 of the client's verifier>
//       → 302 to the IdP. `state` = HMAC-signed {provider, nonce, client, challenge, exp} (stateless); the PKCE verifier sent to the
//         IdP is derived from the nonce with a server key (never leaves the server); `nonce` is bound into the ID token.
//  GET  /api/auth/sso/:provider/callback?code&state
//       → code exchanged at the token endpoint (server-to-server, TLS, client secret) → ID token claims checked (iss, aud, exp,
//         nonce, verified e-mail; Microsoft personal accounts refused). The token comes straight from the IdP's token endpoint
//         over TLS, so per OIDC Core §3.1.3.7(6) TLS server validation replaces the signature check [Doğrulanmalı: güvenlik
//         incelemesi — JWKS imza doğrulaması eklenebilir].
//       → the user is found by VERIFIED e-mail (existing account only — SSO never creates users), active tenant, provider allowed
//         by the agency rule `ssoProviders`, corporate-account check (S-09, same rule as the mailbox connection).
//       → a one-time login code (60 s, hash stored) is handed back: web → <PUBLIC_BASE_URL>/giris/sso?code=…, mobile →
//         worldmiceclub://auth/sso?code=… (system browser / ASWebAuthenticationSession / Custom Tabs + deep link; never a WebView).
//  POST /api/auth/sso/exchange {code, verifier} → the normal session JWT (same token_version revocation, same 8 h TTL).
//  Password login stays (rule passwordLoginEnabled); WebAuthn / device-key step-up for money approvals is unchanged.
import { acceptInviteViaSso } from './invites.js';
import { createHash, randomBytes } from 'node:crypto';
import type { SsoProvider, User } from '@mice/shared';
import type { AppDeps } from '../context.js';
import { withTenant, withoutTenant } from '../db/pool.js';
import { sha256Hex } from '../lib/crypto.js';
import { mapUser } from '../lib/mappers.js';
import { purposeKey, signToken, verifyToken } from '../lib/signed-token.js';
import { formBody, httpCall } from './integrations-http.js';
import { assertCorporateMailbox } from './mail-accounts.js';
import { loadRules } from './rules.js';

export const SSO_PROVIDERS: SsoProvider[] = ['google', 'microsoft'];
/** Microsoft personal accounts (outlook.com / hotmail) — corporate accounts only (S-09). */
const MS_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

export interface SsoProviderConfig { clientId: string; clientSecret: string; authUrl: string; tokenUrl: string; issuer: string; scopes: string[]; extraAuthParams: Record<string, string> }
export interface SsoConfig { google: SsoProviderConfig | null; microsoft: SsoProviderConfig | null; redirectBase: string; webReturn: string; mobileReturn: string; timeoutMs: number }

export function loadSsoConfig(env: Record<string, string | undefined> = process.env): SsoConfig {
  const gId = env.SSO_GOOGLE_CLIENT_ID ?? env.OAUTH_GOOGLE_CLIENT_ID;
  const gSecret = env.SSO_GOOGLE_CLIENT_SECRET ?? env.OAUTH_GOOGLE_CLIENT_SECRET;
  const mId = env.SSO_MICROSOFT_CLIENT_ID ?? env.OAUTH_MICROSOFT_CLIENT_ID;
  const mSecret = env.SSO_MICROSOFT_CLIENT_SECRET ?? env.OAUTH_MICROSOFT_CLIENT_SECRET;
  const tenant = encodeURIComponent(env.SSO_MICROSOFT_TENANT ?? env.OAUTH_MICROSOFT_TENANT ?? 'organizations');
  const publicBase = (env.PUBLIC_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  return {
    google: gId && gSecret ? {
      clientId: gId, clientSecret: gSecret,
      authUrl: env.SSO_GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: env.SSO_GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
      issuer: env.SSO_GOOGLE_ISSUER ?? 'https://accounts.google.com',
      scopes: ['openid', 'email', 'profile'], extraAuthParams: { prompt: 'select_account' },
    } : null,
    microsoft: mId && mSecret ? {
      clientId: mId, clientSecret: mSecret,
      authUrl: env.SSO_MICROSOFT_AUTH_URL ?? `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      tokenUrl: env.SSO_MICROSOFT_TOKEN_URL ?? `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      // {tid} = the user's directory (multi-tenant "organizations" endpoint)
      issuer: env.SSO_MICROSOFT_ISSUER ?? 'https://login.microsoftonline.com/{tid}/v2.0',
      scopes: ['openid', 'email', 'profile'], extraAuthParams: { prompt: 'select_account', response_mode: 'query' },
    } : null,
    redirectBase: (env.SSO_REDIRECT_BASE ?? publicBase).replace(/\/$/, ''),
    webReturn: `${publicBase}/giris/sso`,
    mobileReturn: env.SSO_MOBILE_RETURN ?? 'worldmiceclub://auth/sso',
    timeoutMs: Number(env.SSO_TIMEOUT_MS ?? 15_000),
  };
}

export class SsoError extends Error {
  constructor(public reason: string, detail?: string) { super(detail ?? reason); }
}

interface StatePayload { p: SsoProvider; n: string; c: 'web' | 'mobile'; ch: string; e: number }
const stateKey = (secret: string) => purposeKey(secret, 'sso-state');
const pkceVerifier = (secret: string, nonce: string) => createHash('sha256').update(purposeKey(secret, 'sso-pkce')).update(nonce).digest('base64url');
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');
export const redirectUriFor = (cfg: SsoConfig, p: SsoProvider) => `${cfg.redirectBase}/api/auth/sso/${p}/callback`;

export function providerCfg(cfg: SsoConfig, p: SsoProvider): SsoProviderConfig {
  const c = p === 'google' ? cfg.google : cfg.microsoft;
  if (!c) throw new SsoError('not_configured');
  return c;
}

/** IdP authorization URL (the browser / system browser is sent there). */
export function ssoStartUrl(deps: AppDeps, cfg: SsoConfig, p: SsoProvider, q: { client: 'web' | 'mobile'; challenge: string }): string {
  const c = providerCfg(cfg, p);
  if (!/^[A-Za-z0-9_-]{43}$/.test(q.challenge)) throw new SsoError('invalid_challenge');
  const nonce = randomBytes(16).toString('base64url');
  const state = signToken(stateKey(deps.config.jwtSecret), { p, n: nonce, c: q.client, ch: q.challenge, e: Math.floor(deps.now().getTime() / 1000) + 600 } satisfies StatePayload);
  const u = new URL(c.authUrl);
  const params: Record<string, string> = {
    response_type: 'code', client_id: c.clientId, redirect_uri: redirectUriFor(cfg, p), scope: c.scopes.join(' '), state, nonce,
    code_challenge: s256(pkceVerifier(deps.config.jwtSecret, nonce)), code_challenge_method: 'S256', ...c.extraAuthParams,
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new SsoError('invalid_id_token');
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new SsoError('invalid_id_token');
  }
}

/** ID token claims → verified, lower-cased e-mail. Throws SsoError. Exported for unit tests. */
export function verifiedEmail(p: SsoProvider, c: SsoProviderConfig, claims: Record<string, unknown>, nonce: string, nowSec: number): string {
  const aud = claims.aud;
  if (!(aud === c.clientId || (Array.isArray(aud) && aud.includes(c.clientId)))) throw new SsoError('invalid_audience');
  if (typeof claims.exp !== 'number' || claims.exp < nowSec - 60) throw new SsoError('id_token_expired');
  if (claims.nonce !== nonce) throw new SsoError('invalid_nonce');
  const iss = String(claims.iss ?? '');
  if (p === 'google') {
    if (iss !== c.issuer && !(c.issuer === 'https://accounts.google.com' && iss === 'accounts.google.com')) throw new SsoError('invalid_issuer');
    if (claims.email_verified !== true && claims.email_verified !== 'true') throw new SsoError('email_not_verified');
    if (typeof claims.email !== 'string') throw new SsoError('no_email');
    return claims.email.trim().toLowerCase();
  }
  const tid = String(claims.tid ?? '');
  if (iss !== c.issuer.replace('{tid}', tid)) throw new SsoError('invalid_issuer');
  if (tid === MS_CONSUMER_TENANT) throw new SsoError('personal_account_blocked');
  // Entra ID: `email` is the directory's mail attribute (admin-managed); preferred_username is the UPN [Doğrulanmalı: xms_edov]
  const email = typeof claims.email === 'string' ? claims.email : typeof claims.preferred_username === 'string' ? claims.preferred_username : null;
  if (!email || !email.includes('@')) throw new SsoError('no_email');
  return email.trim().toLowerCase();
}

/** Adds query parameters to an absolute or a same-origin relative ("/giris/sso") URL. */
export function withParams(target: string, params: Record<string, string>): string {
  const u = new URL(target, 'http://relative.invalid');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return target.startsWith('/') ? `${u.pathname}${u.search}` : u.toString();
}

/** Callback: returns the URL to send the browser / app to (code or error). Never throws. */
export async function ssoCallback(deps: AppDeps, cfg: SsoConfig, p: SsoProvider, q: { code?: string; state?: string; error?: string }): Promise<string> {
  const secret = deps.config.jwtSecret;
  const s = verifyToken<StatePayload>(stateKey(secret), q.state ?? '');
  const back = (client: 'web' | 'mobile', params: Record<string, string>) => withParams(client === 'mobile' ? cfg.mobileReturn : cfg.webReturn, params);
  if (!s || s.p !== p || typeof s.e !== 'number' || typeof s.n !== 'string') return back('web', { error: 'invalid_state' });
  const client = s.c === 'mobile' ? 'mobile' : 'web';
  try {
    if (s.e * 1000 < deps.now().getTime()) throw new SsoError('state_expired');
    if (q.error) throw new SsoError('denied', q.error);
    if (!q.code || q.code.length > 4096) throw new SsoError('missing_code');
    const c = providerCfg(cfg, p);
    const r = await httpCall(c.tokenUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: formBody({ grant_type: 'authorization_code', code: q.code, redirect_uri: redirectUriFor(cfg, p), client_id: c.clientId, client_secret: c.clientSecret, code_verifier: pkceVerifier(secret, s.n) }),
    }, cfg.timeoutMs);
    const tok = (r.json ?? {}) as { id_token?: string };
    if (r.status !== 200 || !tok.id_token) throw new SsoError('token_exchange_failed', `status ${r.status}`);
    const email = verifiedEmail(p, c, decodeJwtPayload(tok.id_token), s.n, Math.floor(deps.now().getTime() / 1000));
    const found = await withoutTenant((db) => db.query('SELECT * FROM auth_lookup_user($1)', [email]).then((x) => x.rows[0]));
    // an invited user (inactive, link not used) accepts the invite by signing in with the same verified address (pilot)
    if (!found) throw new SsoError('no_account');
    const code = `${found.tenant_id}.${randomBytes(24).toString('base64url')}`;
    await withTenant(found.tenant_id, { type: 'user', id: found.user_id }, async (db) => {
      // first, so a deactivated account still answers no_account (a later refusal rolls the acceptance back)
      if (!found.active && !(await acceptInviteViaSso(db, found.user_id, p, deps.now()))) throw new SsoError('no_account');
      const rules = await loadRules(db);
      if (!(rules.ssoProviders ?? []).includes(p)) throw new SsoError('provider_disabled');
      try {
        await assertCorporateMailbox(db, found.user_id, email);
      } catch {
        throw new SsoError('personal_account_blocked');
      }
      await db.query(
        `INSERT INTO sso_login_codes (tenant_id, user_id, provider, token_hash, client_challenge, client, email, expires_at) VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7)`,
        [found.user_id, p, sha256Hex(code), s.ch, client, email, new Date(deps.now().getTime() + 60_000)]);
      await db.query('UPDATE users SET last_sso_provider = $2 WHERE id = $1', [found.user_id, p]);
    });
    return back(client, { code });
  } catch (e) {
    return back(client, { error: e instanceof SsoError ? e.reason : 'sso_failed' });
  }
}

/** One-time code + the client's PKCE verifier → user (the route signs the session JWT). */
export async function ssoExchange(deps: AppDeps, b: { code: string; verifier: string }): Promise<{ user: User; tokenVersion: number } | null> {
  const dot = b.code.indexOf('.');
  const tenantId = b.code.slice(0, dot);
  if (dot <= 0 || !/^[0-9a-f-]{36}$/.test(tenantId)) return null;
  return withTenant(tenantId, { type: 'system', id: null }, async (db) => {
    const row = (await db.query('SELECT * FROM sso_login_codes WHERE token_hash = $1 FOR UPDATE', [sha256Hex(b.code)])).rows[0];
    if (!row || row.used_at || new Date(row.expires_at) < deps.now() || s256(b.verifier) !== row.client_challenge) return null;
    await db.query('UPDATE sso_login_codes SET used_at = $2 WHERE id = $1', [row.id, deps.now()]);
    const u = (await db.query(`SELECT u.* FROM users u JOIN tenants t ON t.id = u.tenant_id AND t.status = 'active' WHERE u.id = $1 AND u.active`, [row.user_id])).rows[0];
    if (!u) return null;
    return { user: mapUser(u), tokenVersion: Number(u.token_version ?? 0) };
  });
}
