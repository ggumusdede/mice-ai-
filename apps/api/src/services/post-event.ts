// PRD v0.5 §20.10 / §23-9 etkinlik sonrası müşteriye:
//  - Teşekkür + 3 soruluk anket: etkinlik BİTİŞİNDEN `postEventSurveyDelayDays` (1) gün sonra worker bir HIZLI ONAY kartı açar
//    (taslak + anket linki); insan onaylamadan hiçbir şey gitmez (ana çatı 6). Kapanış anketi artık bunu tekrar oluşturmaz.
//  - Etkinlik özet raporu: saha paneline yüklenen fotoğraflar + check-in sayıları + gerçekleşen program → AI taslak derler (yalnız
//    sayılar ve oturum başlıkları; misafir verisi modele gitmez), yönetici onaylar (onaylı rapor kilitli; yeni sürüm üstüne yazar).
//  - Harcama özeti: bütçe ve gerçekleşen SATIŞ — whitelist serializer (`toCustomerSpendSummary`), alış / kâr / marj asla.
//  - Tekrar eden etkinlik: bir sonraki dönemden `recurringEventReminderMonths` ay önce ekibe görev + müşteriye taslak (hızlı onay).
import type { CustomerSpendSummary, Currency, EventPhoto, EventReport, PostEventStatus } from '@mice/shared';
import { CUSTOMER_SPEND_SUMMARY_KEYS } from '@mice/shared';
import { leakedKeys, lineMultiplier, localDate, postEventThanksDue, postEventThanksDueOn, recurringReminder } from '@mice/domain';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { CUSTOMER_CONTACTS_SQL, contactKeys } from './contact-privacy.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { newPublicToken } from '../lib/crypto.js';
import type { Row } from '../lib/mappers.js';
import { logAiAction } from './ai-log.js';
import { createDecision } from './decisions.js';
import { createDraft } from './drafts.js';
import { getProjectRow } from './projects.js';
import { loadQuotes } from './quotes.js';
import { SURVEY_QUESTIONS } from './closing.js';
import { assertFinancialsVisible } from './visibility.js';

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const r2 = (x: number) => Math.round(x * 100) / 100;
const FIELD_ROLES = new Set(['admin', 'clerk_ops', 'field']);

function assertFieldStaff(ctx: Ctx): void {
  const u = requireUser(ctx);
  if (!FIELD_ROLES.has(u.role)) throw forbidden('Bu işlem saha / operasyon / yönetici içindir', 'FIELD_ROLE_REQUIRED');
}

// ------------------------------------------------------------------ status
async function checkInCounts(ctx: Ctx, projectId: string): Promise<{ expected: number; checkedIn: number }> {
  const r = (await ctx.db.query(
    `SELECT count(*)::int AS expected, count(*) FILTER (WHERE checked_in_at IS NOT NULL)::int AS checked_in FROM guests WHERE project_id = $1 AND anonymized_at IS NULL`, [projectId])).rows[0];
  const p = (await ctx.db.query('SELECT pax FROM projects WHERE id = $1', [projectId])).rows[0];
  return { expected: Math.max(Number(r.expected), Number(p?.pax ?? 0)), checkedIn: Number(r.checked_in) };
}

const mapReport = (r: Row): EventReport => ({
  id: r.id, projectId: r.project_id, version: Number(r.version), status: r.status, summary: r.summary, aiGenerated: !!r.ai_generated,
  content: r.content, approvedByName: r.approved_by_name ?? null, approvedAt: iso(r.approved_at), createdAt: iso(r.created_at)!,
});

