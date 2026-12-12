// v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı] "Mevcut kayıtları birleştirme").
//
// Merges two records of the same kind that are BOTH already in the database (contact / customer / supplier). Admin only, human
// only (ai-authority `record_merge` = forbidden; DB guards in migration 033). Rules:
//   * "Olası mükerrerler": the import duplicate logic over live records; customers / contacts take part only through their blind
//     index (pii_bidx) — never decrypted in bulk;
//   * compare sheet: the two records in clear (admin; each view is written to contact_access_log like a "Göster");
//   * planMerge (domain): survivor values by default, empty survivor fields filled; sensitive fields need an explicit choice;
//   * the merged record is marked (never deleted); record_merges keeps the merge (+ audit_log via triggers);
//   * history untouched: closed / historical projects, documents, offers, contracts, payments keep the merged record. Open projects
//     move only with "açık projeleri de taşı" (customer: the project's customer link → its documents become stale through the
//     projects staleness trigger; supplier: RFQs not sent yet). Business contacts of the merged company move by default;
//   * undo only when nothing was repointed.
import {
  MERGE_FIELDS, type DuplicateSuggestion, type MergeComparison, type MergeFieldView, type MergeHistoryEntry, type MergeKind, type MergeRequest,
  type MergeResult, type MergeSideInfo,
} from '@mice/shared';
import {
  existingDuplicatePairs, mergeUndoAvailable, normalizePhone, pairKey, planMerge, repointedTotal, sameValue, type DedupRecord,
} from '@mice/domain';
import type { Ctx } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { iso } from '../lib/dates.js';
import type { Row } from '../lib/mappers.js';
import { contactRowDecrypted, readCustomerPii, writeContactPii, writeCustomerPii, type CustomerContactIn } from './contact-privacy.js';

const TABLE: Record<MergeKind, string> = { contact: 'contacts', customer: 'customers', supplier: 'suppliers' };
const LABEL: Record<MergeKind, string> = { contact: 'Kişi', customer: 'Müşteri', supplier: 'Tedarikçi' };

/** "open" = the project is still being worked on (same definition as the K-1 own-project scope). */
const OPEN_PROJECT = `NOT p.historical AND p.outcome IN ('open', 'won') AND p.closed_at IS NULL`;

function assertAdmin(ctx: Ctx): void {
  if (ctx.actor.type !== 'user' || !ctx.user || ctx.user.role !== 'admin') {
    throw forbidden('Kayıt birleştirme yalnız yöneticinin işidir', 'ADMIN_ONLY');
  }
}

const digits = (v: unknown) => (v == null ? '' : String(v).replace(/\D/g, ''));
const nz = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());

