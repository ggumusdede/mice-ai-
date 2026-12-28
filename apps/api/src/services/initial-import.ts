// §8 İlk veri yükü — admin-only historical import: upload (XLSX via the zip guard / CSV) → staging (import_rows) →
// validation (domain normalizeImportRow + live-data checks) → MANUAL verification (per-row / bulk approve / reject, inline
// edit) → commit of approved rows into the live tables in ONE transaction (actor = the admin, import_batch_id on every row).
// Imported projects are `historical` (closed / lost, closed_at set): no active list, inbox, follow-up, ops-calendar or
// worker job picks them up, but similar projects / know-how, price-history medians, supplier scores and the rule-suggestion
// generator read them like any other closed project. Batches are never deleted: open → committed | abandoned.
import { createHash, randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import {
  DuplicateIndex, IMPORT_COMMIT_ORDER, IMPORT_ENTITIES, IMPORT_TEMPLATES, cellText, companyKey, describeCandidate, headerKey, historicalProjectCode,
  importNaturalKey, importWindowStart, isDedupEntity, localDate, matchHeaders, matchSalesOwner, normalizeEmail, normalizeImportRow,
  normalizeName, normalizePhone, parseCsv, rowStatus, slugTr, supplierScore,
  type DedupKind, type DedupRecord, type ImportCell, type ImportDedupEntity, type ImportEntity, type ImportIssue, type ImportIssueParams,
} from '@mice/domain';
import type {
  ImportBatch, ImportBatchDetail, ImportDuplicateCandidateView, ImportDuplicateRequest, ImportDuplicateTarget, ImportDuplicateView, ImportFile,
  ImportPreviewCounts, ImportReviewRequest, ImportRow, ImportRowsPage, ImportSummary,
} from '@mice/shared';
import type { Ctx } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { assertSafeZip } from '../lib/zip-guard.js';
import type { Row } from '../lib/mappers.js';
import { createDecision, decide } from './decisions.js';
import { currentFx, type FxSnapshot } from './fx.js';
import { projectRealizedFx } from './realized-fx.js';
import { nextSeq } from './projects.js';
import {
  CONTACT_INSERT_COLS, CUSTOMER_INSERT_ENC, contactBidx, contactKeys, customerPiiForInsert, mergeIntoContact, writeCustomerPii,
} from './contact-privacy.js';
import { blindTokens } from '../lib/crypto.js';

/** v0.6: one file may hold the whole founding load of an entity (≈ 20.000 kişi / tedarikçi). */
export const MAX_IMPORT_ROWS = 25_000;
/** rows per multi-row INSERT / UPDATE statement (staging, validation write-back, commit) */
const CHUNK = 1000;
const ENTITY_SQL_ORDER = `ARRAY['suppliers','customers','projects','service_lines','price_points','channel_prices','finance_movements','contacts']`;

async function inChunks<T>(items: T[], fn: (chunk: T[]) => Promise<unknown>, size = CHUNK): Promise<void> {
  for (let i = 0; i < items.length; i += size) await fn(items.slice(i, i + size));
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Admin only, human only: the initial load writes verified history that every later decision learns from. */
export function assertImportAdmin(ctx: Ctx): void {
  if (ctx.actor.type !== 'user' || ctx.user?.role !== 'admin') throw forbidden('Veri aktarımını yalnızca yönetici yapar', 'ADMIN_ONLY');
}

export function isImportEntity(e: string): e is ImportEntity {
  return (IMPORT_ENTITIES as readonly string[]).includes(e);
}

// ------------------------------------------------------------------ templates
export async function importTemplate(entity: ImportEntity, format: 'xlsx' | 'csv'): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
  const tpl = IMPORT_TEMPLATES[entity];
  if (format === 'csv') {
    const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const text = '﻿' + [tpl.columns.map((c) => esc(c.label)).join(';'), tpl.columns.map((c) => esc(c.example)).join(';')].join('\r\n') + '\r\n';
    return { fileName: `sablon-${entity}.csv`, mimeType: 'text/csv; charset=utf-8', data: Buffer.from(text, 'utf8') };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(tpl.sheet);
  ws.addRow(tpl.columns.map((c) => c.label)).font = { bold: true };
  ws.addRow(tpl.columns.map((c) => c.example));
  ws.columns.forEach((c) => { c.width = 22; });
  const help = wb.addWorksheet('Aciklama');
  help.addRow(['Sütun', 'Zorunlu', 'Açıklama']).font = { bold: true };
  for (const c of tpl.columns) help.addRow([c.label, c.required ? 'evet' : '', c.hint ?? '']);
  help.addRow([]);
  help.addRow(['Sayılar TR biçiminde (1.234,56) veya hücre sayısı; tarihler gg.aa.yyyy veya tarih hücresi. Yalnız ilk sayfa okunur; 2. satırdaki örneği silin.']);
  help.columns.forEach((c) => { c.width = 40; });
  const data = Buffer.from(await wb.xlsx.writeBuffer());
  return { fileName: `sablon-${entity}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data };
}

// ------------------------------------------------------------------ file parsing
export interface ImportUpload { filename: string; mimetype: string; buffer: Buffer }

function xlsxCell(v: unknown): ImportCell {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 'evet' : 'hayır';
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return xlsxCell(o.result);
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((x) => x.text).join('');
    if ('text' in o) return String(o.text);
    if ('error' in o) return null;
  }
  return String(v);
}

function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Excel "CSV" on Turkish Windows → Windows-1254
    try {
      return new TextDecoder('windows-1254').decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
}

export async function readImportFile(file: ImportUpload): Promise<ImportCell[][]> {
  const name = file.filename.toLowerCase();
  if (name.endsWith('.xlsx') || file.mimetype.includes('spreadsheetml')) {
    assertSafeZip(file.buffer); // G-18 zip-bomb guard before exceljs inflates anything
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const out: ImportCell[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1).map(xlsxCell);
      if (vals.some((v) => v != null && String(v).trim() !== '')) out.push(vals);
    });
    return out;
  }
  if (name.endsWith('.csv') || name.endsWith('.txt') || file.mimetype.startsWith('text/') || file.mimetype === 'application/vnd.ms-excel') {
    return parseCsv(decodeText(file.buffer));
  }
  throw badRequest('Dosya XLSX veya CSV olmalı', { mimetype: file.mimetype }, 'UNSUPPORTED_FILE');
}

// ------------------------------------------------------------------ mapping
function mapBatch(r: Row): ImportBatch {
  return {
    id: r.id, label: r.label, status: r.status, summary: r.summary ?? {}, createdBy: r.created_by, createdAt: iso(r.created_at)!,
    committedAt: iso(r.committed_at), committedBy: r.committed_by, abandonedAt: iso(r.abandoned_at), abandonReason: r.abandon_reason,
  };
}
function mapFile(r: Row): ImportFile {
  return { id: r.id, entity: r.entity, fileName: r.file_name, rowCount: r.row_count, unknownHeaders: r.unknown_headers ?? [], createdAt: iso(r.created_at)! };
}
function mapRow(r: Row): ImportRow {
  const { duplicate, ...resolved } = (r.resolved ?? {}) as Record<string, unknown> & { duplicate?: ImportDuplicateView };
  return {
    id: r.id, fileId: r.file_id, entity: r.entity, rowNo: r.row_no, input: r.input ?? {}, data: r.data ?? {}, status: r.status,
    issues: r.issues ?? [], review: r.review, resolved, committedEntityId: r.committed_entity_id ?? null,
    committedAction: r.committed_action ?? null, duplicate: duplicate ?? null,
  };
}

async function batchRow(ctx: Ctx, id: string, forUpdate = false): Promise<Row> {
  const r = (await ctx.db.query(`SELECT * FROM import_batches WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [id])).rows[0];
  if (!r) throw notFound('Aktarım');
  return r;
}
function assertOpen(b: Row): void {
  if (b.status !== 'open') throw conflict(b.status === 'committed' ? 'Aktarım zaten işlendi' : 'Aktarımdan vazgeçildi', 'BATCH_CLOSED');
}

async function activeRows(ctx: Ctx, batchId: string): Promise<Row[]> {
  const order = `array_position(${ENTITY_SQL_ORDER}, r.entity)`;
  return (await ctx.db.query(
    `SELECT r.* FROM import_rows r JOIN import_files f ON f.id = r.file_id AND f.superseded_at IS NULL
      WHERE r.batch_id = $1 ORDER BY ${order}, r.row_no`, [batchId])).rows;
}

export interface DetailOptions { rows?: 'all' | 'none' }

/** `rows: 'none'` (v0.6, large batches): batch + files + summary only; rows come page by page from listImportRows. */
export async function getBatchDetail(ctx: Ctx, id: string, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  const b = await batchRow(ctx, id);
  const files = (await ctx.db.query('SELECT * FROM import_files WHERE batch_id = $1 AND superseded_at IS NULL ORDER BY created_at', [id])).rows;
  return { batch: mapBatch(b), files: files.map(mapFile), rows: opts.rows === 'none' ? [] : (await activeRows(ctx, id)).map(mapRow) };
}

export interface RowFilter {
  entity?: ImportEntity; status?: 'ok' | 'warning' | 'error'; review?: 'pending' | 'approved' | 'rejected';
  duplicate?: 'pending' | 'any'; q?: string; offset?: number; limit?: number;
}

/** v0.6: one page of the verification table — errors first, then warnings (what needs a human comes first). */
export async function listImportRows(ctx: Ctx, batchId: string, f: RowFilter): Promise<ImportRowsPage> {
  assertImportAdmin(ctx);
  await batchRow(ctx, batchId);
  const where = ['r.batch_id = $1'];
  const p: unknown[] = [batchId];
  const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replace('?', `$${p.length}`)); };
  if (f.entity) add('r.entity = ?', f.entity);
  if (f.status) add('r.status = ?', f.status);
  if (f.review) add('r.review = ?', f.review);
  if (f.duplicate === 'pending') where.push(`(r.resolved->'duplicate'->>'pending')::boolean`);
  if (f.duplicate === 'any') where.push(`jsonb_array_length(COALESCE(r.resolved->'duplicate'->'candidates', '[]'::jsonb)) > 0`);
  if (f.q?.trim()) add(`r.input::text ILIKE ?`, `%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const offset = Math.max(f.offset ?? 0, 0);
  const from = `FROM import_rows r JOIN import_files fl ON fl.id = r.file_id AND fl.superseded_at IS NULL WHERE ${where.join(' AND ')}`;
  const total = Number((await ctx.db.query(`SELECT count(*)::int AS n ${from}`, p)).rows[0].n);
  const rows = (await ctx.db.query(
    `SELECT r.* ${from} ORDER BY array_position(ARRAY['error','warning','ok'], r.status), array_position(${ENTITY_SQL_ORDER}, r.entity), r.row_no
      LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  return { items: rows.map(mapRow), total, offset, limit };
}

