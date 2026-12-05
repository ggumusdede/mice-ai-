// PRD v0.5 §20.13 / §23-11 — "mali müşavir / dış finans yöneticisi" (role `accountant`): read-only finance + bonus.
//
// Three layers:
//  1. Route allowlist (this hook, root level → runs before every route): the role may GET only finance / bonus / FX /
//     project finance views; any other request — and every write — is refused with 403 ACCOUNTANT_READ_ONLY / ACCOUNTANT_SCOPE.
//  2. Database: the role's request transaction is `SET TRANSACTION READ ONLY` (context.ts withUserCtx) → Postgres itself
//     refuses any INSERT / UPDATE (25006 → 403), whatever a handler tries. Bonus tables additionally carry RESTRICTIVE RLS
//     policies (migration 025: only admin / accountant read, only admin writes).
//  3. Audit: every request of the role (allowed → 'read', refused → 'denied') writes an append-only audit_log row (entity
//     'access') in its OWN transaction, so a refused attempt is recorded even though its request transaction rolls back.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { withTenant } from '../db/pool.js';
import { forbidden } from '../errors.js';
import type { JwtUser } from '../routes/_helpers.js';

/** GET paths (no query) the accountant may read. */
const READ: RegExp[] = [
  /^\/api\/auth\/me$/,
  /^\/api\/finance(\/.*)?$/,
  /^\/api\/bonus(\/.*)?$/,
  /^\/api\/projects$/,
  /^\/api\/projects\/[0-9a-f-]{36}\/(realized-fx|spend-summary)$/,
  /^\/api\/fx\/rates$/,
  /^\/api\/field-extras\/unreflected-totals$/,
  /^\/api\/settings$/,
  /^\/api\/rules$/,
  /^\/api\/calendar\/holidays$/,
  /^\/api\/push\/vapid-public-key$/,
];
/** Writes that only touch the user's own session (own password). */
const WRITE: RegExp[] = [/^\/api\/auth\/password$/];
/** Never audited / never gated (public, health, login itself). */
const OPEN = /^\/api\/(health|ready|public\/|auth\/login$|auth\/sso\/)/;

export function accountantMayAccess(method: string, path: string): 'read' | 'write' | false {
  const m = method.toUpperCase();
  if ((m === 'GET' || m === 'HEAD') && READ.some((r) => r.test(path))) return 'read';
  if (m === 'POST' && WRITE.some((r) => r.test(path))) return 'write';
  return false;
}

export function registerAccountantGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (req: FastifyRequest) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/') || OPEN.test(path) || !req.headers.authorization) return;
    let user: JwtUser;
    try {
      user = await req.jwtVerify<JwtUser>();
    } catch {
      return; // the route's requireAuth answers 401
    }
    if (user.role !== 'accountant') return;
    const allowed = accountantMayAccess(req.method, path);
    if (allowed === 'write') (req as FastifyRequest & { accountantWriteAllowed?: boolean }).accountantWriteAllowed = true;
    await withTenant(user.tenantId, { type: 'user', id: user.userId, device: String(req.headers['user-agent'] ?? '').slice(0, 200) }, (db) =>
      db.query('SELECT log_access($1, $2, $3)', [path, allowed ? 'read' : 'denied', JSON.stringify({ method: req.method, path, role: 'accountant' })]));
    if (!allowed) {
      const write = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      throw write
        ? forbidden('Mali müşavir rolü salt okumadır; değişiklik yapamaz', 'ACCOUNTANT_READ_ONLY')
        : forbidden('Bu sayfa mali müşavir rolüne açık değil (yalnız finans ve prim)', 'ACCOUNTANT_SCOPE');
    }
  });
}