// ------------------------------------------------------------------ suggestions
export async function duplicateSuggestions(ctx: Ctx, kind: MergeKind): Promise<DuplicateSuggestion[]> {
  assertAdmin(ctx);
  const dismissed = new Set((await ctx.db.query('SELECT a_id, b_id FROM duplicate_dismissals WHERE kind = $1', [kind])).rows.map((r) => pairKey(r.a_id, r.b_id)));
  let rows: Row[];
  let rec: (r: Row) => DedupRecord;
  let detail: (r: Row) => string | null;
  let name: (r: Row) => string;
  if (kind === 'supplier') {
    rows = (await ctx.db.query(
      `SELECT id, name, tax_number, city, district, email, phone, contact_email, contact_phone, created_at FROM suppliers
        WHERE merged_into IS NULL ORDER BY created_at, id`)).rows;
    rec = (e) => ({ id: e.id, name: e.name, taxNo: digits(e.tax_number) || null, city: e.city, emails: [e.email, e.contact_email],
      phones: [e.phone, e.contact_phone].map((p) => normalizePhone(p).value) });
    detail = (e) => [e.city, e.district].filter(Boolean).join(' / ') || null;
    name = (e) => e.name;
  } else if (kind === 'customer') {
    // K-1: customer e-mail / phone are encrypted — only the blind-index tokens take part (no decryption)
    rows = (await ctx.db.query(`SELECT id, name, short_code, tax_number, city, pii_bidx, created_at FROM customers WHERE merged_into IS NULL ORDER BY created_at, id`)).rows;
    rec = (e) => ({ id: e.id, name: e.name, taxNo: digits(e.tax_number) || null, city: e.city, blindKeys: e.pii_bidx ?? [] });
    detail = (e) => [e.city, e.short_code].filter(Boolean).join(' · ') || null;
    name = (e) => e.name;
  } else {
    rows = (await ctx.db.query(
      `SELECT c.id, c.full_name, c.pii_bidx, c.supplier_id, c.customer_id, c.organization_name, c.city, c.created_at, s.name AS supplier_name, cu.name AS customer_name
         FROM contacts c LEFT JOIN suppliers s ON s.id = c.supplier_id LEFT JOIN customers cu ON cu.id = c.customer_id
        WHERE c.status <> 'merged' ORDER BY c.created_at, c.id`)).rows;
    rec = (e) => ({ id: e.id, name: e.full_name, blindKeys: e.pii_bidx ?? [], city: e.city, org: e.supplier_id ?? e.customer_id ?? null });
    detail = (e) => [e.supplier_name ?? e.customer_name ?? e.organization_name, e.city].filter(Boolean).join(' · ') || null;
    name = (e) => e.full_name;
  }
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const pairs = existingDuplicatePairs(kind === 'contact' ? 'person' : 'company', rows.map(rec), { dismissed, limit: 200 });
  const label = (id: string) => {
    const r = byId.get(id)!;
    return { id, name: name(r), detail: detail(r), createdAt: iso(r.created_at) };
  };
  return pairs.map((p) => ({ kind, a: label(p.aId), b: label(p.bId), confidence: p.confidence, score: p.score, reasons: p.reasons }));
}

export async function dismissPair(ctx: Ctx, kind: MergeKind, aId: string, bId: string): Promise<{ ok: true }> {
  assertAdmin(ctx);
  if (aId === bId) throw badRequest('Aynı kayıt', undefined, 'MERGE_SAME_RECORD');
  const [a, b] = aId < bId ? [aId, bId] : [bId, aId];
  await ctx.db.query(
    `INSERT INTO duplicate_dismissals (tenant_id, kind, a_id, b_id, dismissed_by, dismissed_at) VALUES (app_tenant_id(), $1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, kind, a_id, b_id) DO NOTHING`, [kind, a, b, ctx.user!.id, ctx.now()]);
  return { ok: true };
}

// ------------------------------------------------------------------ loading a record as mergeable field values
interface Mergeable {
  id: string;
  name: string;
  createdAt: string | null;
  mergedInto: string | null;
  status: string | null;
  values: Record<string, unknown>;
  /** display text for values that are ids (contact organisation link) */
  labels: Record<string, string>;
}

