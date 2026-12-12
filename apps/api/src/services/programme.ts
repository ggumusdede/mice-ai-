// PRD v0.5 §20.11 / §23-8 etkinlik programı: saat saat akış (oturum: gün, başlangıç / bitiş, salon, açıklama) + konuşmacı /
// moderatör kayıtları; konuşmacının ulaşım ve konaklaması projedeki hizmet kalemlerine bağlanır. Program belgesi (`program`)
// bu veriden üretilir; her değişiklik belgeyi "eski" yapar (DB tetikleyicisi program_staleness, ana çatı 4). Silme yok:
// oturum / kişi "iptal" durumuna alınır (ana çatı 3).
import type { ProgramPerson, ProgramPersonRole, ProgramSession, ProgramView } from '@mice/shared';
import { eventSlotInAgencyTime, programWarnings, validSessionTimes } from '@mice/domain';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import type { Row } from '../lib/mappers.js';
import { getProjectRow } from './projects.js';
import { eventTimeInfo } from './outbound.js';

const EDIT_ROLES = new Set(['admin', 'clerk_sales', 'clerk_ops']);
const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function assertEditor(ctx: Ctx): void {
  if (!EDIT_ROLES.has(requireUser(ctx).role)) throw forbidden('Programı satış / operasyon / yönetici düzenler', 'PROGRAM_EDIT_ROLE');
}

const mapSession = (r: Row): ProgramSession => ({
  id: r.id, projectId: r.project_id, day: day(r.day), start: String(r.s ?? r.starts_at).slice(0, 5), end: String(r.e ?? r.ends_at).slice(0, 5), title: r.title,
  room: r.room ?? null, description: r.description ?? null, personIds: r.person_ids ?? [], status: r.status,
});
const mapPerson = (r: Row): ProgramPerson => ({
  id: r.id, projectId: r.project_id, fullName: r.full_name, role: r.role, organisation: r.organisation ?? null, title: r.title ?? null,
  travelItemId: r.travel_item_id ?? null, accommodationItemId: r.accommodation_item_id ?? null, status: r.status,
});

export async function programView(ctx: Ctx, projectId: string): Promise<ProgramView> {
  requireUser(ctx);
  const p = await getProjectRow(ctx, projectId);
  const sessions = (await ctx.db.query(
    `SELECT *, to_char(starts_at, 'HH24:MI') AS s, to_char(ends_at, 'HH24:MI') AS e FROM program_sessions WHERE project_id = $1 ORDER BY status, day, starts_at, created_at`, [projectId])).rows.map(mapSession);
  const people = (await ctx.db.query('SELECT * FROM program_people WHERE project_id = $1 ORDER BY status, full_name', [projectId])).rows.map(mapPerson);
  const warnings = programWarnings(sessions, people, { startDate: p.start_date ? day(p.start_date) : null, endDate: p.end_date ? day(p.end_date) : null });
  // v0.5-C §20.11: session times are event-local; show the agency clock next to them when the zones differ (and the rule says so)
  const rules = await ctx.rules();
  const time = await eventTimeInfo(ctx, p);
  const dual = time.differsFromAgency && rules.showAgencyTimeForForeignEvents !== false;
  for (const s of sessions) {
    if (!dual) { s.agencyTime = null; continue; }
    const a = eventSlotInAgencyTime(s.day, s.start, time.eventTimezone, time.agencyTimezone);
    const b = eventSlotInAgencyTime(s.day, s.end, time.eventTimezone, time.agencyTimezone);
    s.agencyTime = { day: a.day, start: a.time, end: b.time, dayShift: a.dayShift };
  }
  return { sessions, people, warnings, eventTimezone: time.eventTimezone, agencyTimezone: time.agencyTimezone, timeDifference: time.offsetLabel };
}

async function assertPeople(ctx: Ctx, projectId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const ok = (await ctx.db.query(`SELECT id FROM program_people WHERE project_id = $1 AND id = ANY($2) AND status = 'active'`, [projectId, ids])).rows.length;
  if (ok !== new Set(ids).size) throw badRequest('Konuşmacı bu projeye ait değil veya iptal edilmiş', undefined, 'INVALID_PROGRAM_PERSON');
}
async function assertItem(ctx: Ctx, projectId: string, itemId: string | null | undefined): Promise<void> {
  if (!itemId) return;
  const ok = (await ctx.db.query(`SELECT 1 FROM service_items WHERE id = $1 AND project_id = $2`, [itemId, projectId])).rows.length;
  if (!ok) throw badRequest('Hizmet kalemi bu projeye ait değil', undefined, 'INVALID_SERVICE_ITEM');
}

export interface SessionInput { day?: string; start?: string; end?: string; title?: string; room?: string | null; description?: string | null; personIds?: string[]; status?: 'active' | 'cancelled' }