export async function listBatches(ctx: Ctx): Promise<ImportBatch[]> {
  assertImportAdmin(ctx);
  return (await ctx.db.query('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 200')).rows.map(mapBatch);
}

export async function createBatch(ctx: Ctx, input: { label?: string }): Promise<ImportBatch> {
  assertImportAdmin(ctx);
  const { rows } = await ctx.db.query(
    `INSERT INTO import_batches (tenant_id, label, created_by) VALUES (app_tenant_id(), $1, $2) RETURNING *`, [input.label?.trim() || null, ctx.user!.id]);
  return mapBatch(rows[0]);
}

export async function abandonBatch(ctx: Ctx, id: string, reason?: string): Promise<ImportBatch> {
  assertImportAdmin(ctx);
  const b = await batchRow(ctx, id, true);
  assertOpen(b);
  const { rows } = await ctx.db.query(
    `UPDATE import_batches SET status = 'abandoned', abandoned_by = $2, abandoned_at = $3, abandon_reason = $4 WHERE id = $1 RETURNING *`,
    [id, ctx.user!.id, ctx.now(), reason?.trim() || null]);
  return mapBatch(rows[0]);
}

// ------------------------------------------------------------------ upload → staging
export async function addImportFile(ctx: Ctx, batchId: string, entity: ImportEntity, file: ImportUpload, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  const b = await batchRow(ctx, batchId, true);
  assertOpen(b);
  const sha = createHash('sha256').update(file.buffer).digest('hex');
  const same = (await ctx.db.query(
    `SELECT f.batch_id, b.status FROM import_files f JOIN import_batches b ON b.id = f.batch_id
      WHERE f.file_sha256 = $1 AND f.entity = $2 AND f.superseded_at IS NULL AND b.status <> 'abandoned'`, [sha, entity])).rows;
  // idempotent: the identical file is already staged in this batch → nothing new
  if (same.some((s) => s.batch_id === batchId)) return getBatchDetail(ctx, batchId, opts);
  if (same.length) throw conflict('Bu dosya başka bir aktarımda zaten yüklü', 'DUPLICATE_FILE', { batchId: same[0].batch_id, status: same[0].status });

  const table = await readImportFile(file);
  if (!table.length) throw badRequest('Dosyada satır bulunamadı', undefined, 'EMPTY_FILE');
  const header = matchHeaders(entity, table[0]);
  if (header.missing.length) throw badRequest(`Zorunlu sütun eksik: ${header.missing.join(', ')}`, { missing: header.missing, unknown: header.unknown }, 'MISSING_COLUMNS');
  const body = table.slice(1);
  if (!body.length) throw badRequest('Başlık satırından sonra veri yok', undefined, 'EMPTY_FILE');
  if (body.length > MAX_IMPORT_ROWS) throw badRequest(`Bir dosya en fazla ${MAX_IMPORT_ROWS} satır içerebilir (${body.length}); dosyayı bölün`, undefined, 'FILE_TOO_LARGE');

  await ctx.db.query('UPDATE import_files SET superseded_at = $3 WHERE batch_id = $1 AND entity = $2 AND superseded_at IS NULL', [batchId, entity, ctx.now()]);
  const f = (await ctx.db.query(
    `INSERT INTO import_files (tenant_id, batch_id, entity, file_name, file_sha256, row_count, unknown_headers, uploaded_by)
     VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [batchId, entity, file.filename.slice(0, 200), sha, body.length, header.unknown, ctx.user!.id])).rows[0];
  const headers = table[0].map((h, j) => cellText(h) || `col${j + 1}`);
  const staged = body.map((cells, i) => {
    const input: Record<string, ImportCell> = {};
    header.keys.forEach((k, j) => { if (k) input[k] = cells[j] ?? null; });
    const raw: Record<string, ImportCell> = {};
    headers.forEach((h, j) => { raw[h] = cells[j] ?? null; });
    return { row_no: i + 2, raw, input };
  });
  // v0.6: multi-row INSERTs (1.000 rows / statement) inside the same tenant transaction — 20.000 rows in seconds
  await inChunks(staged, (chunk) => ctx.db.query(
    `INSERT INTO import_rows (tenant_id, batch_id, file_id, entity, row_no, raw, input)
     SELECT app_tenant_id(), $1, $2, $3, x.row_no, x.raw, x.input FROM jsonb_to_recordset($4::jsonb) AS x(row_no int, raw jsonb, input jsonb)`,
    [batchId, f.id, entity, JSON.stringify(chunk)]));
  await validateBatch(ctx, batchId);
  return getBatchDetail(ctx, batchId, opts);
}

// ------------------------------------------------------------------ validation (row-level + live data)
interface Staged { rowId: string; usable: boolean; vkn: string | null; nameKey: string; cityKey?: string; data: Record<string, unknown> }
type Ref = { existingId: string } | { stagedRowId: string };

interface Lookup {
  fx: FxSnapshot;
  suppliers: Row[];
  customers: Row[];
  /** v0.6: live business contacts (not merged) */
  contacts: Row[];
  histProjects: Map<string, Row>;
  liveProjectKeys: Set<string>;
  /** v0.5 D-3: users for the optional "Satış sorumlusu" column */
  users: Row[];
  histItemKeys: Set<string>;
  priceKeys: Set<string>;
  channelKeys: Set<string>;
}

const phKey = (supplierId: string, kind: unknown, date: unknown, unit: unknown, price: unknown, cur: unknown, room: unknown) =>
  [supplierId, kind, String(date).slice(0, 10), unit, Number(price).toFixed(2), cur, String(room ?? '').toUpperCase()].join('|');
const cpKey = (supplierId: string, date: unknown, room: unknown, board: unknown, canc: unknown, price: unknown, cur: unknown) =>
  [supplierId, String(date).slice(0, 10), String(room ?? '').toUpperCase(), String(board ?? '').toUpperCase(), canc, Number(price).toFixed(2), cur].join('|');
const itemKey = (projectId: string, kind: unknown, desc: unknown, date: unknown, qty: unknown) =>
  [projectId, kind, normalizeName(String(desc ?? '')), String(date ?? '').slice(0, 10), Number(qty).toFixed(2)].join('|');

async function loadLookup(ctx: Ctx, windowStart: string): Promise<Lookup> {
  const q = (sql: string, p: unknown[] = []) => ctx.db.query(sql, p).then((r) => r.rows);
  const hist = await q(`SELECT id, source_ref, outcome, start_date, pax, city, district FROM projects WHERE historical`);
  return {
    fx: await currentFx(ctx.db),
    // v0.6 kayıt birleştirme: merged records are not matched (their survivor is)
    suppliers: await q('SELECT id, name, tax_number, city, district, kinds, status, segment, email, phone, contact_email, contact_phone FROM suppliers WHERE merged_into IS NULL'),
    // v0.6 K-1: customer / contact e-mail and phone are encrypted — duplicate detection reads only their blind index (pii_bidx)
    customers: await q('SELECT id, name, tax_number, short_code, city, pii_bidx FROM customers WHERE merged_into IS NULL'),
    contacts: await q(`SELECT id, full_name, pii_bidx, supplier_id, customer_id, organization_name, city FROM contacts WHERE status <> 'merged'`),
    histProjects: new Map(hist.map((h) => [h.source_ref, h])),
    users: await q('SELECT id, email, full_name, active FROM users'),
    liveProjectKeys: new Set((await q(`SELECT customer_id, start_date FROM projects WHERE NOT historical AND customer_id IS NOT NULL AND start_date IS NOT NULL`))
      .map((r) => `${r.customer_id}|${r.start_date}`)),
    histItemKeys: new Set((await q(`SELECT si.project_id, si.kind, si.description, si.date_from, si.quantity FROM service_items si JOIN projects p ON p.id = si.project_id WHERE p.historical`))
      .map((r) => itemKey(r.project_id, r.kind, r.description, r.date_from, r.quantity))),
    priceKeys: new Set((await q(`SELECT supplier_id, kind, service_date, unit, unit_price, currency, room_type FROM price_history WHERE supplier_id IS NOT NULL AND service_date >= $1`, [windowStart]))
      .map((r) => phKey(r.supplier_id, r.kind, r.service_date, r.unit, r.unit_price, r.currency, r.room_type))),
    channelKeys: new Set((await q(`SELECT supplier_id, stay_date, room_type, board, cancellation, price, currency FROM channel_prices WHERE stay_date >= $1::date - 31`, [windowStart]))
      .map((r) => cpKey(r.supplier_id, r.stay_date, r.room_type, r.board, r.cancellation, r.price, r.currency))),
  };
}

const digits = (v: unknown) => (v == null ? '' : String(v).replace(/\D/g, ''));

/** Supplier / customer resolution by VKN, then normalized name — hash lookups (v0.6: 20.000 rows × thousands of records). */
class PartyIndex {
  private readonly byVkn = new Map<string, Row>();
  private readonly byName = new Map<string, Row[]>();
  private readonly stagedByVkn = new Map<string, Staged>();
  private readonly stagedByName = new Map<string, Staged[]>();
  readonly ids = new Set<string>();
  constructor(existing: Row[]) {
    for (const e of existing) {
      this.ids.add(e.id);
      const v = digits(e.tax_number);
      if (v && !this.byVkn.has(v)) this.byVkn.set(v, e);
      const k = normalizeName(e.name);
      if (k) (this.byName.get(k) ?? this.byName.set(k, []).get(k)!).push(e);
    }
  }
  addStaged(s: Staged): void {
    if (s.vkn && !this.stagedByVkn.has(s.vkn)) this.stagedByVkn.set(s.vkn, s);
    if (s.nameKey) (this.stagedByName.get(s.nameKey) ?? this.stagedByName.set(s.nameKey, []).get(s.nameKey)!).push(s);
  }
  resolve(vkn: string | null, name: string | null): { ref: Ref | null; ambiguous: boolean; label: string | null; stagedUnusable?: boolean } {
    if (vkn) {
      const e = this.byVkn.get(vkn);
      if (e) return { ref: { existingId: e.id }, ambiguous: false, label: e.name };
      const s = this.stagedByVkn.get(vkn);
      if (s) return s.usable ? { ref: { stagedRowId: s.rowId }, ambiguous: false, label: String(s.data.name) } : { ref: null, ambiguous: false, label: null, stagedUnusable: true };
    }
    const key = normalizeName(name);
    if (!key) return { ref: null, ambiguous: false, label: null };
    const es = this.byName.get(key) ?? [];
    if (es.length > 1) return { ref: null, ambiguous: true, label: null };
    if (es.length === 1) return { ref: { existingId: es[0].id }, ambiguous: false, label: es[0].name };
    const ss = this.stagedByName.get(key) ?? [];
    if (ss.length > 1) return { ref: null, ambiguous: true, label: null };
    if (ss.length === 1) return ss[0].usable ? { ref: { stagedRowId: ss[0].rowId }, ambiguous: false, label: String(ss[0].data.name) } : { ref: null, ambiguous: false, label: null, stagedUnusable: true };
    return { ref: null, ambiguous: false, label: null };
  }
}

function emptySummary(): ImportSummary {
  return { rows: 0, ok: 0, warning: 0, error: 0, pending: 0, approved: 0, rejected: 0, byEntity: {} };
}
const emptyCounts = (): ImportPreviewCounts => ({ new: 0, merge: 0, duplicatePending: 0, error: 0, rejected: 0 });

// ---- v0.6 duplicate proposals (suppliers / customers / contacts) -----------------------------------------------------------
const DEDUP_KIND: Record<ImportDedupEntity, DedupKind> = { suppliers: 'company', customers: 'company', contacts: 'person' };

function liveDedupRecord(entity: ImportDedupEntity, e: Row): DedupRecord {
  if (entity === 'suppliers') {
    return { id: e.id, name: e.name, taxNo: digits(e.tax_number) || null, city: e.city, emails: [e.email, e.contact_email],
      phones: [e.phone, e.contact_phone].map((p) => normalizePhone(p).value) };
  }
  // v0.6 K-1: encrypted customers / contacts take part through their blind-index tokens only (exact e-mail / phone / domain)
  if (entity === 'customers') return { id: e.id, name: e.name, taxNo: digits(e.tax_number) || null, city: e.city, blindKeys: e.pii_bidx ?? [] };
  return { id: e.id, name: e.full_name, blindKeys: e.pii_bidx ?? [], city: e.city, org: e.supplier_id ?? e.customer_id ?? null };
}

/** Blind-index tokens of a staged row's plain values (same HMAC as the live records → exact matches still found). */
type Bidx = (v: { emails?: (string | null)[]; phones?: (string | null)[] }) => string[];

function stagedDedupRecord(entity: ImportDedupEntity, rowId: string, d: Record<string, unknown>, org: string | null, bidx: Bidx): DedupRecord {
  const s = (v: unknown) => (v == null ? null : String(v));
  if (entity === 'contacts') return { id: rowId, name: s(d.fullName), blindKeys: bidx({ emails: [s(d.email)], phones: [s(d.phone), s(d.mobile)] }), city: s(d.city), org };
  if (entity === 'customers') {
    return { id: rowId, name: s(d.name), taxNo: s(d.vkn), city: s(d.city),
      blindKeys: bidx({ emails: [s(d.companyEmail), s(d.contactEmail)], phones: [s(d.companyPhone), s(d.contactPhone)] }) };
  }
  const emails = [s(d.email), s(d.contactEmail)];
  const phones = [d.phone, d.contactPhone].map((p) => normalizePhone(p).value);
  return { id: rowId, name: s(d.name), taxNo: s(d.vkn), city: s(d.city), emails, phones };
}

// v0.6 K-1: a live contact's label carries no e-mail (it is encrypted; the label is stored in the staging row)
const liveLabel = (entity: ImportDedupEntity, e: Row): string =>
  entity === 'contacts' ? [e.full_name, e.organization_name, e.city].filter(Boolean).join(' · ') : [e.name, e.city, e.tax_number].filter(Boolean).join(' · ');
const stagedLabel = (entity: ImportDedupEntity, d: Record<string, unknown>): string =>
  (entity === 'contacts' ? [d.fullName, d.organization, d.email] : [d.name, d.city, d.vkn]).filter((x) => x != null && x !== '').join(' · ');

const sameTarget = (a: ImportDuplicateTarget | null | undefined, b: ImportDuplicateTarget | null | undefined) =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** Re-runs every check for the batch's active rows (idempotent; only changed rows are written, 1.000 per statement). */
export async function validateBatch(ctx: Ctx, batchId: string): Promise<ImportSummary> {
  const rules = await ctx.rules();
  const today = localDate(ctx.now(), rules.businessHours.timezone);
  const windowMonths = Number(rules.initialImportWindowMonths ?? 18);
  const windowStart = importWindowStart(today, windowMonths);
  const L = await loadLookup(ctx, windowStart);
  const bidxKey = contactKeys(ctx).bidx;
  const bidx: Bidx = (v) => blindTokens(bidxKey, v);
  const rows = await activeRows(ctx, batchId);
  const party = { suppliers: new PartyIndex(L.suppliers), customers: new PartyIndex(L.customers) };
  const live: Record<ImportDedupEntity, Map<string, Row>> = {
    suppliers: new Map(L.suppliers.map((x) => [x.id, x])), customers: new Map(L.customers.map((x) => [x.id, x])), contacts: new Map(L.contacts.map((x) => [x.id, x])),
  };
  const dedup = {} as Record<ImportDedupEntity, DuplicateIndex>;
  for (const e of ['suppliers', 'customers', 'contacts'] as const) {
    dedup[e] = new DuplicateIndex(DEDUP_KIND[e]);
    for (const x of live[e].values()) dedup[e].add(liveDedupRecord(e, x), 'existing');
  }
  /** staged dedup rows seen so far: id → { usable, label, rowNo, existingId (when it links to a live record) } */
  const stagedSeen = new Map<string, { usable: boolean; label: string; rowNo: number; existingId?: string }>();
  const stagedProjects = new Map<string, Staged>();
  const seenKeys = new Map<string, number>();
  const summary = emptySummary();
  summary.windowMonths = windowMonths;
  summary.windowStart = windowStart;
  const preview = { ...emptyCounts(), byEntity: {} as Partial<Record<ImportEntity, ImportPreviewCounts>> };
  const changes: Record<string, unknown>[] = [];

  for (const r of rows) {
    const entity = r.entity as ImportEntity;
    const { data, issues } = normalizeImportRow(entity, r.input ?? {}, { today, windowMonths });
    const resolved: Record<string, unknown> = {};
    const err = (code: string, message: string, field?: string, params?: ImportIssueParams) => issues.push({ code, severity: 'error', message, field, ...(params ? { params } : {}) });
    const warn = (code: string, message: string, field?: string, params?: ImportIssueParams) => issues.push({ code, severity: 'warning', message, field, ...(params ? { params } : {}) });
    const info = (code: string, message: string, field?: string, params?: ImportIssueParams) => issues.push({ code, severity: 'info', message, field, ...(params ? { params } : {}) });
    const nk = importNaturalKey(entity, data);
    // v0.6: founding-load entities get a "birleştir / ayrı tut" proposal instead of the in-file duplicate error
    if (!isDedupEntity(entity)) {
      const firstRow = seenKeys.get(`${entity}:${nk}`);
      if (firstRow != null) err('DUPLICATE_IN_FILE', `Dosyada mükerrer satır (satır ${firstRow} ile aynı)`, undefined, { row: firstRow });
      else seenKeys.set(`${entity}:${nk}`, r.row_no);
    }
    const currencyKnown = (cur: unknown) => {
      if (cur && !L.fx.rates[String(cur)]) err('FX_MISSING', `${cur} için kur kaydı yok (EUR karşılığı hesaplanamaz)`, 'currency', { currency: String(cur) });
    };
    const supplierRef = (required: boolean) => {
      const name = (data.supplier as string | null) ?? null;
      const vkn = (data.supplierVkn as string | null) ?? null;
      if (!name && !vkn) return null;
      const res = party.suppliers.resolve(vkn, name);
      if (res.ambiguous) err('SUPPLIER_AMBIGUOUS', `Tedarikçi adı birden fazla kayıtla eşleşti: ${name} — VKN girin`, 'supplier', { name: String(name) });
      else if (res.stagedUnusable) err('SUPPLIER_NOT_USABLE', 'Bağlı tedarikçi satırı hatalı veya reddedildi', 'supplier');
      else if (!res.ref) {
        if (required || name || vkn) err('SUPPLIER_NOT_FOUND', `Tedarikçi bulunamadı: ${name ?? vkn} — tedarikçi dosyasına ekleyin veya adı düzeltin`, 'supplier', { name: String(name ?? vkn) });
      } else {
        resolved.supplier = { ...res.ref, name: res.label };
        if ('stagedRowId' in res.ref) info('SUPPLIER_IN_BATCH', `Tedarikçi bu aktarımdan: ${res.label}`, 'supplier', { name: String(res.label) });
      }
      return res.ref;
    };
    let dupView: ImportDuplicateView | null = null;

    // v0.6 contacts: the organisation the person belongs to (supplier / venue or customer company; optional)
    let orgKey: string | null = null;
    if (entity === 'contacts' && (data.organization || data.organizationVkn)) {
      const name = (data.organization as string | null) ?? null;
      const vkn = (data.organizationVkn as string | null) ?? null;
      const type = data.organizationType as 'supplier' | 'customer' | null;
      const sup = type !== 'customer' ? party.suppliers.resolve(vkn, name) : null;
      const cus = type !== 'supplier' ? party.customers.resolve(vkn, name) : null;
      const hit = sup?.ref && cus?.ref ? null : sup?.ref ? { k: 'supplier', res: sup } : cus?.ref ? { k: 'customer', res: cus } : null;
      if (sup?.ref && cus?.ref) warn('ORGANIZATION_AMBIGUOUS', `"${name}" hem tedarikçi hem müşteri olarak var — Firma türü yazın; kişi bağlantısız aktarılır`, 'organization_type', { name: String(name), variant: 'both' });
      else if (sup?.ambiguous || cus?.ambiguous) warn('ORGANIZATION_AMBIGUOUS', `Firma adı birden fazla kayıtla eşleşti: ${name} — Firma VKN yazın; kişi bağlantısız aktarılır`, 'organization', { name: String(name), variant: 'ambiguous' });
      else if (sup?.stagedUnusable || cus?.stagedUnusable) warn('ORGANIZATION_NOT_USABLE', 'Bağlı firma satırı hatalı veya reddedildi — kişi bağlantısız aktarılır', 'organization');
      else if (!hit) warn('ORGANIZATION_NOT_FOUND', `Firma bulunamadı: ${name ?? vkn} — kişi firma adıyla (bağlantısız) aktarılır`, 'organization', { name: String(name ?? vkn) });
      if (hit) {
        resolved[hit.k] = { ...hit.res.ref, name: hit.res.label };
        const ref = hit.res.ref!;
        orgKey = 'existingId' in ref ? ref.existingId : stagedSeen.get(ref.stagedRowId)?.existingId ?? ref.stagedRowId;
        if ('stagedRowId' in ref) info('ORGANIZATION_IN_BATCH', `Firma bu aktarımdan: ${hit.res.label}`, 'organization', { name: String(hit.res.label) });
      }
    }

    switch (entity) {
      case 'suppliers':
      case 'customers':
      case 'contacts': {
        const dupRec = stagedDedupRecord(entity, r.id, data, orgKey, bidx);
        const cands = (rowStatus(issues) === 'error' && !data.name && !data.fullName) ? [] : dedup[entity].candidates(dupRec, 3);
        const views: ImportDuplicateCandidateView[] = cands.map((c) => {
          const st = c.source === 'staged' ? stagedSeen.get(c.id) : undefined;
          return {
            target: c.source === 'existing' ? { existingId: c.id } : { stagedRowId: c.id },
            label: c.source === 'existing' ? liveLabel(entity, live[entity].get(c.id)!) : st?.label ?? '',
            ...(st ? { rowNo: st.rowNo } : {}),
            confidence: c.confidence, score: c.score, reasons: c.reasons, reasonText: describeCandidate(c),
          };
        });
        const stored = (r.dup_target ?? null) as ImportDuplicateTarget | null;
        const targetOk = (t: ImportDuplicateTarget | null) =>
          !!t && ('existingId' in t ? live[entity].has(t.existingId) : stagedSeen.has(t.stagedRowId));
        let decision: 'merge' | 'separate' | null = null;
        let target: ImportDuplicateTarget | null = null;
        let defaulted = false;
        if (r.dup_decision === 'separate') decision = 'separate';
        else if (r.dup_decision === 'merge' && targetOk(stored)) { decision = 'merge'; target = stored; }
        else {
          // an exact match with exactly ONE live record is proposed as "birleştir" (bağlanır) — visible, changeable, and the
          // row still needs the human approval; everything else waits for an explicit decision
          const exactLive = views.filter((v) => v.confidence === 'exact' && 'existingId' in v.target);
          if (exactLive.length === 1 && views[0] === exactLive[0]) { decision = 'merge'; target = exactLive[0].target; defaulted = true; }
        }
        if (views.length || decision) {
          dupView = { candidates: views, decision, target, defaulted, pending: views.length > 0 && decision == null };
        }
        if (decision === 'merge' && target && 'existingId' in target) {
          const hit = live[entity].get(target.existingId)!;
          resolved.existingId = hit.id;
          const via = views.find((v) => sameTarget(v.target, target));
          if (defaulted) {
            warn('EXISTING_RECORD', `Mevcut kayıtla eşleşti (${via?.reasons.includes('tax_no') ? 'VKN' : via?.reasonText ?? 'ad'}): ${liveLabel(entity, hit)} — yeni kayıt açılmaz, bağlanır (boş alanlar dosyadan tamamlanır)`, undefined,
              { label: liveLabel(entity, hit), reasons: via?.reasons.includes('tax_no') ? 'tax_no' : (via?.reasons ?? []).join(','), score: via?.score ?? 0, confidence: via?.confidence ?? 'exact' });
          } else info('MERGE_EXISTING', `Mevcut kayıtla birleştirilecek: ${liveLabel(entity, hit)} (boş alanlar dosyadan tamamlanır)`, undefined, { label: liveLabel(entity, hit) });
          if (entity === 'suppliers' && data.accredit) warn('ACCREDIT_IGNORED', 'Mevcut tedarikçide akreditasyon karar kutusundan istenir; aktarım değiştirmez', 'accredit');
          if (entity !== 'contacts' && via?.reasons.includes('tax_no') && companyKey(hit.name) !== companyKey(data.name as string)) {
            warn('NAME_DIFFERS', `VKN eşleşti ama ad farklı (sistemde: ${hit.name})`, 'name', { name: hit.name });
          }
        } else if (decision === 'merge' && target && 'stagedRowId' in target) {
          const st = stagedSeen.get(target.stagedRowId)!;
          if (!st.usable) err('DUPLICATE_TARGET_NOT_USABLE', `Birleştirilecek satır ${st.rowNo} hatalı veya reddedildi — kararı değiştirin`, undefined, { row: st.rowNo });
          else {
            resolved.mergeInto = { stagedRowId: target.stagedRowId };
            info('MERGE_IN_FILE', `Satır ${st.rowNo} ile birleştirilecek (${st.label}); boş alanlar bu satırdan tamamlanır`, undefined, { row: st.rowNo, label: st.label });
          }
        } else if (decision === 'separate') {
          info('KEEP_SEPARATE', 'Ayrı kayıt olarak aktarılacak (mükerrer önerisi reddedildi)');
        } else if (views.length) {
          const v = views[0];
          warn('DUPLICATE_DECISION_NEEDED', `${v.confidence === 'exact' ? 'Mükerrer' : 'Olası mükerrer'}: ${v.rowNo ? `satır ${v.rowNo} — ` : 'sistemde — '}${v.label} (${v.reasonText}) — Birleştir veya Ayrı tut`, undefined,
            { confidence: v.confidence, ...(v.rowNo ? { row: v.rowNo } : {}), label: v.label, reasons: v.reasons.join(','), score: v.score });
        }
        break;
      }
      case 'projects': {
        const ref = slugTr(String(data.code ?? ''));
        if (ref && L.histProjects.has(ref)) err('ALREADY_IMPORTED', 'Bu proje kodu daha önce aktarıldı', 'code');
        // v0.5 D-3: optional sales owner → user (e-mail or full name); unmatched = warning, the project is imported without owner
        if (data.salesOwner) {
          const m = matchSalesOwner(String(data.salesOwner), L.users.map((u) => ({ id: u.id, email: u.email, fullName: u.full_name })));
          if (m.userId) resolved.ownerId = m.userId;
          else warn(m.reason === 'ambiguous' ? 'SALES_OWNER_AMBIGUOUS' : 'SALES_OWNER_NOT_FOUND',
            m.reason === 'ambiguous' ? `Satış sorumlusu birden fazla kullanıcıyla eşleşti: ${data.salesOwner} — e-posta yazın` : `Satış sorumlusu kullanıcılarla eşleşmedi: ${data.salesOwner} — proje sahipsiz aktarılır (ekip performansına girmez)`, 'sales_owner', { name: String(data.salesOwner) });
        }
        if (data.customer || data.customerVkn) {
          const res = party.customers.resolve((data.customerVkn as string | null) ?? null, (data.customer as string | null) ?? null);
          if (res.ambiguous) err('CUSTOMER_AMBIGUOUS', 'Müşteri adı birden fazla kayıtla eşleşti — VKN girin', 'customer');
          else if (res.stagedUnusable) err('CUSTOMER_NOT_USABLE', 'Bağlı müşteri satırı hatalı veya reddedildi', 'customer');
          else if (!res.ref) err('CUSTOMER_NOT_FOUND', `Müşteri bulunamadı: ${data.customer} — müşteri dosyasına ekleyin veya adı düzeltin`, 'customer', { name: String(data.customer) });
          else {
            resolved.customer = { ...res.ref, name: res.label };
            if ('existingId' in res.ref && data.startDate && L.liveProjectKeys.has(`${res.ref.existingId}|${data.startDate}`)) {
              warn('POSSIBLE_DUPLICATE', 'Aynı müşteri ve başlangıç tarihli canlı bir proje var — mükerrer olabilir');
            }
          }
        }
        break;
      }
      case 'service_lines': {
        const code = slugTr(String(data.projectCode ?? ''));
        const sp = stagedProjects.get(code);
        let projectRef: Ref | null = null;
        if (sp) {
          if (!sp.usable) err('PROJECT_NOT_USABLE', 'Bağlı proje satırı hatalı veya reddedildi', 'project_code');
          else projectRef = { stagedRowId: sp.rowId };
        } else if (L.histProjects.has(code)) {
          const hp = L.histProjects.get(code)!;
          projectRef = { existingId: hp.id };
          if (L.histItemKeys.has(itemKey(hp.id, data.kind, data.description, data.dateFrom ?? hp.start_date, data.quantity))) err('ALREADY_IMPORTED', 'Bu kalem bu projeye daha önce aktarıldı');
          else info('PROJECT_EXISTING', 'Daha önce aktarılmış geçmiş projeye eklenir', 'project_code');
        } else if (code) err('PROJECT_NOT_FOUND', `Proje bulunamadı: ${data.projectCode} — proje dosyasına ekleyin`, 'project_code', { code: String(data.projectCode) });
        if (projectRef) resolved.project = projectRef;
        supplierRef(false);
        currencyKnown(data.currency);
        break;
      }
      case 'finance_movements': {
        const code = slugTr(String(data.projectCode ?? ''));
        const sp = stagedProjects.get(code);
        if (sp) {
          if (!sp.usable) err('PROJECT_NOT_USABLE', 'Bağlı proje satırı hatalı veya reddedildi', 'project_code');
          else resolved.project = { stagedRowId: sp.rowId };
        } else if (L.histProjects.has(code)) {
          resolved.project = { existingId: L.histProjects.get(code)!.id };
          info('PROJECT_EXISTING', 'Daha önce aktarılmış geçmiş projeye eklenir', 'project_code');
        } else if (code) err('PROJECT_NOT_FOUND', `Proje bulunamadı: ${data.projectCode} — proje dosyasına ekleyin`, 'project_code', { code: String(data.projectCode) });
        if (data.type === 'supplier_invoice' || data.type === 'payment') supplierRef(false);
        currencyKnown(data.currency);
        break;
      }
      case 'price_points':
      case 'channel_prices': {
        const sref = supplierRef(true);
        currencyKnown(data.currency);
        if (sref && 'existingId' in sref) {
          const dup = entity === 'price_points'
            ? L.priceKeys.has(phKey(sref.existingId, data.kind, data.date, data.unit, data.price, data.currency, data.roomType))
            : L.channelKeys.has(cpKey(sref.existingId, data.stayDate, data.roomType, data.board, data.cancellation, data.price, data.currency));
          if (dup) err('ALREADY_IMPORTED', 'Aynı fiyat kaydı sistemde zaten var');
          if (entity === 'channel_prices') {
            const s = live.suppliers.get(sref.existingId);
            if (s && !(s.kinds ?? []).includes('accommodation')) warn('NOT_ACCOMMODATION', 'Kanal fiyatı yalnız konaklama tedarikçileri için anlamlı');
          }
        }
        break;
      }
    }
    if (dupView) resolved.duplicate = dupView;

    const status = rowStatus(issues);
    // an approved row that became invalid — or now needs a duplicate decision — must be reviewed again
    const review = (status === 'error' || dupView?.pending) && r.review === 'approved' ? 'pending' : r.review;
    const usable = status !== 'error' && review !== 'rejected';
    if (isDedupEntity(entity)) {
      const label = stagedLabel(entity, data);
      const mergesInFile = !!resolved.mergeInto;
      const existingId = (resolved.existingId as string | undefined) ?? undefined;
      stagedSeen.set(r.id, { usable, label, rowNo: r.row_no, ...(existingId ? { existingId } : {}) });
      // only a row that becomes its OWN new record is a merge target / reference for later rows
      if (usable && !mergesInFile && !existingId) dedup[entity].add(stagedDedupRecord(entity, r.id, data, orgKey, bidx), 'staged');
      // an undecided in-file duplicate is not a reference target yet (references resolve to the earlier, primary row)
      const pendingInFile = !!dupView?.pending && 'stagedRowId' in (dupView.candidates[0]?.target ?? {});
      if (entity !== 'contacts' && !mergesInFile && !pendingInFile) {
        party[entity].addStaged({ rowId: r.id, usable, vkn: (data.vkn as string | null) ?? null, nameKey: normalizeName(data.name as string), data });
      }
    } else if (entity === 'projects' && data.code) {
      const k = slugTr(String(data.code));
      if (!stagedProjects.has(k)) stagedProjects.set(k, { rowId: r.id, usable, vkn: null, nameKey: k, data });
    }
    const changed = JSON.stringify(data) !== JSON.stringify(r.data) || JSON.stringify(issues) !== JSON.stringify(r.issues)
      || JSON.stringify(resolved) !== JSON.stringify(r.resolved) || status !== r.status || review !== r.review || nk !== r.natural_key;
    if (changed && !r.committed_at) changes.push({ id: r.id, data, issues, resolved, status, review, natural_key: nk });
    summary.rows++;
    summary[status]++;
    summary[review as 'pending' | 'approved' | 'rejected']++;
    const e = (summary.byEntity[entity] ??= { rows: 0, ok: 0, warning: 0, error: 0, approved: 0, pending: 0 });
    e.rows++;
    e[status]++;
    if (review === 'approved') e.approved++;
    if (review === 'pending' && status !== 'error') e.pending++;
    // dry-run preview: what a commit would do with this row right now
    const pe = (preview.byEntity[entity] ??= emptyCounts());
    const bucket: keyof ImportPreviewCounts = status === 'error' ? 'error' : review === 'rejected' ? 'rejected' : dupView?.pending ? 'duplicatePending'
      : resolved.existingId || resolved.mergeInto ? 'merge' : 'new';
    pe[bucket]++;
    preview[bucket]++;
  }
  await inChunks(changes, (chunk) => ctx.db.query(
    `UPDATE import_rows r SET data = x.data, issues = x.issues, resolved = x.resolved, status = x.status, review = x.review, natural_key = x.natural_key
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, data jsonb, issues jsonb, resolved jsonb, status text, review text, natural_key text)
      WHERE r.id = x.id AND r.committed_at IS NULL`, [JSON.stringify(chunk)]));
  summary.preview = preview;
  const prev = (await ctx.db.query('SELECT summary FROM import_batches WHERE id = $1', [batchId])).rows[0]?.summary ?? {};
  if (prev.committed) summary.committed = prev.committed;
  await ctx.db.query('UPDATE import_batches SET summary = $2 WHERE id = $1 AND status = $3', [batchId, JSON.stringify(summary), 'open']);
  return summary;
}

export async function revalidateBatch(ctx: Ctx, batchId: string, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  assertOpen(await batchRow(ctx, batchId, true));
  await validateBatch(ctx, batchId);
  return getBatchDetail(ctx, batchId, opts);
}

// ------------------------------------------------------------------ v0.6 duplicate decisions ("birleştir / ayrı tut")
/** Human decision on duplicate proposals. Never silent: every decision is a row update by this admin (audited). */
export async function decideDuplicates(ctx: Ctx, batchId: string, req: ImportDuplicateRequest, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  assertOpen(await batchRow(ctx, batchId, true));
  const rows = await activeRows(ctx, batchId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const updates: { id: string; decision: string | null; target: ImportDuplicateTarget | null }[] = [];
  for (const d of req.decisions ?? []) {
    const r = byId.get(d.rowId);
    if (!r) throw notFound('Aktarım satırı');
    if (r.committed_at) throw conflict('Satır zaten aktarıldı', 'ROW_COMMITTED');
    const view = r.resolved?.duplicate as ImportDuplicateView | undefined;
    if (d.action === 'reset') { updates.push({ id: r.id, decision: null, target: null }); continue; }
    if (d.action === 'separate') { updates.push({ id: r.id, decision: 'separate', target: null }); continue; }
    const target = d.target ?? view?.candidates[0]?.target ?? null;
    if (!target || !view?.candidates.some((c) => sameTarget(c.target, target))) {
      throw badRequest('Birleştirme hedefi bu satırın mükerrer önerilerinden biri olmalı', undefined, 'INVALID_MERGE_TARGET');
    }
    updates.push({ id: r.id, decision: 'merge', target });
  }
  if (req.mergeExact) {
    for (const r of rows) {
      const view = r.resolved?.duplicate as ImportDuplicateView | undefined;
      if (r.committed_at || !view?.pending || (req.entity && r.entity !== req.entity)) continue;
      const best = view.candidates[0];
      if (best?.confidence === 'exact') updates.push({ id: r.id, decision: 'merge', target: best.target });
    }
  }
  if (!updates.length && !(req.decisions?.length) && !req.mergeExact) throw badRequest('decisions veya mergeExact gerekli', undefined, 'NO_SELECTION');
  // a decision changes what the row will do → its review starts again (pending)
  await inChunks(updates, (chunk) => ctx.db.query(
    `UPDATE import_rows r SET dup_decision = x.decision, dup_target = x.target,
            dup_decided_by = CASE WHEN x.decision IS NULL THEN NULL ELSE $2::uuid END, dup_decided_at = CASE WHEN x.decision IS NULL THEN NULL ELSE $3::timestamptz END,
            review = CASE WHEN r.review = 'approved' THEN 'pending' ELSE r.review END
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, decision text, target jsonb)
      WHERE r.id = x.id AND r.committed_at IS NULL`, [JSON.stringify(chunk), ctx.user!.id, ctx.now()]));
  await validateBatch(ctx, batchId);
  return getBatchDetail(ctx, batchId, opts);
}

// ------------------------------------------------------------------ v0.6 error rows download (fix in Excel → upload again)
export async function importErrorRowsFile(ctx: Ctx, batchId: string, format: 'csv' | 'xlsx'): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
  assertImportAdmin(ctx);
  await batchRow(ctx, batchId);
  const rows = (await activeRows(ctx, batchId)).filter((r) => r.status === 'error');
  // jsonb does not keep key order: template column order first, unknown headers after
  const headers: string[] = [];
  for (const r of rows) for (const k of Object.keys(r.raw ?? {})) if (!headers.includes(k)) headers.push(k);
  const pos = (h: string) => {
    for (const e of new Set(rows.map((r) => r.entity as ImportEntity))) {
      const k = headerKey(e, h);
      if (k) return IMPORT_TEMPLATES[e].columns.findIndex((c) => c.key === k);
    }
    return 1000;
  };
  headers.sort((a, b) => pos(a) - pos(b));
  const cols = ['Tür', 'Satır', ...headers, 'Hata açıklaması'];
  const lines = rows.map((r) => [
    IMPORT_TEMPLATES[r.entity as ImportEntity].title, r.row_no, ...headers.map((h) => (r.raw ?? {})[h] ?? ''),
    (r.issues as ImportIssue[]).filter((i) => i.severity === 'error').map((i) => i.message).join(' · '),
  ]);
  const stamp = `hatali-satirlar-${batchId.slice(0, 8)}`;
  if (format === 'csv') {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = '﻿' + [cols, ...lines].map((l) => l.map(esc).join(';')).join('\r\n') + '\r\n';
    return { fileName: `${stamp}.csv`, mimeType: 'text/csv; charset=utf-8', data: Buffer.from(text, 'utf8') };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hatali satirlar');
  ws.addRow(cols).font = { bold: true };
  for (const l of lines) ws.addRow(l);
  ws.columns.forEach((c) => { c.width = 22; });
  return { fileName: `${stamp}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: Buffer.from(await wb.xlsx.writeBuffer()) };
}

