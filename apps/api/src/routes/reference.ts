// Read-mostly reference data needed by phase A screens (every staff role may read).
// Mutating admin routes (rules PATCH, users PATCH, delegations, checklist PATCH) are phase B.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asUser, idParam, list, parse, requireAuth } from './_helpers.js';
import { mapAudit, mapChecklist, mapCounter, mapCustomer, mapUser } from '../lib/mappers.js';
import { loadRules } from '../services/rules.js';
import { notFound } from '../errors.js';
import { customerNamesOnly, customerRowDecrypted, exportList, listCustomersFor, maskCustomers, writeCustomerPii } from '../services/contact-privacy.js';

const auth = { preHandler: requireAuth };

const customerBody = z.object({
  name: z.string().min(1), shortCode: z.string().min(1).max(20), taxOffice: z.string().nullish(), taxNumber: z.string().nullish(),
  billingAddress: z.string().nullish(), contacts: z.array(z.object({ name: z.string(), email: z.string().optional(), phone: z.string().optional(), title: z.string().optional() })).optional(),
  // (additive, v0.6) company card; e-mail / phone are stored encrypted (K-1)
  city: z.string().max(120).nullish(), email: z.string().max(254).nullish(), phone: z.string().max(50).nullish(), website: z.string().max(300).nullish(),
  rules: z.object({
    firmApproval: z.enum(['online', 'signed_or_po']).optional(), depositRate: z.number().min(0).max(1).optional(),
    omitPaymentCancellationClauses: z.boolean().optional(), specialClauses: z.array(z.string()).optional(),
    preferredLanguage: z.enum(['tr', 'en', 'ru']).optional(),
    // PRD v0.5 §20.1: null = no preference → currency by cost share (or a split quote)
    preferredCurrency: z.enum(['EUR', 'TRY', 'USD', 'GBP']).nullable().optional(),
    // PRD v0.5 §20.8 corporate customer
    poRequired: z.boolean().optional(), paymentTermDays: z.number().int().min(0).max(365).nullable().optional(),
    complianceRules: z.array(z.object({
      id: z.string().min(1).max(64), type: z.enum(['max_per_person', 'forbidden_keyword', 'note']), amount: z.number().positive().nullish(),
      currency: z.enum(['EUR', 'TRY', 'USD', 'GBP']).nullish(), keyword: z.string().max(100).nullish(), text: z.string().min(1).max(500),
      // v0.5-C: field extras / operations — 'warn' (default via rule fieldExtraComplianceDefault) or 'block'
      enforcement: z.enum(['warn', 'block']).nullish(),
    })).max(30).optional(),
  }).optional(),
});

