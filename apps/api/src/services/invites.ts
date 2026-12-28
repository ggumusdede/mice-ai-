// Staff invites and the first-admin setup link (pilot, docs/15 §9 #1–#2).
//   - A team member is created INACTIVE with an unusable password hash; a single-use, expiring link (only its SHA-256 is stored,
//     like public tokens) lets them set a password (strength check) or sign in once via SSO with the same e-mail → active.
//   - The invite e-mail is a human-initiated send: the admin's "Davet et" click is the approval and the message leaves from the
//     admin's own address (never autonomous, ana çatı 6). The bootstrap command prints the first admin's link to stdout instead.
//   - Every change is recorded by the audit_row trigger on users / user_invites (hashes and password hashes are redacted).
import {
  INVITE_TTL_HOURS, passwordProblem, type AuthorityLevel, type InviteUserInput, type InviteUserResponse, type InviteView, type Language, type Role,
} from '@mice/shared';
import type { Db } from '../db/pool.js';
import { withoutTenant } from '../db/pool.js';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { hashPassword, newPublicToken, PENDING_PASSWORD_HASH, sha256Hex } from '../lib/crypto.js';
import { mapUser } from '../lib/mappers.js';
import { badRequest, conflict, forbidden, gone, notFound } from '../errors.js';
import { loadRules } from './rules.js';
import { assertNoHeaderBreak } from './drafts.js';

export { PENDING_PASSWORD_HASH };

export function inviteLink(publicBaseUrl: string, token: string): string {
  return `${publicBaseUrl}/davet/${token}`;
}

/** New single-use link for a user; earlier open links of the same user are revoked. Runs in the tenant's transaction. */
export async function issueInvite(db: Db, o: { userId: string; purpose: 'invite' | 'bootstrap'; createdBy: string | null; now: Date; ttlHours?: number }): Promise<{ token: string; expiresAt: Date }> {
  await db.query('UPDATE user_invites SET revoked_at = $2 WHERE user_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL', [o.userId, o.now]);
  const { token, hash } = newPublicToken();
  const expiresAt = new Date(o.now.getTime() + (o.ttlHours ?? INVITE_TTL_HOURS) * 3_600_000);
  await db.query(
    `INSERT INTO user_invites (tenant_id, user_id, token_hash, purpose, created_by, expires_at) VALUES (app_tenant_id(), $1, $2, $3, $4, $5)`,
    [o.userId, hash, o.purpose, o.createdBy, expiresAt]);
  return { token, expiresAt };
}

/** Creates the (inactive) user row. The e-mail must be free across all tenants (login is by e-mail). */
export async function createPendingUser(db: Db, u: { fullName: string; email: string; role: Role; authorityLevel: AuthorityLevel; canSign: boolean; languages: Language[] }): Promise<Record<string, any>> {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, email, password_hash, full_name, role, authority_level, can_sign, languages, active)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, false) RETURNING *`,
    [u.email, PENDING_PASSWORD_HASH, u.fullName, u.role, u.authorityLevel, u.canSign, u.languages]);
  return rows[0];
}

/** POST /api/users — admin only (checked by the route). Re-inviting a still-pending user issues a fresh link. */
export async function inviteUser(ctx: Ctx, input: InviteUserInput): Promise<InviteUserResponse> {
  const admin = requireUser(ctx);
  const email = input.email.trim().toLowerCase();
  assertNoHeaderBreak(email, input.fullName);
  // global lookup (SECURITY DEFINER) — the unique index is global; never insert into an aborted transaction
  const existing = (await ctx.db.query('SELECT * FROM auth_lookup_user($1)', [email])).rows[0];
  let row: Record<string, any>;
  if (existing) {
    const own = (await ctx.db.query('SELECT * FROM users WHERE id = $1', [existing.user_id])).rows[0];
    if (!own || own.active || own.password_hash !== PENDING_PASSWORD_HASH) throw conflict('Bu e-posta adresiyle bir kullanıcı zaten var', 'EMAIL_TAKEN');
    row = (await ctx.db.query(
      `UPDATE users SET full_name = $2, role = $3, authority_level = $4, can_sign = $5, languages = $6 WHERE id = $1 RETURNING *`,
      [own.id, input.fullName, input.role, input.authorityLevel ?? 'all_need_approval', input.canSign ?? false, input.languages ?? ['tr']])).rows[0];
  } else {
    row = await createPendingUser(ctx.db, {
      fullName: input.fullName, email, role: input.role, authorityLevel: input.authorityLevel ?? 'all_need_approval',
      canSign: input.canSign ?? false, languages: input.languages ?? ['tr'],
    });
  }
  const { token, expiresAt } = await issueInvite(ctx.db, { userId: row.id, purpose: 'invite', createdBy: admin.id, now: ctx.now() });
  const link = inviteLink(ctx.deps.config.publicBaseUrl, token);
  const agency = (await ctx.db.query('SELECT name FROM tenants WHERE id = app_tenant_id()')).rows[0]?.name ?? '';
  // human-initiated (the admin's click), from the admin's own address — not autonomous, not a system notice
  await ctx.deps.email.send(ctx.db, {
    tenantId: ctx.tenantId, channel: 'email', from: admin.email, to: email,
    subject: `${agency} — MICE AI Operations OS daveti`,
    body: [
      `Merhaba ${input.fullName},`,
      '',
      `${admin.fullName} sizi ${agency} ekibine davet etti. Hesabınızı açmak için bağlantıya tıklayın:`,
      link,
      '',
      `Bağlantı tek kullanımlıktır ve ${INVITE_TTL_HOURS} saat geçerlidir. Şifrenizi belirledikten sonra uygulama sizden`,
      'Face ID / cihaz anahtarı eklemenizi isteyecek. Google / Microsoft hesabınız açıksa aynı e-posta ile de giriş yapabilirsiniz.',
      '',
      'Bu daveti beklemiyorsanız bu e-postayı yok sayın.',
      '',
      admin.fullName,
    ].join('\n'),
    secrets: [token],
  });
  return { user: mapUser(row), inviteLink: link, expiresAt: expiresAt.toISOString(), emailSent: true };
}

/** Token → tenant + invite (by hash). Unknown → 404. */
export async function resolveInvite(token: string): Promise<{ tenant_id: string; invite_id: string }> {
  const hit = await withoutTenant((db) => db.query('SELECT tenant_id, invite_id FROM resolve_user_invite($1)', [sha256Hex(token)]).then((r) => r.rows[0]));
  if (!hit) throw notFound('Davet');
  return hit;
}

async function usableInvite(ctx: Ctx, inviteId: string, lock = false): Promise<Record<string, any>> {
  const inv = (await ctx.db.query(`SELECT * FROM user_invites WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [inviteId])).rows[0];
  if (!inv) throw notFound('Davet');
  if (inv.accepted_at) throw gone('Bu davet bağlantısı zaten kullanıldı', 'INVITE_USED');
  if (inv.revoked_at) throw gone('Bu davet bağlantısı geçersiz (yenisi gönderildi veya geri alındı)', 'INVITE_REVOKED');
  if (new Date(inv.expires_at) <= ctx.now()) throw gone('Davet bağlantısının süresi doldu; yöneticinizden yeni davet isteyin', 'INVITE_EXPIRED');
  return inv;
}

