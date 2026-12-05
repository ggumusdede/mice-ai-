// PRD v0.5 kalan kod işleri (v0.5-C): §20.11 yabancı tedarikçi banka bilgisi, etkinlik yerel saati; docs/12 plan 5 haftalık
// "kapora önce istisnaları" (admin + salt okuma mali müşavir — /api/finance/* altında).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asUser, idParam, parse, requireAuth } from './_helpers.js';
import { depositFirstExceptions, eventTimeInfo, setSupplierBanking, supplierBanking } from '../services/outbound.js';
import { getProjectRow } from '../services/projects.js';

const auth = { preHandler: requireAuth };
const country = z.string().regex(/^[A-Za-z]{2}$/).transform((s) => s.toUpperCase());
const opt = (max: number) => z.string().max(max).nullish();

export async function v05cRoutes(app: FastifyInstance): Promise<void> {
  // ---------------- §20.11 yabancı tedarikçi banka bilgisi
  app.get('/api/suppliers/:id/banking', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => supplierBanking(ctx, id), ['admin', 'clerk_sales', 'clerk_ops', 'finance']);
  });
  app.put('/api/suppliers/:id/banking', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      country: country.optional(), foreignTaxId: opt(40), iban: opt(50), swiftBic: opt(20), accountNumber: opt(40),
      bankName: opt(200), bankAddress: opt(500), beneficiaryName: opt(200),
    }), req.body);
    return asUser(req, (ctx) => setSupplierBanking(ctx, id, b), ['admin', 'clerk_sales', 'clerk_ops', 'finance']);
  });

  // ---------------- §20.11 etkinlik yerel saati
  app.get('/api/projects/:id/event-time', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, async (ctx) => eventTimeInfo(ctx, await getProjectRow(ctx, id)));
  });

  // ---------------- docs/12 plan 5: haftalık kapora önce istisnaları
  app.get('/api/finance/deposit-exceptions', auth, async (req) => {
    const q = parse(z.object({ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.query);
    return asUser(req, (ctx) => depositFirstExceptions(ctx, q.weekStart), ['admin', 'accountant']);
  });
}
