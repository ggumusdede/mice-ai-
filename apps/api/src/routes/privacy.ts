// v0.6 K-1 (docs/12 K-1) — iş kişisi iletişim verisinin gizliliği: contact list (masked), "Göster", list exports, status, log.
// The bulk-access grant itself is PATCH /api/users/:id { bulkDataAccessUntil } (admin.ts, P-2 pattern).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asUser, list, parse, requireAuth } from './_helpers.js';
import { accessLog, exportList, listContacts, privacyStatus, revealRecord } from '../services/contact-privacy.js';

const auth = { preHandler: requireAuth };

export async function privacyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/contacts', auth, async (req) => {
    const f = parse(z.object({
      q: z.string().max(200).optional(), customerId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(),
      status: z.enum(['active', 'passive', 'merged']).optional(),
      offset: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(500).optional(),
      // v0.6 kayıt birleştirme: "birleştirilmiş kayıtları göster"
      includeMerged: z.enum(['0', '1', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true'),
    }), req.query);
    return asUser(req, (ctx) => listContacts(ctx, f));
  });
  app.get('/api/contacts/export', auth, async (req, reply) => {
    const { format } = parse(z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') }), req.query);
    const file = await asUser(req, (ctx) => exportList(ctx, 'contacts', format));
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${file.fileName}"`);
    reply.header('X-Row-Count', String(file.rows));
    return reply.send(file.data);
  });
  app.post('/api/privacy/reveal', auth, async (req) => {
    const b = parse(z.object({ kind: z.enum(['customer', 'supplier', 'contact']), id: z.string().uuid() }), req.body);
    return asUser(req, (ctx) => revealRecord(ctx, b.kind, b.id));
  });
  app.get('/api/privacy/me', auth, async (req) => asUser(req, (ctx) => privacyStatus(ctx)));
  app.get('/api/privacy/access-log', auth, async (req) => {
    const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(1000).optional() }), req.query);
    return asUser(req, async (ctx) => list(await accessLog(ctx, limit ?? 200)));
  });
}