export async function referenceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/rules', auth, async (req) => asUser(req, (ctx) => loadRules(ctx.db)));
  app.get('/api/users', auth, async (req) => asUser(req, async (ctx) => list((await ctx.db.query('SELECT * FROM users ORDER BY full_name')).rows.map(mapUser))));
  app.get('/api/checklist', auth, async (req) => asUser(req, async (ctx) => list((await ctx.db.query('SELECT * FROM checklist_questions ORDER BY status, created_at')).rows.map(mapChecklist))));
  app.get('/api/automation', auth, async (req) => asUser(req, async (ctx) => list((await ctx.db.query('SELECT * FROM automation_counters ORDER BY action_type')).rows.map(mapCounter))));
  app.get('/api/audit', auth, async (req) => {
    const q = parse(z.object({ entity: z.string().optional(), entityId: z.string().optional() }), req.query);
    return asUser(req, async (ctx) => list((await ctx.db.query(
      `SELECT * FROM audit_log WHERE ($1::text IS NULL OR entity = $1) AND ($2::text IS NULL OR entity_id = $2) ORDER BY at DESC, id DESC LIMIT 500`,
      [q.entity ?? null, q.entityId ?? null])).rows.map(mapAudit)), ['admin']);
  });

  // v0.6 K-1: e-mail / phone decrypted server-side, masked for non-admins outside their own projects
  app.get('/api/customers', auth, async (req) => {
    // v0.6 kayıt birleştirme: merged customers hidden unless "birleştirilmiş kayıtları göster"
    const { includeMerged } = parse(z.object({ includeMerged: z.enum(['0', '1', 'true', 'false']).optional() }), req.query);
    return asUser(req, async (ctx) => list(await listCustomersFor(ctx, { includeMerged: includeMerged === '1' || includeMerged === 'true' })));
  });
  // v0.6 K-1: list export — admin, or a user with an admin-granted "toplu veri erişimi" (403 BULK_ACCESS_REQUIRED)
  app.get('/api/customers/export', auth, async (req, reply) => {
    const { format } = parse(z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') }), req.query);
    const file = await asUser(req, (ctx) => exportList(ctx, 'customers', format));
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${file.fileName}"`);
    reply.header('X-Row-Count', String(file.rows));
    return reply.send(file.data);
  });
  app.post('/api/customers', auth, async (req) => {
    const b = parse(customerBody, req.body);
    return asUser(req, async (ctx) => {
      const rules = { firmApproval: 'signed_or_po', depositRate: 0, omitPaymentCancellationClauses: false, specialClauses: [], preferredLanguage: 'tr', preferredCurrency: null, ...(b.rules ?? {}) };
      // §17.2: relaxing firm approval (online) is a customer rule → admin only
      if (rules.firmApproval === 'online' && ctx.user!.role !== 'admin') rules.firmApproval = 'signed_or_po';
      const { rows } = await ctx.db.query(
        `INSERT INTO customers (tenant_id, name, short_code, tax_office, tax_number, billing_address, contacts, rules, city, website)
         VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [b.name, b.shortCode, b.taxOffice ?? null, b.taxNumber ?? null, b.billingAddress ?? null, JSON.stringify(customerNamesOnly(b.contacts)), JSON.stringify(rules),
          b.city ?? null, b.website ?? null]);
      // K-1: contact e-mail / phone only ever stored encrypted
      await writeCustomerPii(ctx, rows[0].id, { email: b.email ?? null, phone: b.phone ?? null, contacts: b.contacts ?? [] });
      return (await maskCustomers(ctx, [mapCustomer((await customerRowDecrypted(ctx, rows[0].id))!)]))[0];
    });
  });
  app.patch('/api/customers/:id', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(customerBody.partial(), req.body);
    return asUser(req, async (ctx) => {
      const cur = (await ctx.db.query('SELECT * FROM customers WHERE id = $1', [id])).rows[0];
      if (!cur) throw notFound('Müşteri');
      // PRD v0.5 §20.8: the salesperson may add the customer's compliance rule set; every other customer rule stays admin-only
      const onlyCompliance = !!b.rules && Object.keys(b.rules).every((k) => k === 'complianceRules') && ['clerk_sales', 'clerk_ops'].includes(ctx.user!.role);
      if (b.rules && ctx.user!.role !== 'admin' && !onlyCompliance) throw (await import('../errors.js')).forbidden('Müşteri kurallarını yalnızca yönetici değiştirir');
      await ctx.db.query(
        `UPDATE customers SET name = COALESCE($2, name), short_code = COALESCE($3, short_code), tax_office = COALESCE($4, tax_office),
           tax_number = COALESCE($5, tax_number), billing_address = COALESCE($6, billing_address),
           rules = rules || COALESCE($7, '{}'::jsonb), city = COALESCE($8, city), website = COALESCE($9, website) WHERE id = $1`,
        [id, b.name ?? null, b.shortCode ?? null, b.taxOffice ?? null, b.taxNumber ?? null, b.billingAddress ?? null,
          b.rules ? JSON.stringify(b.rules) : null, b.city ?? null, b.website ?? null]);
      // K-1: encrypted write; a masked value sent back by a form ("a***@…") keeps the stored value; unchanged data is not rewritten
      if (b.contacts !== undefined || b.email !== undefined || b.phone !== undefined) {
        await writeCustomerPii(ctx, id, {
          ...(b.contacts !== undefined ? { contacts: b.contacts } : {}), ...(b.email !== undefined ? { email: b.email } : {}), ...(b.phone !== undefined ? { phone: b.phone } : {}),
        });
      }
      return (await maskCustomers(ctx, [mapCustomer((await customerRowDecrypted(ctx, id))!)]))[0];
    });
  });
}