async function loadMergeable(ctx: Ctx, kind: MergeKind, id: string, lock = false): Promise<Mergeable> {
  if (lock) await ctx.db.query(`SELECT id FROM ${TABLE[kind]} WHERE id = $1 FOR UPDATE`, [id]);
  if (kind === 'supplier') {
    const r = (await ctx.db.query('SELECT * FROM suppliers WHERE id = $1', [id])).rows[0];
    if (!r) throw notFound(LABEL[kind]);
    return {
      id, name: r.name, createdAt: iso(r.created_at), mergedInto: r.merged_into ?? null, status: r.status, labels: {},
      values: {
        name: r.name, city: r.city, district: r.district, segment: r.segment, kinds: r.kinds ?? [], capacityPax: r.capacity_pax, roomCount: r.room_count,
        email: r.email, phone: r.phone, contactName: r.contact_name, contactEmail: r.contact_email, contactPhone: r.contact_phone,
        signatoryName: r.signatory_name, signatoryTitle: r.signatory_title, paymentTerms: r.payment_terms,
        taxNumber: r.tax_number, taxOffice: r.tax_office, foreignTaxId: r.foreign_tax_id, invoiceTitle: r.invoice_title, invoiceAddress: r.invoice_address,
        iban: r.iban, swiftBic: r.swift_bic, bankAccountNumber: r.bank_account_no, bankName: r.bank_name, bankAddress: r.bank_address, beneficiaryName: r.beneficiary_name,
      },
    };
  }
  if (kind === 'customer') {
    const r = (await ctx.db.query('SELECT * FROM customers WHERE id = $1', [id])).rows[0];
    if (!r) throw notFound(LABEL[kind]);
    const pii = (await readCustomerPii(ctx, id))!;
    return {
      id, name: r.name, createdAt: iso(r.created_at), mergedInto: r.merged_into ?? null, status: null, labels: {},
      values: {
        name: r.name, city: r.city, website: r.website, email: pii.email, phone: pii.phone, contacts: pii.contacts,
        taxOffice: r.tax_office, taxNumber: r.tax_number, billingAddress: r.billing_address,
      },
    };
  }
  const r = await contactRowDecrypted(ctx, id);
  if (!r) throw notFound(LABEL[kind]);
  const org = r.supplier_id ? `supplier:${r.supplier_id}` : r.customer_id ? `customer:${r.customer_id}` : null;
  const labels: Record<string, string> = {};
  if (org) {
    const o = (await ctx.db.query(r.supplier_id ? 'SELECT name FROM suppliers WHERE id = $1' : 'SELECT name FROM customers WHERE id = $1', [r.supplier_id ?? r.customer_id])).rows[0];
    if (o) labels.organization = o.name;
  }
  return {
    id, name: r.full_name, createdAt: iso(r.created_at), mergedInto: r.merged_into ?? null, status: r.status, labels,
    values: {
      fullName: r.full_name, jobTitle: r.job_title, organizationName: r.organization_name, city: r.city,
      email: r.email_dec ?? null, phone: r.phone_dec ?? null, mobile: r.mobile_dec ?? null, notes: r.notes_dec ?? null, organization: org,
    },
  };
}

async function sideInfo(ctx: Ctx, kind: MergeKind, m: Mergeable): Promise<MergeSideInfo> {
  let open = 0;
  let closed = 0;
  let linked = 0;
  if (kind === 'customer') {
    const r = (await ctx.db.query(
      `SELECT count(*) FILTER (WHERE ${OPEN_PROJECT})::int AS open, count(*) FILTER (WHERE NOT (${OPEN_PROJECT}))::int AS closed FROM projects p WHERE p.customer_id = $1`, [m.id])).rows[0];
    open = r.open;
    closed = r.closed;
    linked = (await ctx.db.query(`SELECT count(*)::int AS n FROM contacts WHERE customer_id = $1 AND status <> 'merged'`, [m.id])).rows[0].n;
  } else if (kind === 'supplier') {
    const r = (await ctx.db.query(
      `WITH ids AS (SELECT project_id FROM rfqs WHERE supplier_id = $1 UNION SELECT project_id FROM supplier_offers WHERE supplier_id = $1
                    UNION SELECT project_id FROM contracts WHERE supplier_id = $1)
       SELECT count(*) FILTER (WHERE ${OPEN_PROJECT})::int AS open, count(*) FILTER (WHERE NOT (${OPEN_PROJECT}))::int AS closed
         FROM projects p WHERE p.id IN (SELECT project_id FROM ids)`, [m.id])).rows[0];
    open = r.open;
    closed = r.closed;
    linked = (await ctx.db.query(`SELECT count(*)::int AS n FROM contacts WHERE supplier_id = $1 AND status <> 'merged'`, [m.id])).rows[0].n;
  } else {
    linked = (await ctx.db.query(`SELECT count(*)::int AS n FROM contacts WHERE merged_into = $1`, [m.id])).rows[0].n;
  }
  return { id: m.id, name: m.name, createdAt: m.createdAt, openProjects: open, closedProjects: closed, linkedContacts: linked, mergedInto: m.mergedInto };
}

/** K-1: viewing encrypted customer / contact data in clear is logged like a "Göster" (admin: not counted toward a limit). */
async function logView(ctx: Ctx, kind: MergeKind, ids: string[]): Promise<void> {
  if (kind === 'supplier') return;
  for (const id of ids) {
    await ctx.db.query(
      `INSERT INTO contact_access_log (tenant_id, user_id, action, record_kind, record_id, detail, counted, at) VALUES (app_tenant_id(), $1, 'reveal', $2, $3, $4, false, $5)`,
      [ctx.user!.id, kind, id, JSON.stringify({ purpose: 'merge_compare' }), ctx.now()]);
  }
}