export async function postEventStatus(ctx: Ctx, projectId: string): Promise<PostEventStatus> {
  requireUser(ctx);
  const rules = await ctx.rules();
  const p = await getProjectRow(ctx, projectId);
  const end = day(p.end_date ?? p.start_date);
  const today = localDate(ctx.now(), rules.businessHours.timezone);
  const rem = recurringReminder({ recurring: !!p.recurring, startDate: day(p.start_date), recurrenceMonths: p.recurrence_months ?? null, leadMonths: rules.recurringEventReminderMonths, today, remindedFor: day(p.recurring_reminded_for) });
  const photos = Number((await ctx.db.query(`SELECT count(*)::int AS n FROM event_photos WHERE project_id = $1 AND status = 'active'`, [projectId])).rows[0].n);
  const rep = (await ctx.db.query(
    `SELECT r.*, u.full_name AS approved_by_name FROM event_reports r LEFT JOIN users u ON u.id = r.approved_by
      WHERE r.project_id = $1 AND r.status <> 'superseded' ORDER BY r.version DESC LIMIT 1`, [projectId])).rows[0];
  return {
    endDate: end, thanksDueOn: postEventThanksDueOn(end, rules.postEventSurveyDelayDays), thanksCardCreatedAt: iso(p.post_event_thanks_at),
    recurring: !!p.recurring, recurrenceMonths: p.recurrence_months ?? null, nextPeriodStart: rem?.nextStart ?? null, reminderDueOn: rem?.dueOn ?? null,
    reminderCreatedFor: day(p.recurring_reminded_for), checkIns: await checkInCounts(ctx, projectId), photos, report: rep ? mapReport(rep) : null,
  };
}

export async function setRecurring(ctx: Ctx, projectId: string, b: { recurring: boolean; recurrenceMonths?: number | null }): Promise<PostEventStatus> {
  const u = requireUser(ctx);
  if (!['admin', 'clerk_sales', 'clerk_ops'].includes(u.role)) throw forbidden();
  const months = b.recurring ? Math.round(b.recurrenceMonths ?? 12) : null;
  if (b.recurring && !(months! >= 1 && months! <= 60)) throw badRequest('Tekrar aralığı 1–60 ay olmalı', undefined, 'INVALID_RECURRENCE');
  await getProjectRow(ctx, projectId);
  await ctx.db.query('UPDATE projects SET recurring = $2, recurrence_months = $3 WHERE id = $1', [projectId, b.recurring, months]);
  return postEventStatus(ctx, projectId);
}

// ------------------------------------------------------------------ photos + check-in (field panel)
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export async function uploadEventPhoto(ctx: Ctx, projectId: string, file: { filename: string; mimetype: string; buffer: Buffer }, caption?: string | null): Promise<EventPhoto> {
  assertFieldStaff(ctx);
  if (!PHOTO_TYPES.has(file.mimetype)) throw badRequest('Yalnız JPEG / PNG / WebP fotoğraf', undefined, 'INVALID_PHOTO');
  if (!file.buffer.length || file.buffer.length > 8 * 1024 * 1024) throw badRequest('Fotoğraf en fazla 8 MB', undefined, 'PHOTO_TOO_LARGE');
  await getProjectRow(ctx, projectId);
  const r = (await ctx.db.query(
    `INSERT INTO event_photos (tenant_id, project_id, uploaded_by, file_name, mime_type, size, data, caption) VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6, $7)
     RETURNING id, project_id, caption, mime_type, size, created_at`,
    [projectId, ctx.user!.id, file.filename.slice(0, 200), file.mimetype, file.buffer.length, file.buffer, caption?.trim().slice(0, 300) || null])).rows[0];
  return { id: r.id, projectId: r.project_id, caption: r.caption, mimeType: r.mime_type, size: r.size, uploadedByName: ctx.user!.fullName, uploadedAt: iso(r.created_at)! };
}

export async function listEventPhotos(ctx: Ctx, projectId: string): Promise<EventPhoto[]> {
  requireUser(ctx);
  return (await ctx.db.query(
    `SELECT f.id, f.project_id, f.caption, f.mime_type, f.size, f.created_at, u.full_name FROM event_photos f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.project_id = $1 AND f.status = 'active' ORDER BY f.created_at`, [projectId])).rows
    .map((r) => ({ id: r.id, projectId: r.project_id, caption: r.caption, mimeType: r.mime_type, size: r.size, uploadedByName: r.full_name ?? null, uploadedAt: iso(r.created_at)! }));
}

