// Pilot onboarding public routes (no login, own rate limit):
//   GET  /api/public/invite/:token          invite / first-admin setup link → who, which agency, SSO options
//   POST /api/public/invite/:token/accept   { password } → strength check, user activated, session token (single use)
//   GET  /api/public/kvkk-notice/:kind/:token  the agency's KVKK aydınlatma metni link for a public page (rule kvkkNoticeUrl)
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { InviteAcceptResponse, InviteView, KvkkNoticeView } from '@mice/shared';
import { rateLimitStore } from '../rate-limit-store.js';
import { withSystemCtx } from '../context.js';
import { mapUser } from '../lib/mappers.js';
import { loadRules } from '../services/rules.js';
import { acceptInvite, inviteView, resolveInvite } from '../services/invites.js';
import { parse, tokenParam } from './_helpers.js';
import { signSession } from './auth.js';
import { resolvePublicToken } from './public.js';

export async function pilotPublicRoutes(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, { ...(await rateLimitStore(app)), max: app.deps.config.publicRateLimitPerMinute, timeWindow: '1 minute' });

  app.get('/api/public/invite/:token', async (req): Promise<InviteView> => {
    const { token } = parse(tokenParam, req.params);
    const hit = await resolveInvite(token);
    return withSystemCtx(app.deps, hit.tenant_id, { type: 'system', id: null }, (ctx) => inviteView(ctx, hit.invite_id));
  });

  app.post('/api/public/invite/:token/accept', {
    // brute force on the token space is pointless (256 bit), but keep accept as tight as login
    config: { rateLimit: { max: app.deps.config.loginRateLimitPerMinute, timeWindow: '1 minute' } },
  }, async (req): Promise<InviteAcceptResponse> => {
    const { token } = parse(tokenParam, req.params);
    const { password } = parse(z.object({ password: z.string().min(1).max(500) }), req.body);
    const hit = await resolveInvite(token);
    const row = await withSystemCtx(app.deps, hit.tenant_id, { type: 'system', id: null }, (ctx) => acceptInvite(ctx, hit.invite_id, password));
    const user = mapUser(row);
    return { token: signSession(app, user.id, user.tenantId, user.role, Number(row.token_version ?? 0)), user };
  });

  app.get('/api/public/kvkk-notice/:kind/:token', async (req): Promise<KvkkNoticeView> => {
    const { kind, token } = parse(tokenParam.extend({ kind: z.enum(['rfq', 'quote', 'rooming', 'survey']) }), req.params);
    const hit = await resolvePublicToken(kind, token);
    return withSystemCtx(app.deps, hit.tenant_id, { type: 'system', id: null }, async (ctx) => {
      const rules = await loadRules(ctx.db);
      const agency = (await ctx.db.query('SELECT name FROM tenants WHERE id = app_tenant_id()')).rows[0]?.name ?? '';
      return { url: rules.kvkkNoticeUrl ? rules.kvkkNoticeUrl : null, agencyName: agency };
    });
  });
}