export async function compareRecords(ctx: Ctx, kind: MergeKind, aId: string, bId: string): Promise<MergeComparison> {
  assertAdmin(ctx);
  if (aId === bId) throw badRequest('Bir kayıt kendisiyle birleştirilemez', undefined, 'MERGE_SAME_RECORD');
  const a = await loadMergeable(ctx, kind, aId);
  const b = await loadMergeable(ctx, kind, bId);
  await logView(ctx, kind, [aId, bId]);
  const fields: MergeFieldView[] = MERGE_FIELDS[kind].map((f) => ({
    key: f.key, sensitive: f.sensitive, list: f.list, a: a.values[f.key] ?? null, b: b.values[f.key] ?? null, same: sameValue(a.values[f.key], b.values[f.key]),
    ...(a.labels[f.key] ? { aLabel: a.labels[f.key] } : {}), ...(b.labels[f.key] ? { bLabel: b.labels[f.key] } : {}),
  }));
  return { kind, a: await sideInfo(ctx, kind, a), b: await sideInfo(ctx, kind, b), fields };
}

// ------------------------------------------------------------------ merge
async function applySurvivor(ctx: Ctx, kind: MergeKind, id: string, v: Record<string, unknown>, changed: string[]): Promise<void> {
  if (!changed.length) return;
  if (kind === 'supplier') {
    const COL: Record<string, string> = {
      name: 'name', city: 'city', district: 'district', segment: 'segment', kinds: 'kinds', capacityPax: 'capacity_pax', roomCount: 'room_count',
      email: 'email', phone: 'phone', contactName: 'contact_name', contactEmail: 'contact_email', contactPhone: 'contact_phone',
      signatoryName: 'signatory_name', signatoryTitle: 'signatory_title', paymentTerms: 'payment_terms', taxNumber: 'tax_number', taxOffice: 'tax_office',
      foreignTaxId: 'foreign_tax_id', invoiceTitle: 'invoice_title', invoiceAddress: 'invoice_address', iban: 'iban', swiftBic: 'swift_bic',
      bankAccountNumber: 'bank_account_no', bankName: 'bank_name', bankAddress: 'bank_address', beneficiaryName: 'beneficiary_name',
    };
    const params: unknown[] = [id];
    const sets = changed.map((k) => {
      params.push(k === 'kinds' ? (v[k] ?? []) : k === 'name' || k === 'city' ? v[k] : (v[k] ?? null));
      return `${COL[k]} = $${params.length}`;
    });
    if (v.name == null || v.city == null) throw badRequest('Ad ve şehir boş bırakılamaz', undefined, 'MERGE_REQUIRED_FIELD');
    await ctx.db.query(`UPDATE suppliers SET ${sets.join(', ')} WHERE id = $1`, params);
    return;
  }
  if (kind === 'customer') {
    const COL: Record<string, string> = { name: 'name', city: 'city', website: 'website', taxOffice: 'tax_office', taxNumber: 'tax_number', billingAddress: 'billing_address' };
    const plainKeys = changed.filter((k) => COL[k]);
    if (plainKeys.length) {
      if (!nz(v.name)) throw badRequest('Ad boş bırakılamaz', undefined, 'MERGE_REQUIRED_FIELD');
      const params: unknown[] = [id];
      const sets = plainKeys.map((k) => { params.push(v[k] ?? null); return `${COL[k]} = $${params.length}`; });
      await ctx.db.query(`UPDATE customers SET ${sets.join(', ')} WHERE id = $1`, params);
    }
    if (changed.some((k) => k === 'email' || k === 'phone' || k === 'contacts')) {
      // K-1: written encrypted (+ blind index) — never stored in plain text
      await writeCustomerPii(ctx, id, { email: nz(v.email), phone: nz(v.phone), contacts: (v.contacts as CustomerContactIn[] | null) ?? [] });
    }
    return;
  }
  const plain = ['fullName', 'jobTitle', 'organizationName', 'city'].filter((k) => changed.includes(k));
  if (plain.length) {
    if (!nz(v.fullName)) throw badRequest('Ad soyad boş bırakılamaz', undefined, 'MERGE_REQUIRED_FIELD');
    const COL: Record<string, string> = { fullName: 'full_name', jobTitle: 'job_title', organizationName: 'organization_name', city: 'city' };
    const params: unknown[] = [id];
    const sets = plain.map((k) => { params.push(v[k] ?? null); return `${COL[k]} = $${params.length}`; });
    await ctx.db.query(`UPDATE contacts SET ${sets.join(', ')} WHERE id = $1`, params);
  }
  if (changed.some((k) => ['email', 'phone', 'mobile', 'notes', 'organization'].includes(k))) {
    const org = typeof v.organization === 'string' ? v.organization : null;
    await writeContactPii(ctx, id, {
      email: nz(v.email), phone: nz(v.phone), mobile: nz(v.mobile), notes: nz(v.notes),
      supplierId: org?.startsWith('supplier:') ? org.slice(9) : null, customerId: org?.startsWith('customer:') ? org.slice(9) : null,
    });
  }
}