export async function eventPhotoFile(ctx: Ctx, photoId: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
  requireUser(ctx);
  const r = (await ctx.db.query(`SELECT file_name, mime_type, data FROM event_photos WHERE id = $1 AND status = 'active'`, [photoId])).rows[0];
  if (!r) throw notFound('Fotoğraf');
  return { fileName: r.file_name, mimeType: r.mime_type, data: r.data };
}

export async function checkInGuest(ctx: Ctx, guestId: string, checkedIn: boolean): Promise<{ guestId: string; checkedInAt: string | null }> {
  assertFieldStaff(ctx);
  const r = (await ctx.db.query(
    `UPDATE guests SET checked_in_at = CASE WHEN $2 THEN COALESCE(checked_in_at, $3) ELSE NULL END, checked_in_by = CASE WHEN $2 THEN $4::uuid ELSE NULL END
      WHERE id = $1 AND anonymized_at IS NULL RETURNING id, checked_in_at`, [guestId, checkedIn, ctx.now(), ctx.user!.id])).rows[0];
  if (!r) throw notFound('Misafir');
  return { guestId: r.id, checkedInAt: iso(r.checked_in_at) };
}

// ------------------------------------------------------------------ event summary report
export async function generateEventReport(ctx: Ctx, projectId: string): Promise<EventReport> {
  const u = requireUser(ctx);
  if (!['admin', 'clerk_ops', 'clerk_sales'].includes(u.role)) throw forbidden();
  const p = await getProjectRow(ctx, projectId);
  const rules = await ctx.rules();
  const checkIns = await checkInCounts(ctx, projectId);
  const photos = (await ctx.db.query(
    `SELECT id, caption, created_at FROM event_photos WHERE project_id = $1 AND status = 'active' ORDER BY created_at LIMIT $2`, [projectId, rules.eventReportMaxPhotos])).rows
    .map((r) => ({ id: r.id as string, caption: (r.caption as string | null) ?? null, uploadedAt: iso(r.created_at)! }));
  const programme = (await ctx.db.query(
    `SELECT day, to_char(starts_at, 'HH24:MI') AS s, to_char(ends_at, 'HH24:MI') AS e, title, room FROM program_sessions WHERE project_id = $1 AND status = 'active' ORDER BY day, starts_at`, [projectId])).rows
    .map((r) => ({ day: day(r.day)!, start: r.s as string, end: r.e as string, title: r.title as string, room: (r.room as string | null) ?? null }));
  const issues = Number((await ctx.db.query('SELECT count(*)::int AS n FROM field_issues WHERE project_id = $1', [projectId])).rows[0].n);
  const lines = [
    `${p.title ?? p.code}: ${day(p.start_date) ?? '?'} – ${day(p.end_date ?? p.start_date) ?? '?'}, ${p.city ?? ''}`.trim(),
    `Katılım: ${checkIns.checkedIn} / ${checkIns.expected} kişi check-in yaptı.`,
    programme.length ? `Program: ${programme.length} oturum gerçekleşti (${programme.slice(0, 3).map((s) => s.title).join(', ')}${programme.length > 3 ? ' …' : ''}).` : 'Program: saat saat akış girilmedi.',
    `Fotoğraf: ${photos.length} kare saha ekibince yüklendi.`,
    issues ? `Sahada ${issues} konu kaydedildi ve ele alındı.` : 'Sahada kayıtlı sorun yok.',
  ];
  let summary = lines.join('\n');
  let aiGenerated = false;
  try {
    // only counts + session titles reach the model — no guest data (ana çatı 9), no captions (may contain names)
    const r = await ctx.deps.ai.draftMessage({
      kind: 'other', language: 'tr', senderName: u.fullName,
      facts: { purpose: 'event_summary_report', projectCode: p.code, title: p.title, checkIns, sessions: programme.map((s) => s.title), photoCount: photos.length, issues, summaryLines: lines },
    });
    await logAiAction(ctx, { actionType: 'draft_generation', result: r, projectId, inputSummary: { kind: 'event_summary_report' } });
    if (r.data.body?.trim()) { summary = r.data.body.trim(); aiGenerated = true; }
  } catch {
    /* deterministic lines are the fallback */
  }
  const v = Number((await ctx.db.query('SELECT COALESCE(max(version), 0)::int AS v FROM event_reports WHERE project_id = $1', [projectId])).rows[0].v) + 1;
  await ctx.db.query(`UPDATE event_reports SET status = 'superseded' WHERE project_id = $1 AND status IN ('draft', 'approved')`, [projectId]);
  const row = (await ctx.db.query(
    `INSERT INTO event_reports (tenant_id, project_id, version, summary, content, ai_generated, created_by) VALUES (app_tenant_id(), $1, $2, $3, $4, $5, $6) RETURNING *`,
    [projectId, v, summary, JSON.stringify({ checkIns, photos, programme, issues }), aiGenerated, u.id])).rows[0];
  return mapReport(row);
}

