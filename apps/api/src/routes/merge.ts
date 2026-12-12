// v0.6 kayıt birleştirme (docs/14 §15a ek) — "Olası mükerrerler", compare sheet, merge, history, undo. Admin only (403 ADMIN_ONLY).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MERGE_KINDS } from '@mice/shared';
import { asUser, idParam, list, parse, requireAuth } from './_helpers.js';
import { compareRecords, dismissPair, duplicateSuggestions, mergeHistory, mergeRecords, undoMerge } from '../services/record-merge.js';

const auth = { preHandler: requireAuth };
const kindParam = z.object({ kind: z.enum(MERGE_KINDS) });

export async function mergeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/merge/:kind/suggestions', auth, async (req) => {
    const { kind } = parse(kindParam, req.params);
    return asUser(req, async (ctx) => list(await duplicateSuggestions(ctx, kind)));
  });
  app.get('/api/merge/:kind/compare', auth, async (req) => {
    const { kind } = parse(kindParam, req.params);
    const q = parse(z.object({ a: z.string().uuid(), b: z.string().uuid() }), req.query);
    return asUser(req, (ctx) => compareRecords(ctx, kind, q.a, q.b));
  });
  app.post('/api/merge/dismiss', auth, async (req) => {
    const b = parse(z.object({ kind: z.enum(MERGE_KINDS), aId: z.string().uuid(), bId: z.string().uuid() }), req.body);
    return asUser(req, (ctx) => dismissPair(ctx, b.kind, b.aId, b.bId));
  });
  app.post('/api/merge', auth, async (req) => {
    const b = parse(z.object({
      kind: z.enum(MERGE_KINDS), survivorId: z.string().uuid(), mergedId: z.string().uuid(),
      choices: z.record(z.enum(['survivor', 'merged', 'both'])).optional(),
      moveOpenProjects: z.boolean().optional(), moveContacts: z.boolean().optional(),
    }), req.body);
    return asUser(req, (ctx) => mergeRecords(ctx, b));
  });
  app.get('/api/merge/history', auth, async (req) => {
    const q = parse(z.object({ kind: z.enum(MERGE_KINDS).optional(), recordId: z.string().uuid().optional() }), req.query);
    return asUser(req, async (ctx) => list(await mergeHistory(ctx, q)));
  });
  app.post('/api/merge/:id/undo', auth, async (req) => {
    const { id } = parse(idParam, req.params);
    return asUser(req, (ctx) => undoMerge(ctx, id));
  });
}