export async function mergeRecords(ctx: Ctx, req: MergeRequest): Promise<MergeResult> {
  assertAdmin(ctx);
  const { kind, survivorId, mergedId } = req;
  if (survivorId === mergedId) throw badRequest('Bir kayıt kendisiyle birleştirilemez', undefined, 'MERGE_SAME_RECORD');
  // lock both rows in a fixed order (no deadlock between two admins merging the same pair the other way round)
  for (const id of [survivorId, mergedId].sort()) await ctx.db.query(`SELECT id FROM ${TABLE[kind]} WHERE id = $1 FOR UPDATE`, [id]);
  const s = await loadMergeable(ctx, kind, survivorId);
  const m = await loadMergeable(ctx, kind, mergedId);
  if (s.mergedInto || m.mergedInto) throw conflict('Kayıtlardan biri zaten başka bir kayda birleştirilmiş', 'ALREADY_MERGED');
  const plan = planMerge(MERGE_FIELDS[kind], s.values, m.values, req.choices ?? {});
  if (plan.invalidChoices.length) throw badRequest('Geçersiz alan seçimi', { fields: plan.invalidChoices }, 'INVALID_MERGE_CHOICE');
  if (plan.missingSensitive.length) {
    throw badRequest('Hassas alanlar (banka / vergi / fatura) kendiliğinden doldurulmaz; her biri için hangi değerin kalacağını seçin',
      { fields: plan.missingSensitive }, 'SENSITIVE_CHOICE_REQUIRED');
  }
  await applySurvivor(ctx, kind, survivorId, plan.values, plan.changed);

  const repointed: Record<string, number> = {};
  let staleDocuments = 0;
  const moveContacts = req.moveContacts !== false && kind !== 'contact';
  const moveOpen = !!req.moveOpenProjects && kind !== 'contact';
  const count = (k: string, n: number) => { if (n > 0) repointed[k] = n; };
  // contacts previously merged into the merged record follow it (one-step lookups, no chains)
  count('mergedContacts', kind === 'contact'
    ? (await ctx.db.query('UPDATE contacts SET merged_into = $1 WHERE merged_into = $2', [survivorId, mergedId])).rowCount ?? 0 : 0);
  if (kind !== 'contact') {
    count('mergedRecords', (await ctx.db.query(`UPDATE ${TABLE[kind]} SET merged_into = $1 WHERE merged_into = $2`, [survivorId, mergedId])).rowCount ?? 0);
  }
  if (moveContacts) {
    const col = kind === 'customer' ? 'customer_id' : 'supplier_id';
    count('contacts', (await ctx.db.query(`UPDATE contacts SET ${col} = $1 WHERE ${col} = $2 AND status <> 'merged'`, [survivorId, mergedId])).rowCount ?? 0);
  }
  if (moveOpen && kind === 'customer') {
    const ids = (await ctx.db.query(`SELECT p.id FROM projects p WHERE p.customer_id = $1 AND ${OPEN_PROJECT} FOR UPDATE`, [mergedId])).rows.map((r) => r.id as string);
    if (ids.length) {
      const staleBefore = (await ctx.db.query(`SELECT count(*)::int AS n FROM documents WHERE project_id = ANY($1::uuid[]) AND status = 'stale'`, [ids])).rows[0].n;
      // the projects staleness trigger (customer_id / customer_name watched) marks their customer-facing documents stale
      await ctx.db.query(
        `UPDATE projects SET customer_id = $1, customer_name = CASE WHEN customer_name IS NULL OR customer_name = $3 THEN $4 ELSE customer_name END
          WHERE id = ANY($2::uuid[])`, [survivorId, ids, m.name, String(plan.values.name ?? s.name)]);
      staleDocuments = (await ctx.db.query(`SELECT count(*)::int AS n FROM documents WHERE project_id = ANY($1::uuid[]) AND status = 'stale'`, [ids])).rows[0].n - staleBefore;
      count('projects', ids.length);
    }
  }
  if (moveOpen && kind === 'supplier') {
    // only RFQs not sent yet: what was sent / answered, offers, contracts, reservations and payments stay with the merged record
    count('rfqs', (await ctx.db.query(
      `UPDATE rfqs r SET supplier_id = $1 FROM projects p WHERE p.id = r.project_id AND r.supplier_id = $2 AND r.status IN ('draft', 'pending_approval') AND ${OPEN_PROJECT}`,
      [survivorId, mergedId])).rowCount ?? 0);
  }

  const now = ctx.now();
  if (kind === 'contact') {
    await ctx.db.query(`UPDATE contacts SET status = 'merged', merged_into = $2, merged_at = $3, merged_by = $4 WHERE id = $1`, [mergedId, survivorId, now, ctx.user!.id]);
  } else {
    await ctx.db.query(`UPDATE ${TABLE[kind]} SET merged_into = $2, merged_at = $3, merged_by = $4 WHERE id = $1`, [mergedId, survivorId, now, ctx.user!.id]);
  }
  const total = repointedTotal(repointed);
  const row = (await ctx.db.query(
    `INSERT INTO record_merges (tenant_id, kind, survivor_id, merged_id, changed_fields, choices, move_open_projects, move_contacts, repointed, repointed_total,
       stale_documents, previous_status, merged_by, merged_at)
     VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [kind, survivorId, mergedId, plan.changed, JSON.stringify(req.choices ?? {}), moveOpen, moveContacts, JSON.stringify(repointed), total, staleDocuments,
      kind === 'contact' ? m.status : null, ctx.user!.id, now])).rows[0];
  return {
    mergeId: row.id, kind, survivorId, mergedId, changedFields: plan.changed, repointed, staleDocuments,
    undoAvailable: mergeUndoAvailable({ repointedTotal: total, undoneAt: null }).available,
  };
}

// ------------------------------------------------------------------ history + undo
async function historyRows(ctx: Ctx, where: string, params: unknown[]): Promise<MergeHistoryEntry[]> {
  const { rows } = await ctx.db.query(
    `SELECT m.*, ub.full_name AS merged_by_name, uu.full_name AS undone_by_name,
            CASE m.kind WHEN 'customer' THEN (SELECT name FROM customers WHERE id = m.survivor_id)
                        WHEN 'supplier' THEN (SELECT name FROM suppliers WHERE id = m.survivor_id)
                        ELSE (SELECT full_name FROM contacts WHERE id = m.survivor_id) END AS survivor_name,
            CASE m.kind WHEN 'customer' THEN (SELECT name FROM customers WHERE id = m.merged_id)
                        WHEN 'supplier' THEN (SELECT name FROM suppliers WHERE id = m.merged_id)
                        ELSE (SELECT full_name FROM contacts WHERE id = m.merged_id) END AS merged_name,
            CASE m.kind WHEN 'customer' THEN (SELECT merged_into IS NOT NULL FROM customers WHERE id = m.survivor_id)
                        WHEN 'supplier' THEN (SELECT merged_into IS NOT NULL FROM suppliers WHERE id = m.survivor_id)
                        ELSE (SELECT merged_into IS NOT NULL FROM contacts WHERE id = m.survivor_id) END AS survivor_merged
       FROM record_merges m LEFT JOIN users ub ON ub.id = m.merged_by LEFT JOIN users uu ON uu.id = m.undone_by
      ${where} ORDER BY m.merged_at DESC, m.id DESC LIMIT 200`, params);
  return rows.map((r) => {
    const u = mergeUndoAvailable({ repointedTotal: r.repointed_total, undoneAt: r.undone_at, survivorMerged: r.survivor_merged === true });
    return {
      id: r.id, kind: r.kind, survivorId: r.survivor_id, survivorName: r.survivor_name ?? '—', mergedId: r.merged_id, mergedName: r.merged_name ?? '—',
      changedFields: r.changed_fields ?? [], repointed: r.repointed ?? {}, moveOpenProjects: r.move_open_projects, mergedAt: iso(r.merged_at)!,
      mergedByName: r.merged_by_name ?? null, undoneAt: iso(r.undone_at), undoneByName: r.undone_by_name ?? null,
      undoAvailable: u.available, undoBlockedReason: u.reason,
    };
  });
}

export async function mergeHistory(ctx: Ctx, f: { kind?: MergeKind; recordId?: string }): Promise<MergeHistoryEntry[]> {
  assertAdmin(ctx);
  const params: unknown[] = [];
  const where: string[] = [];
  if (f.kind) { params.push(f.kind); where.push(`m.kind = $${params.length}`); }
  if (f.recordId) { params.push(f.recordId); where.push(`(m.survivor_id = $${params.length} OR m.merged_id = $${params.length})`); }
  return historyRows(ctx, where.length ? `WHERE ${where.join(' AND ')}` : '', params);
}

export async function undoMerge(ctx: Ctx, mergeId: string): Promise<MergeHistoryEntry> {
  assertAdmin(ctx);
  const m = (await ctx.db.query('SELECT * FROM record_merges WHERE id = $1 FOR UPDATE', [mergeId])).rows[0];
  if (!m) throw notFound('Birleştirme');
  const kind = m.kind as MergeKind;
  const survivorMerged = (await ctx.db.query(`SELECT merged_into IS NOT NULL AS x FROM ${TABLE[kind]} WHERE id = $1`, [m.survivor_id])).rows[0]?.x === true;
  const u = mergeUndoAvailable({ repointedTotal: m.repointed_total, undoneAt: m.undone_at, survivorMerged });
  if (u.reason === 'undone') throw conflict('Bu birleştirme zaten geri alındı', 'MERGE_ALREADY_UNDONE');
  if (!u.available) {
    throw conflict(u.reason === 'repointed'
      ? 'Bu birleştirmede bağlantılar hayatta kalan kayda taşındı; geri alınamaz'
      : 'Hayatta kalan kayıt sonradan başka bir kayda birleştirildi; önce o birleştirme geri alınmalı', 'MERGE_UNDO_UNAVAILABLE', { reason: u.reason });
  }
  const cur = (await ctx.db.query(`SELECT merged_into FROM ${TABLE[kind]} WHERE id = $1 FOR UPDATE`, [m.merged_id])).rows[0];
  if (!cur || cur.merged_into !== m.survivor_id) throw conflict('Kayıt artık bu birleştirmenin durumunda değil', 'MERGE_UNDO_UNAVAILABLE', { reason: 'changed' });
  if (kind === 'contact') {
    const prev = m.previous_status === 'passive' ? 'passive' : 'active';
    await ctx.db.query(`UPDATE contacts SET status = $2, merged_into = NULL, merged_at = NULL, merged_by = NULL WHERE id = $1`, [m.merged_id, prev]);
  } else {
    await ctx.db.query(`UPDATE ${TABLE[kind]} SET merged_into = NULL, merged_at = NULL, merged_by = NULL WHERE id = $1`, [m.merged_id]);
  }
  await ctx.db.query('UPDATE record_merges SET undone_at = $2, undone_by = $3 WHERE id = $1', [mergeId, ctx.now(), ctx.user!.id]);
  return (await historyRows(ctx, 'WHERE m.id = $1', [mergeId]))[0];
}