export async function approveEventReport(ctx: Ctx, reportId: string, b: { summary?: string }): Promise<EventReport> {
  const u = requireUser(ctx);
  if (u.role !== 'admin') throw forbidden('Etkinlik raporunu yönetici onaylar', 'ADMIN_ONLY');
  const cur = (await ctx.db.query('SELECT * FROM event_reports WHERE id = $1', [reportId])).rows[0];
  if (!cur) throw notFound('Rapor');
  if (cur.status !== 'draft') throw conflict('Rapor zaten onaylandı veya eskidi', 'REPORT_NOT_DRAFT');
  const summary = b.summary?.trim() || cur.summary;
  const r = (await ctx.db.query(`UPDATE event_reports SET status = 'approved', summary = $2, approved_by = $3, approved_at = $4, updated_at = $4 WHERE id = $1 RETURNING *`,
    [reportId, summary, u.id, ctx.now()])).rows[0];
  return mapReport({ ...r, approved_by_name: u.fullName });
}

// ------------------------------------------------------------------ customer spend summary (budget vs realised SALES only)
/** Whitelist serializer: builds the customer object key by key from sale-side numbers. Nothing else can pass through. */
export function toCustomerSpendSummary(x: {
  projectCode: string; title: string | null; currency: Currency; budget: number | null; budgetCurrency: Currency | null; plannedSale: number | null;
  realizedSale: number | null; lines: { label: string; plannedSale: number | null; realizedSale: number | null }[]; extras: { label: string; amount: number }[]; generatedAt: string;
}): CustomerSpendSummary {
  const out: CustomerSpendSummary = {
    projectCode: String(x.projectCode), title: x.title == null ? null : String(x.title), currency: x.currency,
    budget: x.budget == null ? null : r2(Number(x.budget)), budgetCurrency: x.budgetCurrency ?? null,
    plannedSale: x.plannedSale == null ? null : r2(x.plannedSale), realizedSale: x.realizedSale == null ? null : r2(x.realizedSale),
    differenceToBudget: x.budget != null && x.realizedSale != null && (x.budgetCurrency ?? x.currency) === x.currency ? r2(x.realizedSale - Number(x.budget)) : null,
    lines: x.lines.map((l) => ({ label: String(l.label), plannedSale: l.plannedSale == null ? null : r2(l.plannedSale), realizedSale: l.realizedSale == null ? null : r2(l.realizedSale) })),
    extras: x.extras.map((e) => ({ label: String(e.label), amount: r2(e.amount) })),
    generatedAt: x.generatedAt,
  };
  const leak = leakedKeys(out, CUSTOMER_SPEND_SUMMARY_KEYS);
  if (leak.length) throw new Error(`customer spend summary leak: ${leak.join(', ')}`);
  return out;
}

