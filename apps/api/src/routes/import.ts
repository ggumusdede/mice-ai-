// §8 İlk veri yükü — admin-only routes (services/initial-import.ts). Every handler checks admin + human actor.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { IMPORT_ENTITIES } from '@mice/domain';
import { asUser, idParam, list, parse, readMultipart, requireAuth } from './_helpers.js';
import { badRequest } from '../errors.js';
import {
  abandonBatch, addImportFile, assertImportAdmin, commitBatch, createBatch, decideDuplicates, editImportRow, getBatchDetail, importErrorRowsFile,
  importTemplate, isImportEntity, listBatches, listImportRows, revalidateBatch, reviewImportRows, type DetailOptions, type ImportUpload,
} from '../services/initial-import.js';

const auth = { preHandler: requireAuth };
const entityEnum = z.enum(IMPORT_ENTITIES);
/** v0.6 (additive): `?rows=none` → detail without rows (large batches page through GET …/rows) */
const detailOpts = (q: unknown): DetailOptions => parse(z.object({ rows: z.enum(['all', 'none']).default('all') }).passthrough(), q);
const target = z.union([z.object({ existingId: z.string().uuid() }).strict(), z.object({ stagedRowId: z.string().uuid() }).strict()]);

export async function importRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/import/templates/:entity', auth, async (req, reply) => {
    const { entity } = parse(z.object({ entity: entityEnum }), req.params);
    const { format } = parse(z.object({ format: z.enum(['xlsx', 'csv']).default('xlsx') }), req.query);
    const file = await asUser(req, async (ctx) => {
      assertImportAdmin(ctx);
      return importTemplate(entity, format);
    });
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${file.fileName}"`);
    return reply.send(file.data);
  });

  app.get('/api/import/batches', auth, async (req) => asUser(req, async (ctx) => list(await listBatches(ctx))));
  app.post('/api/import/batches', auth, async (req) => {
    const body = parse(z.object({ label: z.string().max(200).optional() }), req.body);
    return asUser(req, (ctx) => createBatch(ctx, body));
  });
  app.get('/api/import/batches/:id', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => getBatchDetail(ctx, id, o));
  });
  app.get('/api/import/batches/:id/rows', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const f = parse(z.object({
      entity: entityEnum.optional(), status: z.enum(['ok', 'warning', 'error']).optional(), review: z.enum(['pending', 'approved', 'rejected']).optional(),
      duplicate: z.enum(['pending', 'any']).optional(), q: z.string().max(200).optional(),
      offset: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(500).optional(),
    }), req.query);
    return asUser(req, (ctx) => listImportRows(ctx, id, f));
  });
  app.post('/api/import/batches/:id/duplicates', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const o = detailOpts(req.query);
    const body = parse(z.object({
      decisions: z.array(z.object({ rowId: z.string().uuid(), action: z.enum(['merge', 'separate', 'reset']), target: target.optional() })).max(25_000).optional(),
      mergeExact: z.boolean().optional(),
      entity: entityEnum.optional(),
    }), req.body);
    return asUser(req, (ctx) => decideDuplicates(ctx, id, body, o));
  });
  app.get('/api/import/batches/:id/errors', auth, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const { format } = parse(z.object({ format: z.enum(['xlsx', 'csv']).default('csv') }), req.query);
    const file = await asUser(req, (ctx) => importErrorRowsFile(ctx, id, format));
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${file.fileName}"`);
    return reply.send(file.data);
  });
  app.post('/api/import/batches/:id/files', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const mp = await readMultipart(req);
    let entity = mp?.fields.entity;
    let file: ImportUpload | undefined = mp?.file;
    if (!mp) {
      const b = parse(z.object({ entity: entityEnum, fileName: z.string().max(200).optional(), csv: z.string().max(20_000_000).optional(), dataBase64: z.string().max(28_000_000).optional() }), req.body);
      entity = b.entity;
      if (typeof b.csv === 'string') file = { filename: b.fileName ?? `${b.entity}.csv`, mimetype: 'text/csv', buffer: Buffer.from(b.csv, 'utf8') };
      else if (b.dataBase64) file = { filename: b.fileName ?? `${b.entity}.xlsx`, mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(b.dataBase64, 'base64') };
    }
    if (!entity || !isImportEntity(entity)) throw badRequest(`entity alanı gerekli: ${IMPORT_ENTITIES.join(', ')}`, undefined, 'INVALID_ENTITY');
    if (!file) throw badRequest('Dosya gerekli (multipart alan adı: file)', undefined, 'NO_INPUT');
    const e = entity;
    const f = file;
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => addImportFile(ctx, id, e, f, o));
  });
  app.patch('/api/import/rows/:id', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ input: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])) }), req.body);
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => editImportRow(ctx, id, body.input, o));
  });
  app.post('/api/import/batches/:id/review', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({
      action: z.enum(['approve', 'reject', 'reset']),
      rowIds: z.array(z.string().uuid()).max(25_000).optional(),
      statuses: z.array(z.enum(['ok', 'warning', 'error'])).optional(),
      entity: entityEnum.optional(),
    }), req.body);
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => reviewImportRows(ctx, id, body, o));
  });
  app.post('/api/import/batches/:id/revalidate', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => revalidateBatch(ctx, id, o));
  });
  app.post('/api/import/batches/:id/commit', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const o = detailOpts(req.query);
    return asUser(req, (ctx) => commitBatch(ctx, id, o));
  });
  app.post('/api/import/batches/:id/abandon', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ reason: z.string().max(500).optional() }), req.body);
    return asUser(req, (ctx) => abandonBatch(ctx, id, body.reason));
  });
}