export async function createSession(ctx: Ctx, projectId: string, b: Required<Pick<SessionInput, 'day' | 'start' | 'end' | 'title'>> & SessionInput): Promise<ProgramView> {
  assertEditor(ctx);
  await getProjectRow(ctx, projectId);
  if (!validSessionTimes(b.start, b.end)) throw badRequest('Bitiş saati başlangıçtan sonra olmalı (SS:DD)', undefined, 'INVALID_SESSION_TIME');
  await assertPeople(ctx, projectId, b.personIds ?? []);
  await ctx.db.query(
    `INSERT INTO program_sessions (tenant_id, project_id, day, starts_at, ends_at, title, room, description, person_ids, created_by)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [projectId, b.day, b.start, b.end, b.title.trim(), b.room?.trim() || null, b.description?.trim() || null, [...new Set(b.personIds ?? [])], ctx.user!.id]);
  return programView(ctx, projectId);
}

export async function patchSession(ctx: Ctx, sessionId: string, b: SessionInput): Promise<ProgramView> {
  assertEditor(ctx);
  const cur = (await ctx.db.query(`SELECT *, to_char(starts_at, 'HH24:MI') AS s, to_char(ends_at, 'HH24:MI') AS e FROM program_sessions WHERE id = $1`, [sessionId])).rows[0];
  if (!cur) throw notFound('Oturum');
  const start = b.start ?? cur.s;
  const end = b.end ?? cur.e;
  if (!validSessionTimes(start, end)) throw badRequest('Bitiş saati başlangıçtan sonra olmalı (SS:DD)', undefined, 'INVALID_SESSION_TIME');
  if (b.personIds) await assertPeople(ctx, cur.project_id, b.personIds);
  await ctx.db.query(
    `UPDATE program_sessions SET day = $2, starts_at = $3, ends_at = $4, title = $5, room = $6, description = $7, person_ids = $8, status = $9, updated_at = $10 WHERE id = $1`,
    [sessionId, b.day ?? day(cur.day), start, end, b.title?.trim() || cur.title, b.room === undefined ? cur.room : b.room?.trim() || null,
      b.description === undefined ? cur.description : b.description?.trim() || null, b.personIds ? [...new Set(b.personIds)] : cur.person_ids, b.status ?? cur.status, ctx.now()]);
  return programView(ctx, cur.project_id);
}

export interface PersonInput { fullName?: string; role?: ProgramPersonRole; organisation?: string | null; title?: string | null; travelItemId?: string | null; accommodationItemId?: string | null; status?: 'active' | 'cancelled' }

export async function createPerson(ctx: Ctx, projectId: string, b: PersonInput & { fullName: string }): Promise<ProgramView> {
  assertEditor(ctx);
  await getProjectRow(ctx, projectId);
  await assertItem(ctx, projectId, b.travelItemId);
  await assertItem(ctx, projectId, b.accommodationItemId);
  await ctx.db.query(
    `INSERT INTO program_people (tenant_id, project_id, full_name, role, organisation, title, travel_item_id, accommodation_item_id, created_by)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8)`,
    [projectId, b.fullName.trim(), b.role ?? 'speaker', b.organisation?.trim() || null, b.title?.trim() || null, b.travelItemId ?? null, b.accommodationItemId ?? null, ctx.user!.id]);
  return programView(ctx, projectId);
}

export async function patchPerson(ctx: Ctx, personId: string, b: PersonInput): Promise<ProgramView> {
  assertEditor(ctx);
  const cur = (await ctx.db.query('SELECT * FROM program_people WHERE id = $1', [personId])).rows[0];
  if (!cur) throw notFound('Konuşmacı');
  if (b.travelItemId !== undefined) await assertItem(ctx, cur.project_id, b.travelItemId);
  if (b.accommodationItemId !== undefined) await assertItem(ctx, cur.project_id, b.accommodationItemId);
  const pick = <T>(v: T | undefined, c: T): T => (v === undefined ? c : v);
  await ctx.db.query(
    `UPDATE program_people SET full_name = $2, role = $3, organisation = $4, title = $5, travel_item_id = $6, accommodation_item_id = $7, status = $8, updated_at = $9 WHERE id = $1`,
    [personId, b.fullName?.trim() || cur.full_name, pick(b.role, cur.role), pick(b.organisation, cur.organisation), pick(b.title, cur.title),
      pick(b.travelItemId, cur.travel_item_id), pick(b.accommodationItemId, cur.accommodation_item_id), pick(b.status, cur.status), ctx.now()]);
  return programView(ctx, cur.project_id);
}

/** Structured hour-by-hour rows for the program document (documents-b.ts). */
export async function programDocumentData(ctx: Ctx, projectId: string): Promise<{ sessions: ProgramSession[]; people: Map<string, ProgramPerson> }> {
  const v = await programView(ctx, projectId);
  return { sessions: v.sessions.filter((s) => s.status === 'active'), people: new Map(v.people.map((p) => [p.id, p])) };
}