const KIND_LABEL: Record<string, string> = { accommodation: 'Konaklama', hall: 'Salon', fnb: 'Yiyecek-içecek', transfer: 'Transfer', technical: 'Teknik', activity: 'Aktivite', ticket: 'Bilet', other: 'Diğer' };

export async function customerSpendSummary(ctx: Ctx, projectId: string): Promise<CustomerSpendSummary> {
  requireUser(ctx);
  await assertFinancialsVisible(ctx);
  const p = await getProjectRow(ctx, projectId);
  const currency = (p.base_currency ?? 'EUR') as Currency;
  const q = (await loadQuotes(ctx, { projectId })).find((x) => x.status === 'accepted' && x.acceptedOptionNo != null);
  const opt = q?.options.find((o) => o.optionNo === q.acceptedOptionNo) ?? null;
  const planned = new Map<string, number>();
  for (const l of opt?.lines ?? []) planned.set(l.kind, (planned.get(l.kind) ?? 0) + l.unitPriceEur * lineMultiplier({ quantity: l.quantity, nights: l.nights ?? undefined }));
  const inv = (await ctx.db.query(
    `SELECT COALESCE(sum(COALESCE(amount_base, amount_eur)), 0) AS s, count(*)::int AS n FROM finance_entries WHERE project_id = $1 AND kind = 'customer_invoice' AND status <> 'cancelled'`, [projectId])).rows[0];
  const extras = (await ctx.db.query(
    `SELECT description, amount_try FROM field_extras WHERE project_id = $1 AND reflected_to_customer = true AND customer_approved_at IS NOT NULL ORDER BY created_at`, [projectId])).rows;
  return toCustomerSpendSummary({
    projectCode: p.code, title: p.title ?? null, currency, budget: p.budget == null ? null : Number(p.budget), budgetCurrency: (p.budget_currency ?? null) as Currency | null,
    plannedSale: opt ? opt.totals.saleEur : null, realizedSale: Number(inv.n) ? Number(inv.s) : null,
    lines: [...planned.entries()].map(([k, v]) => ({ label: KIND_LABEL[k] ?? k, plannedSale: v, realizedSale: null })),
    extras: extras.map((e) => ({ label: `${e.description} (TL)`, amount: Number(e.amount_try) })),
    generatedAt: ctx.now().toISOString(),
  });
}

const money = (v: number | null, c: string) => (v == null ? '—' : `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`);

/** "Müşteriye gönder" for the spend summary: a draft + one-tap outbound card (never sent automatically). */
export async function spendSummaryDraft(ctx: Ctx, projectId: string): Promise<{ draftId: string; decisionId: string }> {
  const u = requireUser(ctx);
  if (!['admin', 'clerk_sales', 'clerk_ops'].includes(u.role)) throw forbidden();
  const s = await customerSpendSummary(ctx, projectId);
  const p = await getProjectRow(ctx, projectId);
  const to = await customerEmail(ctx, p.customer_id);
  const body = [
    `${s.projectCode} — harcama özeti`, '',
    `Bütçe: ${money(s.budget, s.budgetCurrency ?? s.currency)}`, `Teklif (kabul edilen): ${money(s.plannedSale, s.currency)}`, `Gerçekleşen: ${money(s.realizedSale, s.currency)}`,
    ...(s.differenceToBudget != null ? [`Bütçeye göre fark: ${money(s.differenceToBudget, s.currency)}`] : []),
    ...(s.extras.length ? ['', 'Onayladığınız ekstralar:', ...s.extras.map((e) => `- ${e.label}: ${money(e.amount, 'TL')}`)] : []),
    '', 'Saygılarımızla,', u.fullName,
  ].join('\n');
  return outboundCard(ctx, { projectId, code: p.code, to, subject: `${p.code} — harcama özeti`, body, summary: `${p.code}: müşteriye harcama özeti`, templateKey: 'spend_summary', ownerId: p.owner_id ?? u.id, label: 'Özeti gönder' });
}

