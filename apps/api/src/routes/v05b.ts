// PRD v0.5 "kurallar B" routes: prim paneli (§20.9), etkinlik sonrası (§20.10), program / yurt dışı / tatiller (§20.11),
// SSO (§20.13). The read-only accountant guard is registered at the root (services/accountant.ts).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LoginResponse, SsoProvider } from '@mice/shared';
import { foreignTaxTreatment, holidayCalendar, isForeignCountry, localDate, supplierTaxIdRequirement, ticketFlow } from '@mice/domain';
import { badRequest, notFound, unauthorized } from '../errors.js';
import { asUser, idParam, list, parse, readMultipart, requireAuth } from './_helpers.js';
import { bonusPanel, bonusPeople, createBonusRule, decideBonus, listBonusRules, setProjectShares } from '../services/bonus.js';
import {
  approveEventReport, checkInGuest, customerSpendSummary, eventPhotoFile, generateEventReport, listEventPhotos, postEventStatus, setRecurring,
  spendSummaryDraft, uploadEventPhoto,
} from '../services/post-event.js';
import { createPerson, createSession, patchPerson, patchSession, programView } from '../services/programme.js';
import { loadSsoConfig, SSO_PROVIDERS, ssoCallback, ssoExchange, ssoStartUrl, SsoError, withParams } from '../services/sso.js';
import { getProjectRow } from '../services/projects.js';
import { assertTimeZone, eventTimeInfo } from '../services/outbound.js';

const auth = { preHandler: requireAuth };
const hm = z.string().regex(/^\d{2}:\d{2}$/);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const country = z.string().regex(/^[A-Za-z]{2}$/).transform((s) => s.toUpperCase());
const biometric = z.object({ method: z.enum(['webauthn', 'dev', 'device_key']), response: z.record(z.unknown()).optional(), challenge: z.string().optional(), keyId: z.string().optional(), signature: z.string().optional() }).passthrough();

