// PRD v0.5 §20 "kurallar A" routes: split-quote merge (§20.1), penalty schedules + estimate (§20.3), supplier yearly volume (§20.7),
// customer documents (§20.8). Contract: packages/shared/src/v05a.ts.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CURRENCIES } from '@mice/shared';
import { asUser, idParam, list, parse, requireAuth } from './_helpers.js';
import { mergeQuoteCurrency } from '../services/quotes.js';
import {
  addCustomerDocument, archiveCustomerDocument, extractPenaltySchedule, listCustomerDocuments, penaltyEstimate, setVolumeTarget, supplierVolume,
  verifyPenaltySchedule,
} from '../services/v05-rules-a.js';
import { assertFinancialsVisible } from '../services/visibility.js';

const auth = { preHandler: requireAuth };
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schedule = z.object({
  cancellation: z.array(z.object({ minDaysBefore: z.number().int().min(0).max(730), pct: z.number().min(0).max(1) })).max(10),
  attrition: z.object({ freePct: z.number().min(0).max(1), penaltyPct: z.number().min(0).max(1) }).nullish(),
  note: z.string().max(500).nullish(),
});

export async function v05RulesARoutes(app: FastifyInstance): Promise<void> {
  // ---------------- §20.1 split quote → one currency at the customer's request
  app.post('/api/quotes/:id/merge-currency', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ currency: z.enum(CURRENCIES), applyFxBufferSuggestion: z.boolean().optional(), markupReason: z.string().max(1000).optional() }), req.body);
    return asUser(req, async (ctx) => { await assertFinancialsVisible(ctx); return mergeQuoteCurrency(ctx, id, b); }, ['admin', 'clerk_sales', 'clerk_ops']);
  });

  // ---------------- §20.3 penalty schedule (AI proposal → team verification) + estimate
  app.post('/api/offers/:id/penalty-schedule/extract', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => extractPenaltySchedule(ctx, id), ['admin', 'clerk_sales', 'clerk_ops']);
  });
  app.put('/api/offers/:id/penalty-schedule', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ schedule }), req.body);
    return asUser(req, (ctx) => verifyPenaltySchedule(ctx, id, b.schedule), ['admin', 'clerk_sales', 'clerk_ops']);
  });
  app.post('/api/projects/:id/penalty-estimate', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      type: z.enum(['cancellation', 'pax_drop']), cancelDate: date.optional(), oldPax: z.number().int().positive().optional(),
      newPax: z.number().int().min(0).optional(), createCard: z.boolean().optional(),
    }), req.body);
    return asUser(req, async (ctx) => { await assertFinancialsVisible(ctx); return penaltyEstimate(ctx, id, b); }, ['admin', 'clerk_sales', 'clerk_ops', 'finance']);
  });

  // ---------------- §20.7 yearly volume per supplier
  app.get('/api/suppliers/:id/volume', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }), req.query);
    return asUser(req, async (ctx) => { await assertFinancialsVisible(ctx); return supplierVolume(ctx, id, q.year ?? new Date(ctx.now()).getUTCFullYear()); });
  });
  app.put('/api/suppliers/:id/volume-target', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ year: z.number().int().min(2000).max(2100), targetRoomNights: z.number().int().min(0).nullish(), targetTurnover: z.number().min(0).nullish() }), req.body);
    return asUser(req, (ctx) => setVolumeTarget(ctx, id, b));
  });

  // ---------------- §20.8 customer documents we provide (with expiry)
  app.get('/api/customers/:id/documents', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, async (ctx) => list(await listCustomerDocuments(ctx, id)));
  });
  app.post('/api/customers/:id/documents', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().min(1).max(200), kind: z.enum(['ethics', 'nda', 'tax_plate', 'other']).optional(), validUntil: date.nullish(), fileName: z.string().max(300).nullish() }), req.body);
    return asUser(req, (ctx) => addCustomerDocument(ctx, id, b));
  });
  app.post('/api/customer-documents/:id/archive', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => archiveCustomerDocument(ctx, id));
  });
}