async function customerEmail(ctx: Ctx, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const c = (await ctx.db.query(`SELECT ${CUSTOMER_CONTACTS_SQL('c', '$2')} AS contacts FROM customers c WHERE c.id = $1`, [customerId, contactKeys(ctx).enc])).rows[0];
  return (c?.contacts ?? []).find((x: { email?: string }) => x.email)?.email ?? null;
}

async function outboundCard(ctx: Ctx, o: { projectId: string; code: string; to: string | null; subject: string; body: string; summary: string; templateKey: string; ownerId: string | null; label: string; entityId?: string; titleParams?: Record<string, string | number> }): Promise<{ draftId: string; decisionId: string }> {
  const draft = await createDraft(ctx, {
    projectId: o.projectId, kind: 'quick_template', channel: 'email', to: o.to, subject: o.subject, body: o.body,
    status: 'pending_approval', requiresApproval: true, fromUserId: o.ownerId, entityType: 'project', entityId: o.entityId ?? o.projectId,
  });
  await ctx.db.query(`UPDATE message_drafts SET template_key = $2, recipient_type = 'customer' WHERE id = $1`, [draft.id, o.templateKey]);
  const d = await createDecision(ctx, {
    projectId: o.projectId, kind: 'outbound_message', badge: 'suggestion', summary: o.summary,
    titleKey: `post.${o.templateKey}`, titleParams: { code: o.code, ...(o.titleParams ?? {}) },
    detail: { draftId: draft.id, to: o.to, channel: 'email', template: o.templateKey }, draft: { subject: draft.subject, body: draft.body },
    requiredRole: 'clerk_sales', entityType: 'message_draft', entityId: draft.id, primaryActionLabel: o.label,
  });
  return { draftId: draft.id, decisionId: d.id };
}

// ------------------------------------------------------------------ worker: thanks + survey (end + N days), recurring reminder
async function createSurvey(ctx: Ctx, projectId: string): Promise<string> {
  const { token, hash } = newPublicToken();
  await ctx.db.query(`INSERT INTO surveys (tenant_id, project_id, token_hash, questions) VALUES (app_tenant_id(), $1, $2, $3)`,
    [projectId, hash, JSON.stringify(SURVEY_QUESTIONS)]);
  return `${ctx.deps.config.publicBaseUrl}/survey/${token}`;
}