// ------------------------------------------------------------------ manual verification
const EDIT_EXTRA_KEYS: Partial<Record<ImportEntity, string[]>> = { suppliers: ['accredit'] };

export async function editImportRow(ctx: Ctx, rowId: string, input: Record<string, unknown>, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  const r = (await ctx.db.query('SELECT * FROM import_rows WHERE id = $1', [rowId])).rows[0];
  if (!r) throw notFound('Aktarım satırı');
  assertOpen(await batchRow(ctx, r.batch_id, true));
  const allowed = new Set([...IMPORT_TEMPLATES[r.entity as ImportEntity].columns.map((c) => c.key), ...(EDIT_EXTRA_KEYS[r.entity as ImportEntity] ?? [])]);
  const next: Record<string, ImportCell> = { ...(r.input ?? {}) };
  for (const [k, v] of Object.entries(input)) {
    if (!allowed.has(k)) throw badRequest(`Bilinmeyen alan: ${k}`, undefined, 'UNKNOWN_FIELD');
    if (v != null && typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') throw badRequest(`Geçersiz değer: ${k}`, undefined, 'INVALID_VALUE');
    next[k] = v == null ? null : typeof v === 'boolean' ? (v ? 'evet' : '') : typeof v === 'string' ? v.slice(0, 2000) : v;
  }
  // any change needs a fresh human approval
  await ctx.db.query(
    `UPDATE import_rows SET input = $2, review = 'pending', edited_by = $3, edited_at = $4 WHERE id = $1`,
    [rowId, JSON.stringify(next), ctx.user!.id, ctx.now()]);
  await validateBatch(ctx, r.batch_id);
  return getBatchDetail(ctx, r.batch_id, opts);
}

const dupPending = (r: Row) => (r.resolved?.duplicate as ImportDuplicateView | undefined)?.pending === true;

export async function reviewImportRows(ctx: Ctx, batchId: string, req: ImportReviewRequest, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  assertOpen(await batchRow(ctx, batchId, true));
  if (!req.rowIds?.length && !req.statuses?.length) throw badRequest('rowIds veya statuses gerekli', undefined, 'NO_SELECTION');
  const target = (await activeRows(ctx, batchId)).filter((r) =>
    (!req.rowIds?.length || req.rowIds.includes(r.id)) && (!req.statuses?.length || req.statuses.includes(r.status)) && (!req.entity || r.entity === req.entity)
    // bulk (by status) only touches undecided rows: an explicit per-row decision is never overridden in bulk
    && (req.rowIds?.length || req.action === 'reset' || r.review === 'pending'));
  if (req.action === 'approve') {
    const bad = target.filter((r) => r.status === 'error');
    if (req.rowIds?.length && bad.length) throw conflict('Hatalı satırlar onaylanamaz; önce düzeltin', 'ROW_HAS_ERRORS', { rowIds: bad.map((r) => r.id) });
    // v0.6: no silent merge — a row with an open duplicate proposal needs "birleştir / ayrı tut" first (bulk skips it)
    const dup = target.filter(dupPending);
    if (req.rowIds?.length && dup.length) throw conflict('Mükerrer önerisine karar verin (Birleştir / Ayrı tut)', 'DUPLICATE_DECISION_NEEDED', { rowIds: dup.map((r) => r.id) });
  }
  const review = req.action === 'approve' ? 'approved' : req.action === 'reject' ? 'rejected' : 'pending';
  const ids = target.filter((r) => !(req.action === 'approve' && (r.status === 'error' || dupPending(r)))).map((r) => r.id);
  if (ids.length) {
    await ctx.db.query(`UPDATE import_rows SET review = $2, reviewed_by = $3, reviewed_at = $4 WHERE id = ANY($1) AND committed_at IS NULL`,
      [ids, review, ctx.user!.id, ctx.now()]);
  }
  await validateBatch(ctx, batchId);
  return getBatchDetail(ctx, batchId, opts);
}

// ------------------------------------------------------------------ commit
/** Distinct projects a supplier worked on: contracts + historical imported service lines (feeds supplierScore). */
export async function supplierProjectCount(ctx: Ctx, supplierId: string): Promise<number> {
  return Number((await ctx.db.query(
    `SELECT count(DISTINCT project_id)::int AS n FROM (
       SELECT project_id FROM contracts WHERE supplier_id = $1
       UNION SELECT si.project_id FROM service_items si JOIN projects p ON p.id = si.project_id
              WHERE p.historical AND si.specs->'historical'->>'supplierId' = $1::text) x`, [supplierId])).rows[0].n);
}

async function refreshSupplierScore(ctx: Ctx, sid: string): Promise<boolean> {
  // only suppliers with a computed basis (signed contracts) are rescored; history adds to the project denominator
  const contracts = Number((await ctx.db.query('SELECT count(*)::int AS n FROM contracts WHERE supplier_id = $1', [sid])).rows[0].n);
  if (!contracts) return false;
  const s = (await ctx.db.query('SELECT avg_response_hours FROM suppliers WHERE id = $1', [sid])).rows[0];
  const n = async (sql: string) => Number((await ctx.db.query(sql, [sid])).rows[0].n);
  const score = supplierScore({
    avgResponseHours: s?.avg_response_hours != null ? Number(s.avg_response_hours) : null,
    contractErrors: await n(`SELECT COALESCE(sum((SELECT count(*) FROM jsonb_array_elements(c.diff) x WHERE x->>'severity' = 'error')), 0)::int AS n FROM contracts c WHERE c.supplier_id = $1`),
    fieldIssues: await n('SELECT count(*)::int AS n FROM field_issues WHERE supplier_id = $1'),
    invoiceMismatches: await n(`SELECT count(*)::int AS n FROM finance_entries WHERE supplier_id = $1 AND kind = 'supplier_invoice' AND (meta->>'mismatch')::boolean`),
    projects: await supplierProjectCount(ctx, sid),
  });
  await ctx.db.query('UPDATE suppliers SET performance_score = $2 WHERE id = $1', [sid, score]);
  return true;
}

const seasonOf = (date: string | null) => {
  if (!date) return null;
  const m = Number(date.slice(5, 7));
  return m >= 4 && m <= 10 ? 'high' : 'low';
};

export async function commitBatch(ctx: Ctx, batchId: string, opts: DetailOptions = {}): Promise<ImportBatchDetail> {
  assertImportAdmin(ctx);
  const user = ctx.user!;
  const b = await batchRow(ctx, batchId, true);
  assertOpen(b);
  await validateBatch(ctx, batchId);
  const rows = await activeRows(ctx, batchId);
  const undecided = rows.filter((r) => r.status !== 'error' && r.review !== 'rejected' && dupPending(r));
  if (undecided.length) throw conflict(`${undecided.length} satırda mükerrer önerisi karar bekliyor (Birleştir / Ayrı tut)`, 'DUPLICATES_UNDECIDED', { count: undecided.length });
  const pending = rows.filter((r) => r.status !== 'error' && r.review === 'pending');
  if (pending.length) throw conflict(`${pending.length} satır henüz doğrulanmadı (onayla / reddet)`, 'ROWS_PENDING', { count: pending.length });
  const approved = rows.filter((r) => r.review === 'approved' && r.status !== 'error');
  if (!approved.length) throw conflict('Onaylanmış satır yok', 'NOTHING_APPROVED');
  const approvedIds = new Set(approved.map((r) => r.id));
  const missingDeps: { rowId: string; entity: string; rowNo: number; dependsOn: string }[] = [];
  for (const r of approved) {
    for (const k of ['supplier', 'customer', 'project', 'mergeInto']) {
      const ref = (r.resolved ?? {})[k] as { stagedRowId?: string } | undefined;
      if (ref?.stagedRowId && !approvedIds.has(ref.stagedRowId)) missingDeps.push({ rowId: r.id, entity: r.entity, rowNo: r.row_no, dependsOn: ref.stagedRowId });
    }
  }
  if (missingDeps.length) throw conflict('Onaylı satırlar onaylanmamış satırlara bağlı (tedarikçi / müşteri / proje)', 'DEPENDENCY_NOT_APPROVED', missingDeps);

  const fx = await currentFx(ctx.db);
  const eur = (amount: number, cur: string) => amount / (fx.rates[cur] ?? NaN);
  const idMap = new Map<string, string>();
  const live = (ref: unknown): string | null => {
    const x = ref as { existingId?: string; stagedRowId?: string } | undefined;
    return x?.existingId ?? (x?.stagedRowId ? idMap.get(x.stagedRowId) ?? null : null);
  };
  const committed: NonNullable<ImportSummary['committed']> = {};
  const touchedSuppliers = new Set<string>();
  const movementProjects = new Set<string>();
  const accredit: { id: string; name: string }[] = [];
  // v0.6: row marks are collected and written 1.000 per statement at the end (same transaction)
  const marks: { id: string; eid: string; action: string }[] = [];
  const mark = async (r: Row, id: string, action: 'created' | 'linked' | 'merged') => {
    idMap.set(r.id, id);
    const c = (committed[r.entity as ImportEntity] ??= { created: 0, linked: 0 });
    if (action === 'merged') c.merged = (c.merged ?? 0) + 1;
    else c[action]++;
    marks.push({ id: r.id, eid: id, action });
  };
  const byEntity = (e: ImportEntity) => approved.filter((r) => r.entity === e);

  // project totals from the approved lines (EUR at the current recorded rate)
  const lineTotals = new Map<string, { cost: number; sale: number }>();
  for (const l of byEntity('service_lines')) {
    const d = l.data;
    const key = (l.resolved.project?.stagedRowId ?? l.resolved.project?.existingId) as string;
    const mult = Number(d.quantity) * Math.max(1, Number(d.nights ?? 0) || 1);
    const t = lineTotals.get(key) ?? { cost: 0, sale: 0 };
    t.cost += eur(Number(d.unitCost ?? 0) * mult, d.currency);
    t.sale += eur(Number(d.unitSale ?? 0) * mult, d.currency);
    lineTotals.set(key, t);
  }

  // ---- v0.6: suppliers / customers / contacts in multi-row statements; "birleştir" = link + fill only EMPTY fields
  const commitParties = async (entity: ImportDedupEntity, list: Row[]) => {
    const inserts: Record<string, unknown>[] = [];
    const fills: { targetId: string; d: Record<string, unknown>; r: Row }[] = [];
    for (const r of list) {
      const d = r.data;
      if (r.resolved.existingId) {
        fills.push({ targetId: r.resolved.existingId, d, r });
        await mark(r, r.resolved.existingId, 'linked');
      } else if (r.resolved.mergeInto?.stagedRowId) {
        const target = idMap.get(r.resolved.mergeInto.stagedRowId);
        if (!target) throw conflict(`Satır ${r.row_no}: birleştirilecek satır aktarılmadı`, 'DEPENDENCY_NOT_APPROVED');
        fills.push({ targetId: target, d, r });
        await mark(r, target, 'merged');
      } else {
        const id = randomUUID();
        if (entity === 'suppliers') {
          inserts.push({ id, name: d.name, kinds: d.kinds ?? [], city: d.city, district: d.district, status: d.status, segment: d.segment, email: d.email,
            phone: d.phone, contact_name: d.contactName, capacity_pax: d.capacityPax, room_count: d.roomCount, payment_terms: d.paymentTerms, tax_number: d.vkn,
            tax_office: d.taxOffice ?? null, invoice_title: d.invoiceTitle ?? null, invoice_address: d.invoiceAddress ?? null, iban: d.iban ?? null,
            contact_phone: d.contactPhone ?? null, contact_email: d.contactEmail ?? null, signatory_name: d.signatoryName ?? null });
          if (d.accredit) accredit.push({ id, name: String(d.name) });
        } else if (entity === 'customers') {
          const contacts = d.contactName || d.contactEmail || d.contactPhone
            ? [{ name: String(d.contactName ?? ''), email: (d.contactEmail as string) ?? null, phone: (d.contactPhone as string) ?? null }] : [];
          // K-1: e-mail / phone / contacts encrypted in the INSERT (pgcrypto), blind index for search + duplicates
          const pii = customerPiiForInsert(ctx, { email: (d.companyEmail as string) ?? null, phone: (d.companyPhone as string) ?? null, contacts });
          inserts.push({ id, name: d.name, short_code: d.shortCode, tax_office: d.taxOffice, tax_number: d.vkn, billing_address: d.billingAddress,
            contacts: pii.contacts, contacts_full: pii.contacts_full, city: d.city ?? null, phone: pii.phone, email: pii.email, website: d.website ?? null, bidx: pii.bidx });
        } else {
          const supplierId = live(r.resolved.supplier);
          inserts.push({ id, full_name: d.fullName, job_title: d.jobTitle, email: d.email, phone: d.phone, mobile: d.mobile,
            supplier_id: supplierId, customer_id: live(r.resolved.customer), organization_name: d.organization, city: d.city,
            notes: d.notes, source: d.source, legal_basis: d.legalBasis ?? 'legitimate_interest',
            bidx: contactBidx(ctx, { email: d.email as string, phone: d.phone as string, mobile: d.mobile as string }) });
        }
        await mark(r, id, 'created');
      }
    }
    const sql = {
      suppliers: `INSERT INTO suppliers (id, tenant_id, name, kinds, city, district, status, segment, email, phone, contact_name, capacity_pax, room_count,
          payment_terms, tax_number, created_by, import_batch_id, tax_office, invoice_title, invoice_address, iban, contact_phone, contact_email, signatory_name)
        SELECT x.id, app_tenant_id(), x.name, ARRAY(SELECT jsonb_array_elements_text(x.kinds)), x.city, x.district, x.status, x.segment, x.email, x.phone,
          x.contact_name, x.capacity_pax, x.room_count, x.payment_terms, x.tax_number, $2, $3, x.tax_office, x.invoice_title, x.invoice_address, x.iban,
          x.contact_phone, x.contact_email, x.signatory_name
        FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, name text, kinds jsonb, city text, district text, status text, segment text, email text, phone text,
          contact_name text, capacity_pax int, room_count int, payment_terms text, tax_number text, tax_office text, invoice_title text, invoice_address text,
          iban text, contact_phone text, contact_email text, signatory_name text)`,
      customers: `INSERT INTO customers (id, tenant_id, name, short_code, tax_office, tax_number, billing_address, contacts, import_batch_id, city, website,
          email_enc, phone_enc, contacts_enc, pii_bidx)
        SELECT x.id, app_tenant_id(), x.name, x.short_code, x.tax_office, x.tax_number, x.billing_address, x.contacts, $3, x.city, x.website,
          ${CUSTOMER_INSERT_ENC('$4').email}, ${CUSTOMER_INSERT_ENC('$4').phone}, ${CUSTOMER_INSERT_ENC('$4').contacts}, ARRAY(SELECT jsonb_array_elements_text(x.bidx))
        FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, name text, short_code text, tax_office text, tax_number text, billing_address text, contacts jsonb,
          contacts_full text, city text, phone text, email text, website text, bidx jsonb) WHERE $2::uuid IS NOT NULL`,
      // K-1: supplier contact → plain columns; customer / unlinked contact → encrypted columns
      contacts: `INSERT INTO contacts (id, tenant_id, full_name, job_title, email, phone, mobile, supplier_id, customer_id, organization_name, city, notes, source,
          legal_basis, import_batch_id, created_by, email_enc, phone_enc, mobile_enc, notes_enc, pii_bidx)
        SELECT x.id, app_tenant_id(), x.full_name, x.job_title, ${CONTACT_INSERT_COLS('$4').email}, ${CONTACT_INSERT_COLS('$4').phone}, ${CONTACT_INSERT_COLS('$4').mobile},
          x.supplier_id, x.customer_id, x.organization_name, x.city, ${CONTACT_INSERT_COLS('$4').notes}, x.source, x.legal_basis, $3, $2,
          ${CONTACT_INSERT_COLS('$4').email_enc}, ${CONTACT_INSERT_COLS('$4').phone_enc}, ${CONTACT_INSERT_COLS('$4').mobile_enc}, ${CONTACT_INSERT_COLS('$4').notes_enc},
          ARRAY(SELECT jsonb_array_elements_text(x.bidx))
        FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, full_name text, job_title text, email text, phone text, mobile text, supplier_id uuid, customer_id uuid,
          organization_name text, city text, notes text, source text, legal_basis text, bidx jsonb)`,
    }[entity];
    const encKey = contactKeys(ctx).enc;
    await inChunks(inserts, (chunk) => ctx.db.query(sql, entity === 'suppliers' ? [JSON.stringify(chunk), user.id, batchId] : [JSON.stringify(chunk), user.id, batchId, encKey]));
    // fill only empty fields of the surviving record (never overwrite; invoice / IBAN / tax data stay with accreditation)
    for (const { targetId, d, r } of fills) {
      if (entity === 'suppliers') {
        await ctx.db.query(
          `UPDATE suppliers SET email = COALESCE(email, $2), phone = COALESCE(phone, $3), contact_name = COALESCE(contact_name, $4), district = COALESCE(district, $5),
             segment = COALESCE(segment, $6), capacity_pax = COALESCE(capacity_pax, $7), room_count = COALESCE(room_count, $8),
             payment_terms = COALESCE(payment_terms, $9), contact_phone = COALESCE(contact_phone, $10), contact_email = COALESCE(contact_email, $11) WHERE id = $1`,
          [targetId, d.email ?? null, d.phone ?? null, d.contactName ?? null, d.district ?? null, d.segment ?? null, d.capacityPax ?? null, d.roomCount ?? null,
            d.paymentTerms ?? null, d.contactPhone ?? null, d.contactEmail ?? null]);
      } else if (entity === 'customers') {
        await ctx.db.query(`UPDATE customers SET city = COALESCE(city, $2), website = COALESCE(website, $3) WHERE id = $1`, [targetId, d.city ?? null, d.website ?? null]);
        // K-1: e-mail / phone filled only when empty, stored encrypted (+ blind index)
        await writeCustomerPii(ctx, targetId, { email: (d.companyEmail as string) ?? null, phone: (d.companyPhone as string) ?? null }, { fillOnly: true });
      } else {
        await mergeIntoContact(ctx, targetId, {
          jobTitle: d.jobTitle as string, email: d.email as string, phone: d.phone as string, mobile: d.mobile as string, city: d.city as string,
          notes: d.notes as string, organization: d.organization as string, supplierId: live(r.resolved.supplier), customerId: live(r.resolved.customer),
        });
      }
    }
  };

  for (const entity of IMPORT_COMMIT_ORDER) {
    if (isDedupEntity(entity)) { await commitParties(entity, byEntity(entity)); continue; }
    for (const r of byEntity(entity)) {
      const d = r.data;
      switch (entity) {
        case 'projects': {
          const customerId = live(r.resolved.customer);
          const cust = customerId ? (await ctx.db.query('SELECT name FROM customers WHERE id = $1', [customerId])).rows[0] : null;
          const totals = lineTotals.get(r.id);
          const closed = (d.closedDate ?? d.endDate ?? d.startDate) as string;
          const seq = -(await nextSeq(ctx, 'historical_project'));
          const p = (await ctx.db.query(
            `INSERT INTO projects (tenant_id, seq, code, customer_id, customer_name, title, event_type, start_date, end_date, pax, city, district,
               venue_name, step, outcome, lost_reason, received_at, event_ended_at, closed_at, lessons_learned, created_by,
               historical, import_batch_id, source_ref, historical_cost_eur, historical_sale_eur)
             VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, 8, $13,$14, $15::date, $16::date + 1, ($17::date + time '18:00') AT TIME ZONE 'Europe/Istanbul',
               $18, $19, true, $20, $21, $22, $23) RETURNING id`,
            [seq, historicalProjectCode(String(d.code)), customerId, cust?.name ?? d.customer,
              d.title ?? `${d.eventType ?? 'Proje'} — ${cust?.name ?? d.customer}`, d.eventType, d.startDate, d.endDate, d.pax, d.city, d.district, d.venue,
              d.outcome === 'won' ? 'closed' : 'lost', d.outcome === 'lost' ? d.lostReason : null, d.startDate, d.endDate ?? d.startDate, closed,
              d.notes, user.id, batchId, slugTr(String(d.code)), totals ? r2(totals.cost) : null, totals ? r2(totals.sale) : null])).rows[0];
          if (typeof r.resolved.ownerId === 'string') await ctx.db.query('UPDATE projects SET owner_id = $2 WHERE id = $1', [p.id, r.resolved.ownerId]);
          await mark(r, p.id, 'created');
          break;
        }
        case 'service_lines': {
          const projectId = live(r.resolved.project)!;
          const p = (await ctx.db.query('SELECT id, outcome, start_date, city, district, pax FROM projects WHERE id = $1', [projectId])).rows[0];
          const supplierId = live(r.resolved.supplier);
          const unitCostEur = eur(Number(d.unitCost ?? 0), d.currency);
          const unitSaleEur = eur(Number(d.unitSale ?? 0), d.currency);
          const won = p.outcome === 'closed';
          const dateFrom = (d.dateFrom ?? p.start_date) as string | null;
          const si = (await ctx.db.query(
            `INSERT INTO service_items (tenant_id, project_id, kind, description, date_from, date_to, quantity, unit, nights, specs, value_add, status, sort, import_batch_id)
             VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
            [projectId, d.kind, d.description, dateFrom, d.dateTo, d.quantity, d.unit, d.nights,
              JSON.stringify({ historical: { supplierId, currency: d.currency, unitCost: d.unitCost, unitSale: d.unitSale, unitCostEur: r2(unitCostEur), unitSaleEur: r2(unitSaleEur), roomType: d.roomType, board: d.board } }),
              d.valueAdd === true, won ? 'confirmed' : 'offered', r.row_no, batchId])).rows[0];
          if (r.resolved.project?.existingId) {
            const mult = Number(d.quantity) * Math.max(1, Number(d.nights ?? 0) || 1);
            await ctx.db.query(
              `UPDATE projects SET historical_cost_eur = COALESCE(historical_cost_eur, 0) + $2, historical_sale_eur = COALESCE(historical_sale_eur, 0) + $3 WHERE id = $1`,
              [projectId, r2(unitCostEur * mult), r2(unitSaleEur * mult)]);
          }
          if (supplierId && Number(d.unitCost) > 0) {
            const s = (await ctx.db.query('SELECT city, district, segment FROM suppliers WHERE id = $1', [supplierId])).rows[0];
            // won → realized cost; lost → the negotiated price that was offered (not realized)
            await ctx.db.query(
              `INSERT INTO price_history (tenant_id, supplier_id, project_id, service_item_id, kind, description, city, district, segment, season, service_date, pax,
                 room_type, board, unit, price_type, unit_price, currency, unit_price_eur, verified, import_batch_id, created_at)
               VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, true, $19, COALESCE($10::date::timestamptz, now()))`,
              [supplierId, projectId, si.id, d.kind, d.description, p.city ?? s?.city, p.district ?? s?.district, s?.segment ?? null, seasonOf(dateFrom), dateFrom, p.pax,
                d.roomType, d.board, d.unit, won ? 'realized' : 'negotiated', d.unitCost, d.currency, r2(unitCostEur), batchId]);
            touchedSuppliers.add(supplierId);
          }
          await mark(r, si.id, 'created');
          break;
        }
        case 'price_points': {
          const supplierId = live(r.resolved.supplier)!;
          const s = (await ctx.db.query('SELECT city, district, segment FROM suppliers WHERE id = $1', [supplierId])).rows[0];
          const ph = (await ctx.db.query(
            `INSERT INTO price_history (tenant_id, supplier_id, kind, description, city, district, segment, season, service_date, pax, room_type, board, cancellation,
               unit, price_type, unit_price, currency, unit_price_eur, verified, import_batch_id, created_at)
             VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'realized',$14,$15,$16, true, $17, $8::date::timestamptz) RETURNING id`,
            [supplierId, d.kind, d.description ?? `${d.kind} (geçmiş aktarım)`, s?.city, s?.district, s?.segment ?? null, seasonOf(d.date), d.date, d.pax,
              d.roomType, d.board, d.cancellation, d.unit, d.price, d.currency, r2(eur(Number(d.price), d.currency)), batchId])).rows[0];
          await mark(r, ph.id, 'created');
          break;
        }
        case 'finance_movements': {
          // Q5: historical money movement with its actual rate; closed bookkeeping (status matched → never a bank-match candidate,
          // invoice no kept in meta → never re-exported to Mikro)
          const projectId = live(r.resolved.project)!;
          const kind = { customer_invoice: 'customer_invoice', supplier_invoice: 'supplier_invoice', collection: 'payment_in', payment: 'payment_out' }[d.type as string]!;
          const proven = d.currency === 'EUR' ? d.eurTryRate != null : d.eurRate != null || d.eurTryRate != null;
          const sysRate = Number(d.eurRate ?? fx.rates[d.currency] ?? NaN);
          const fe = (await ctx.db.query(
            `INSERT INTO finance_entries (tenant_id, project_id, supplier_id, kind, amount, currency, fx_rate, amount_eur, status, reference, meta, created_by,
               actual_fx_rate, eur_try_rate, rate_source, value_date)
             VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,'matched',$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
            [projectId, live(r.resolved.supplier), kind, d.amount, d.currency, sysRate, r2(Number(d.amount) / sysRate), `H-import`,
              JSON.stringify({ invoiceNo: d.docNo ?? null, settlesDocNo: d.settlesDocNo ?? null, importBatchId: batchId, historical: true, issueDate: d.date }),
              user.id, d.currency === 'EUR' ? 1 : d.eurRate ?? null, d.eurTryRate ?? null, proven ? 'import' : null, d.date])).rows[0];
          movementProjects.add(projectId);
          await mark(r, fe.id, 'created');
          break;
        }
        case 'channel_prices': {
          const supplierId = live(r.resolved.supplier)!;
          const cp = (await ctx.db.query(
            `INSERT INTO channel_prices (tenant_id, supplier_id, stay_date, room_type, board, cancellation, price, currency, price_eur, source, captured_by, captured_at, import_batch_id)
             VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10, COALESCE($11::date::timestamptz, now()), $12) RETURNING id`,
            [supplierId, d.stayDate, d.roomType, d.board, d.cancellation, d.price, d.currency, r2(eur(Number(d.price), d.currency)), d.source, user.id, d.capturedAt, batchId])).rows[0];
          await mark(r, cp.id, 'created');
          break;
        }
      }
    }
  }

  // Q5: cash ↔ invoice links by document no, then the historical totals from the evidence (instead of today's FX)
  for (const projectId of movementProjects) {
    const ents = (await ctx.db.query(`SELECT id, kind, meta FROM finance_entries WHERE project_id = $1 AND meta->>'importBatchId' = $2`, [projectId, batchId])).rows;
    for (const c of ents.filter((e) => ['payment_in', 'payment_out'].includes(e.kind) && e.meta?.settlesDocNo)) {
      const invKind = c.kind === 'payment_in' ? 'customer_invoice' : 'supplier_invoice';
      const inv = ents.find((e) => e.kind === invKind && String(e.meta?.invoiceNo ?? '').toUpperCase() === String(c.meta.settlesDocNo).toUpperCase());
      if (inv) await ctx.db.query(`UPDATE finance_entries SET meta = meta || $2 WHERE id = $1`, [c.id, JSON.stringify({ settlesEntryId: inv.id })]);
    }
    const rf = await projectRealizedFx(ctx, projectId);
    const eurGap = (side: 'revenue' | 'cost') => rf.missingRates.some((m) => m.need.includes('EUR') && ((side === 'revenue') === ['customer_invoice', 'collection'].includes(m.type)));
    await ctx.db.query(
      `UPDATE projects SET historical_sale_eur = COALESCE($2, historical_sale_eur), historical_cost_eur = COALESCE($3, historical_cost_eur) WHERE id = $1`,
      [projectId, rf.revenue.eur != null && !eurGap('revenue') ? rf.revenue.eur : null, rf.cost.eur != null && !eurGap('cost') ? rf.cost.eur : null]);
  }

  // §6 / invariant 5: accreditation still goes through the decision box — an admin-only card decided by this admin
  const effects: string[] = [];
  for (const s of accredit) {
    const dec = await createDecision(ctx, {
      kind: 'supplier_accreditation', badge: 'suggestion', summary: `${s.name} akredite edilsin mi? (ilk veri yükü)`, titleKey: 'import.accredit', titleParams: { name: s.name },
      detail: { supplierId: s.id, name: s.name, importBatchId: batchId }, requiredRole: 'admin', entityType: 'supplier', entityId: s.id,
    });
    const res = await decide(ctx, dec.id, { action: 'approve', reason: 'İlk veri yükü doğrulama ekranında yönetici akredite etti' });
    effects.push(...res.effects);
  }
  let rescored = 0;
  for (const sid of touchedSuppliers) if (await refreshSupplierScore(ctx, sid)) rescored++;
  await inChunks(marks, (chunk) => ctx.db.query(
    `UPDATE import_rows r SET committed_entity_id = x.eid, committed_action = x.action, committed_at = $2
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, eid uuid, action text) WHERE r.id = x.id`, [JSON.stringify(chunk), ctx.now()]));

  const summary = { ...(b.summary ?? {}), committed, effects, rescoredSuppliers: rescored };
  await ctx.db.query(
    `UPDATE import_batches SET status = 'committed', committed_by = $2, committed_at = $3, summary = $4 WHERE id = $1`,
    [batchId, user.id, ctx.now(), JSON.stringify(summary)]);
  return getBatchDetail(ctx, batchId, opts);
}

export type { ImportIssue };