export async function inviteView(ctx: Ctx, inviteId: string): Promise<InviteView> {
  const inv = await usableInvite(ctx, inviteId);
  const u = (await ctx.db.query('SELECT * FROM users WHERE id = $1', [inv.user_id])).rows[0];
  const agency = (await ctx.db.query('SELECT name FROM tenants WHERE id = app_tenant_id()')).rows[0]?.name ?? '';
  const rules = await loadRules(ctx.db);
  return {
    email: u.email, fullName: u.full_name, agencyName: agency, role: u.role, expiresAt: new Date(inv.expires_at).toISOString(), purpose: inv.purpose,
    ssoProviders: rules.ssoProviders ?? [], passwordLoginEnabled: rules.passwordLoginEnabled !== false || u.role === 'admin',
  };
}

/** Sets the password (strength check) and activates the user. Returns the user row (the route signs the session). */
export async function acceptInvite(ctx: Ctx, inviteId: string, password: string): Promise<Record<string, any>> {
  const inv = await usableInvite(ctx, inviteId, true);
  const u = (await ctx.db.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [inv.user_id])).rows[0];
  if (!u || u.password_hash !== PENDING_PASSWORD_HASH) throw gone('Bu davet bağlantısı geçersiz', 'INVITE_REVOKED');
  const rules = await loadRules(ctx.db);
  if (rules.passwordLoginEnabled === false && u.role !== 'admin') {
    throw forbidden('Bu acentada giriş Google / Microsoft hesabıyla yapılır; daveti aynı e-posta ile oturum açarak kabul edin', 'PASSWORD_LOGIN_DISABLED');
  }
  const problem = passwordProblem(password, u.email);
  if (problem) throw badRequest(problem, undefined, 'WEAK_PASSWORD');
  const row = (await ctx.db.query(
    'UPDATE users SET password_hash = $2, active = true, token_version = token_version + 1 WHERE id = $1 RETURNING *',
    [u.id, await hashPassword(password)])).rows[0];
  await ctx.db.query(`UPDATE user_invites SET accepted_at = $2, accepted_via = 'password' WHERE id = $1`, [inv.id, ctx.now()]);
  return row;
}

/** SSO sign-in of an invited (inactive) user with the same, verified e-mail address = accepting the invite. Runs in the
 *  tenant's transaction (ssoCallback). false → no usable invite (the account stays inactive). */
export async function acceptInviteViaSso(db: Db, userId: string, provider: 'google' | 'microsoft', now: Date): Promise<boolean> {
  const inv = (await db.query(
    `SELECT i.id FROM user_invites i JOIN users u ON u.id = i.user_id JOIN tenants t ON t.id = u.tenant_id AND t.status = 'active'
      WHERE i.user_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2
        AND NOT u.active AND u.password_hash = $3
      ORDER BY i.created_at DESC LIMIT 1 FOR UPDATE OF i`, [userId, now, PENDING_PASSWORD_HASH])).rows[0];
  if (!inv) return false;
  await db.query('UPDATE users SET active = true, token_version = token_version + 1 WHERE id = $1', [userId]);
  await db.query('UPDATE user_invites SET accepted_at = $2, accepted_via = $3 WHERE id = $1', [inv.id, now, provider]);
  return true;
}