export async function runPostEventJobs(ctx: Ctx, now: Date): Promise<string[]> {
  const rules = await ctx.rules();
  const today = localDate(now, rules.businessHours.timezone);
  const out: string[] = [];
  const agency = (await ctx.db.query('SELECT name FROM tenants WHERE id = $1', [ctx.tenantId])).rows[0]?.name ?? '';
  if (rules.postEventSurveyDelayDays > 0) {
    const rows = (await ctx.db.query(
      `SELECT p.id, p.code, p.title, p.outcome, p.owner_id, COALESCE(p.end_date, p.start_date) AS end_date, p.customer_id, u.full_name AS owner_name
         FROM projects p LEFT JOIN users u ON u.id = p.owner_id
        WHERE p.outcome IN ('won', 'closed') AND p.post_event_thanks_at IS NULL AND COALESCE(p.end_date, p.start_date) IS NOT NULL
          AND COALESCE(p.end_date, p.start_date) >= $1::date - 60 LIMIT 50`, [today])).rows;
    for (const p of rows) {
      if (!postEventThanksDue({ endDate: day(p.end_date), delayDays: rules.postEventSurveyDelayDays, today, alreadyCreated: false, outcome: p.outcome })) continue;
      const surveyUrl = await createSurvey(ctx, p.id);
      const sender = p.owner_name ?? agency;
      await outboundCard(ctx, {
        projectId: p.id, code: p.code, to: await customerEmail(ctx, p.customer_id), ownerId: p.owner_id, templateKey: 'post_event_thanks', label: 'Teşekkürü gönder',
        subject: `${p.title ?? p.code} — teşekkür ederiz`, summary: `${p.code}: etkinlik sonrası teşekkür + 3 soruluk anket`,
        body: `Merhaba,\n\n${p.title ?? p.code} etkinliğinde bizimle çalıştığınız için teşekkür ederiz. Deneyiminizi 3 kısa soruyla paylaşırsanız bir sonraki etkinliği daha iyi hazırlarız:\n${surveyUrl}\n\nSaygılarımızla,\n${sender}`,
      });
      await ctx.db.query('UPDATE projects SET post_event_thanks_at = $2 WHERE id = $1', [p.id, now]);
      out.push(`post_event_thanks:${p.id}`);
    }
  }
  const rec = (await ctx.db.query(
    `SELECT p.id, p.code, p.title, p.owner_id, p.start_date, p.recurrence_months, p.recurring_reminded_for, p.customer_id, u.full_name AS owner_name
       FROM projects p LEFT JOIN users u ON u.id = p.owner_id WHERE p.recurring AND p.recurrence_months IS NOT NULL AND p.start_date IS NOT NULL
        AND p.outcome IN ('won', 'closed') LIMIT 100`)).rows;
  for (const p of rec) {
    const r = recurringReminder({ recurring: true, startDate: day(p.start_date), recurrenceMonths: p.recurrence_months, leadMonths: rules.recurringEventReminderMonths, today, remindedFor: day(p.recurring_reminded_for) });
    if (!r?.due) continue;
    await ctx.db.query(
      `INSERT INTO tasks (tenant_id, project_id, assignee_id, kind, title, due_at, source, origin_key, entity_type, entity_id)
       VALUES (app_tenant_id(), $1, $2, 'recurring_event', $3, $4, 'rule', $5, 'project', $1) ON CONFLICT (tenant_id, origin_key) DO NOTHING`,
      [p.id, p.owner_id, `${p.code}: tekrar eden etkinlik — ${r.nextStart} dönemi için müşteriyle görüşün`, now, `recurring:${p.id}:${r.nextStart}`]);
    await outboundCard(ctx, {
      projectId: p.id, code: p.code, to: await customerEmail(ctx, p.customer_id), ownerId: p.owner_id, templateKey: 'recurring_event', label: 'Taslağı gönder', titleParams: { date: String(r.nextStart) },
      subject: `${p.title ?? p.code} — bir sonraki etkinlik`, summary: `${p.code}: tekrar eden etkinlik (${r.nextStart}) — müşteriye ön görüşme taslağı`,
      body: `Merhaba,\n\nGeçen dönem birlikte yaptığımız ${p.title ?? p.code} etkinliğinin bir sonraki dönemi (${r.nextStart} civarı) için planlamaya erkenden başlamak isteriz. Tarih, kişi sayısı ve beklentilerinizi paylaşırsanız ilk önerimizi hazırlayalım.\n\nSaygılarımızla,\n${p.owner_name ?? agency}`,
    });
    await ctx.db.query('UPDATE projects SET recurring_reminded_for = $2 WHERE id = $1', [p.id, r.nextStart]);
    out.push(`recurring_reminder:${p.id}`);
  }
  return out;
}

/** Survey already sent after the event? Closing then skips creating a second one. */
export async function hasSurvey(ctx: Ctx, projectId: string): Promise<boolean> {
  return (await ctx.db.query('SELECT 1 FROM surveys WHERE project_id = $1 LIMIT 1', [projectId])).rows.length > 0;
}