export async function v05bRoutes(app: FastifyInstance): Promise<void> {
  // ================================================================ §20.9 prim paneli (admin + read-only accountant)
  app.get('/api/bonus/panel', auth, async (req) => {
    const q = parse(z.object({ projectId: z.string().uuid().optional() }), req.query);
    return asUser(req, (ctx) => bonusPanel(ctx, q));
  });
  app.get('/api/bonus/rules', auth, async (req) => asUser(req, async (ctx) => list(await listBonusRules(ctx))));
  app.get('/api/bonus/people', auth, async (req) => asUser(req, async (ctx) => list(await bonusPeople(ctx))));
  app.post('/api/bonus/rules', auth, async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200), rate: z.number().min(0).max(1), minProjectProfit: z.number().min(0).optional(), note: z.string().max(2000).nullish() }), req.body);
    return asUser(req, (ctx) => createBonusRule(ctx, b));
  });
  app.post('/api/bonus/projects/:id/shares', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ shares: z.array(z.object({ userId: z.string().uuid(), sharePct: z.number().min(0).max(100) })).max(30), reason: z.string().max(1000).nullish() }), req.body);
    return asUser(req, async (ctx) => list(await setProjectShares(ctx, id, b)));
  });
  app.post('/api/bonus/decide', auth, async (req) => {
    const b = parse(z.object({
      projectId: z.string().uuid(), userId: z.string().uuid(), decision: z.enum(['approved', 'declined']), note: z.string().max(2000).nullish(), biometric: biometric.optional(),
    }), req.body);
    return asUser(req, (ctx) => decideBonus(ctx, b as never));
  });

  // ================================================================ §20.10 etkinlik sonrası
  app.get('/api/projects/:id/post-event', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => postEventStatus(ctx, id));
  });
  app.patch('/api/projects/:id/recurring', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ recurring: z.boolean(), recurrenceMonths: z.number().int().min(1).max(60).nullish() }), req.body);
    return asUser(req, (ctx) => setRecurring(ctx, id, b));
  });
  app.get('/api/projects/:id/spend-summary', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => customerSpendSummary(ctx, id));
  });
  app.post('/api/projects/:id/spend-summary/draft', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => spendSummaryDraft(ctx, id));
  });
  app.get('/api/projects/:id/photos', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, async (ctx) => list(await listEventPhotos(ctx, id)));
  });
  app.post('/api/projects/:id/photos', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const mp = await readMultipart(req);
    if (!mp?.file) throw badRequest('Fotoğraf dosyası gerekli', undefined, 'PHOTO_REQUIRED');
    return asUser(req, (ctx) => uploadEventPhoto(ctx, id, mp.file!, mp.fields.caption ?? null));
  });
  app.get('/api/photos/:id/file', auth, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const f = await asUser(req, (ctx) => eventPhotoFile(ctx, id));
    reply.header('Content-Type', f.mimeType);
    reply.header('Cache-Control', 'private, max-age=300');
    return reply.send(f.data);
  });
  app.post('/api/guests/:id/check-in', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ checkedIn: z.boolean().default(true) }), req.body);
    return asUser(req, (ctx) => checkInGuest(ctx, id, b.checkedIn));
  });
  app.post('/api/projects/:id/event-report', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => generateEventReport(ctx, id));
  });
  app.post('/api/event-reports/:id/approve', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ summary: z.string().max(20_000).optional() }), req.body);
    return asUser(req, (ctx) => approveEventReport(ctx, id, b));
  });

  // ================================================================ §20.11 program
  const sessionBody = z.object({
    day: isoDay, start: hm, end: hm, title: z.string().trim().min(1).max(300), room: z.string().max(200).nullish(), description: z.string().max(4000).nullish(),
    personIds: z.array(z.string().uuid()).max(30).optional(),
  });
  app.get('/api/projects/:id/program', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => programView(ctx, id));
  });
  app.post('/api/projects/:id/program/sessions', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(sessionBody, req.body);
    return asUser(req, (ctx) => createSession(ctx, id, b));
  });
  app.patch('/api/program/sessions/:id', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(sessionBody.partial().extend({ status: z.enum(['active', 'cancelled']).optional() }), req.body);
    return asUser(req, (ctx) => patchSession(ctx, id, b));
  });
  const personBody = z.object({
    fullName: z.string().trim().min(1).max(200), role: z.enum(['speaker', 'moderator', 'host', 'other']).optional(), organisation: z.string().max(200).nullish(),
    title: z.string().max(200).nullish(), travelItemId: z.string().uuid().nullish(), accommodationItemId: z.string().uuid().nullish(),
  });
  app.post('/api/projects/:id/program/people', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(personBody, req.body);
    return asUser(req, (ctx) => createPerson(ctx, id, b));
  });
  app.patch('/api/program/people/:id', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(personBody.partial().extend({ status: z.enum(['active', 'cancelled']).optional() }), req.body);
    return asUser(req, (ctx) => patchPerson(ctx, id, b));
  });

  // ================================================================ §20.11 kapsam: tatiller, yurt dışı, IATA
  app.get('/api/calendar/holidays', auth, async (req) => {
    const q = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }), req.query);
    return asUser(req, async (ctx) => {
      const rules = await ctx.rules();
      const year = q.year ?? Number(localDate(ctx.now(), rules.businessHours.timezone).slice(0, 4));
      return { year, auto: rules.autoTurkishHolidays !== false, halfDayEnd: rules.halfDayEnd, items: holidayCalendar(year, rules.businessHours.holidays, rules.autoTurkishHolidays !== false) };
    });
  });
  app.get('/api/projects/:id/scope', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, async (ctx) => {
      const p = await getProjectRow(ctx, id);
      const rules = await ctx.rules();
      const sup = (await ctx.db.query(
        `SELECT DISTINCT s.id, s.name, s.country, si.kind FROM service_items si JOIN supplier_offers o ON o.id = si.selected_offer_id JOIN suppliers s ON s.id = o.supplier_id
          WHERE si.project_id = $1 AND si.status <> 'cancelled'`, [id])).rows;
      const eventCountry: string = p.event_country ?? 'TR';
      const taxNotes = sup.map((s) => ({ supplierId: s.id, supplierName: s.name, country: s.country, kind: s.kind, rule: foreignTaxTreatment(rules.foreignServiceTaxRules, { supplierCountry: s.country, eventCountry, serviceKind: s.kind }) }))
        .filter((x) => x.rule);
      if (isForeignCountry(eventCountry) && !taxNotes.length) {
        const r = foreignTaxTreatment(rules.foreignServiceTaxRules, { supplierCountry: 'TR', eventCountry, serviceKind: 'other' });
        if (r) taxNotes.push({ supplierId: null, supplierName: null, country: 'TR', kind: 'other', rule: r });
      }
      // v0.5-C §20.11: event local time zone (project value or the country default) next to the agency zone
      const time = await eventTimeInfo(ctx, p);
      return { eventCountry, outbound: isForeignCountry(eventCountry), taxNotes, ticketFlow: ticketFlow(rules.iataStatus), iataStatus: rules.iataStatus,
        eventTimezone: time.eventTimezone, eventTimezoneSource: time.source, agencyTimezone: time.agencyTimezone, timeDifference: time.offsetLabel };
    });
  });
  app.patch('/api/projects/:id/scope', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    // v0.5-C: eventTimezone (IANA) — null = the event country's default zone
    const b = parse(z.object({ eventCountry: country.optional(), eventTimezone: z.string().max(64).nullable().optional() })
      .refine((x) => x.eventCountry !== undefined || x.eventTimezone !== undefined, 'eventCountry veya eventTimezone gerekli'), req.body);
    return asUser(req, async (ctx) => {
      await getProjectRow(ctx, id);
      if (b.eventTimezone) assertTimeZone(b.eventTimezone);
      if (b.eventCountry !== undefined) await ctx.db.query('UPDATE projects SET event_country = $2 WHERE id = $1', [id, b.eventCountry]);
      if (b.eventTimezone !== undefined) await ctx.db.query('UPDATE projects SET event_timezone = $2 WHERE id = $1', [id, b.eventTimezone || null]);
      const p = await getProjectRow(ctx, id);
      const time = await eventTimeInfo(ctx, p);
      return { eventCountry: p.event_country, outbound: isForeignCountry(p.event_country), eventTimezone: time.eventTimezone, eventTimezoneSource: time.source, timeDifference: time.offsetLabel };
    }, ['admin', 'clerk_sales', 'clerk_ops']);
  });
  app.get('/api/suppliers/:id/origin', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, async (ctx) => {
      const s = (await ctx.db.query('SELECT id, country, foreign_tax_id, tax_number FROM suppliers WHERE id = $1', [id])).rows[0];
      if (!s) throw notFound('Tedarikçi');
      return { supplierId: s.id, country: s.country, foreignTaxId: s.foreign_tax_id ?? null, taxIdRequirement: supplierTaxIdRequirement(s.country), foreign: isForeignCountry(s.country) };
    });
  });
  app.patch('/api/suppliers/:id/origin', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ country, foreignTaxId: z.string().trim().min(2).max(40).nullish() }), req.body);
    return asUser(req, async (ctx) => {
      const r = (await ctx.db.query('UPDATE suppliers SET country = $2, foreign_tax_id = $3 WHERE id = $1 RETURNING id, country, foreign_tax_id',
        [id, b.country, isForeignCountry(b.country) ? b.foreignTaxId ?? null : null])).rows[0];
      if (!r) throw notFound('Tedarikçi');
      return { supplierId: r.id, country: r.country, foreignTaxId: r.foreign_tax_id ?? null, taxIdRequirement: supplierTaxIdRequirement(r.country), foreign: isForeignCountry(r.country) };
    }, ['admin', 'clerk_sales', 'clerk_ops']);
  });

  // ================================================================ §20.13 SSO (Google / Microsoft)
  const sso = loadSsoConfig();
  const providerParam = z.object({ provider: z.enum(SSO_PROVIDERS as [SsoProvider, ...SsoProvider[]]) });
  app.get('/api/auth/sso/providers', async () => ({
    items: SSO_PROVIDERS.map((p) => ({ provider: p, enabled: !!(p === 'google' ? sso.google : sso.microsoft) })),
  }));
  app.get('/api/auth/sso/:provider/start', async (req, reply) => {
    const p = providerParam.safeParse(req.params);
    const q = z.object({ client: z.enum(['web', 'mobile']).default('web'), challenge: z.string() }).safeParse(req.query);
    if (!p.success || !q.success) return reply.redirect(withParams(sso.webReturn, { error: 'invalid_request' }));
    try {
      return reply.redirect(ssoStartUrl(app.deps, sso, p.data.provider, q.data));
    } catch (e) {
      return reply.redirect(withParams(q.data.client === 'mobile' ? sso.mobileReturn : sso.webReturn, { error: e instanceof SsoError ? e.reason : 'sso_failed' }));
    }
  });
  app.get('/api/auth/sso/:provider/callback', async (req, reply) => {
    const p = providerParam.safeParse(req.params);
    if (!p.success) return reply.redirect(withParams(sso.webReturn, { error: 'unknown_provider' }));
    const q = req.query as Record<string, unknown>;
    const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
    return reply.redirect(await ssoCallback(app.deps, sso, p.data.provider, { code: s('code'), state: s('state'), error: s('error') }));
  });
  app.post('/api/auth/sso/exchange', async (req): Promise<LoginResponse> => {
    const b = parse(z.object({ code: z.string().min(40).max(200), verifier: z.string().min(43).max(128) }), req.body);
    const r = await ssoExchange(app.deps, b);
    if (!r) throw unauthorized('Giriş bağlantısı geçersiz veya süresi doldu; yeniden deneyin');
    return { token: app.jwt.sign({ userId: r.user.id, tenantId: r.user.tenantId, role: r.user.role, tv: r.tokenVersion }, { expiresIn: app.deps.config.jwtExpiresIn }), user: r.user };
  });
}
