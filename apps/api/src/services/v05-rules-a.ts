// PRD v0.5 §20 "kurallar A" services: §20.2 daily TCMB import + agency FX-risk recomputation, §20.3 penalty schedules (AI proposal →
// team verification → penalty estimate → admin card), §20.5 negotiation self-approval (P-1 / P-2) + grant suggestion, RFQ reminder
// card (no autonomous outbound), §20.6 IBAN at payment request, §20.7 yearly supplier volume, §20.8 customer documents / PO /
// staged overdue reminders. Nothing here sends, pays or decides: it computes and opens cards for humans.
import type { CustomerDocument, PenaltyEstimate, PenaltyLine, PenaltySchedule, SupplierOffer, SupplierVolume } from '@mice/shared';
import {
  attritionPenaltyAmount, cancellationPenaltyPct, daysBetweenDates, documentExpiry, fxRiskCheck, lineMultiplier, localDate, negotiationApprover,
  normalizePenaltySchedule, penaltyScheduleUsable, round2, supplierBankingCheck, validateCustomerPenaltyCharge, validateIban, volumeArgument,
} from '@mice/domain';
import type { Ctx } from '../context.js';
import { requireUser } from '../context.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { mapOffer, type Row } from '../lib/mappers.js';
import { createDecision } from './decisions.js';
import { createDraft } from './drafts.js';
import { logAiAction } from './ai-log.js';
import { quoteMarketFx } from './fx.js';
import { supplierRef } from './visibility.js';

const DAY = 86_400_000;
const pct = (x: number) => `%${(Math.round(x * 1000) / 10).toString().replace('.', ',')}`;
const fmt = (n: number, c: string) => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

// ================================================================ §20.3 penalty schedule
async function offerRow(ctx: Ctx, id: string): Promise<Row> {
  const r = (await ctx.db.query('SELECT * FROM supplier_offers WHERE id = $1', [id])).rows[0];
  if (!r) throw notFound('Teklif');
  return r;
}

/** AI reads the free-text cancellation / attrition terms → PROPOSED schedule (never used before the team verifies it). */
export async function extractPenaltySchedule(ctx: Ctx, offerId: string, o?: Row): Promise<SupplierOffer> {
  const row = o ?? await offerRow(ctx, offerId);
  if (row.penalty_schedule_status === 'verified' || row.penalty_schedule_status === 'supplier_form') return mapOffer(row);
  if (!row.cancellation_terms?.trim() && !row.attrition_terms?.trim()) return mapOffer(row);
  const r = await ctx.deps.ai.extractPenaltySchedule({ cancellationTerms: row.cancellation_terms, attritionTerms: row.attrition_terms });
  await logAiAction(ctx, { actionType: 'document_reading', projectId: row.project_id, entityType: 'supplier_offer', entityId: row.id, result: r, inputSummary: { penaltySchedule: true } });
  if (!r.data) return mapOffer(row);
  const { schedule } = normalizePenaltySchedule(r.data);
  const u = await ctx.db.query(
    `UPDATE supplier_offers SET penalty_schedule = $2, penalty_schedule_status = 'proposed', penalty_schedule_confidence = $3 WHERE id = $1 RETURNING *`,
    [row.id, JSON.stringify(schedule), Math.round(r.confidence * 1000) / 1000]);
  return mapOffer(u.rows[0]);
}

/** Team verification screen: the (possibly corrected) schedule becomes 'verified' — only now is it used for calculation. */
export async function verifyPenaltySchedule(ctx: Ctx, offerId: string, schedule: PenaltySchedule): Promise<SupplierOffer> {
  const user = requireUser(ctx);
  if (user.role === 'field' || user.role === 'signatory') throw forbidden('Ceza takvimini ekip doğrular', 'FORBIDDEN');
  const row = await offerRow(ctx, offerId);
  const n = normalizePenaltySchedule(schedule);
  if (n.errors.length || !n.schedule) throw badRequest(`Ceza takvimi: ${n.errors.join('; ')}`, n.errors, 'PENALTY_SCHEDULE_INVALID');
  const u = await ctx.db.query(
    `UPDATE supplier_offers SET penalty_schedule = $2, penalty_schedule_status = 'verified', penalty_schedule_verified_by = $3, penalty_schedule_verified_at = $4
      WHERE id = $1 RETURNING *`, [row.id, JSON.stringify(n.schedule), user.id, ctx.now()]);
  return mapOffer(u.rows[0]);
}

/** Supplier link form (structured fields): stored as 'supplier_form' — the supplier's own declaration. */
export async function storeSupplierFormSchedule(ctx: Ctx, offerId: string, schedule: PenaltySchedule | null | undefined): Promise<void> {
  if (!schedule) return;
  const n = normalizePenaltySchedule(schedule);
  if (n.errors.length || !n.schedule) throw badRequest(`İptal / attrition takvimi: ${n.errors.join('; ')}`, n.errors, 'PENALTY_SCHEDULE_INVALID');
  await ctx.db.query(`UPDATE supplier_offers SET penalty_schedule = $2, penalty_schedule_status = 'supplier_form' WHERE id = $1`, [offerId, JSON.stringify(n.schedule)]);
}

async function acceptedLines(ctx: Ctx, projectId: string): Promise<{ quote: Row | null; lines: Row[] }> {
  const quote = (await ctx.db.query(
    `SELECT * FROM quotes WHERE project_id = $1 AND status IN ('accepted','sent','approved','pending_approval') ORDER BY (status = 'accepted') DESC, version DESC LIMIT 1`, [projectId])).rows[0] ?? null;
  if (!quote) return { quote: null, lines: [] };
  const opt = quote.accepted_option_no ?? 1;
  const lines = (await ctx.db.query(
    `SELECT ql.*, s.name AS supplier_name FROM quote_lines ql LEFT JOIN suppliers s ON s.id = ql.supplier_id
      WHERE ql.quote_id = $1 AND ql.option_no = $2 AND ql.offer_id IS NOT NULL AND NOT ql.value_add ORDER BY ql.sort`, [quote.id, opt])).rows;
  return { quote, lines };
}

/**
 * Customer cancellation / pax drop → supplier penalty per offer (only verified / supplier-form schedules are used). V5-Q4: no
 * suggested customer charge — with createCard the admin gets a decision card that shows the supplier penalty and asks for the
 * amount to charge the customer (required on approval; 0 with a reason). Even when the customer's quote has no cancellation
 * clause (customer rule), the penalty is still shown.
 */
export async function penaltyEstimate(ctx: Ctx, projectId: string, input: { type: 'cancellation' | 'pax_drop'; cancelDate?: string; oldPax?: number; newPax?: number; createCard?: boolean }): Promise<PenaltyEstimate & { decisionId?: string }> {
  const rules = await ctx.rules();
  const p = (await ctx.db.query('SELECT * FROM projects WHERE id = $1', [projectId])).rows[0];
  if (!p) throw notFound('Proje');
  const base = p.base_currency ?? 'EUR';
  const today = localDate(ctx.now(), rules.businessHours.timezone);
  const start = p.start_date ? String(p.start_date).slice(0, 10) : null;
  const daysBefore = input.type === 'cancellation' && start ? daysBetweenDates(input.cancelDate?.slice(0, 10) ?? today, start) : null;
  const oldPax = input.oldPax ?? Number(p.pax ?? 0);
  const newPax = input.newPax ?? oldPax;
  if (input.type === 'pax_drop' && !(newPax < oldPax)) throw badRequest('Yeni kişi sayısı eskisinden az olmalı', undefined, 'PAX_NOT_DROPPED');
  const { lines } = await acceptedLines(ctx, projectId);
  const byOffer = new Map<string, { row: Row; amount: number; description: string[] }>();
  for (const l of lines) {
    const amount = Number(l.unit_cost_base ?? l.unit_cost_eur) * lineMultiplier({ quantity: Number(l.quantity), nights: l.nights == null ? undefined : Number(l.nights) });
    const e = byOffer.get(l.offer_id) ?? { row: l, amount: 0, description: [] };
    e.amount += amount;
    e.description.push(l.description);
    byOffer.set(l.offer_id, e);
  }
  const offers = byOffer.size ? (await ctx.db.query('SELECT * FROM supplier_offers WHERE id = ANY($1)', [[...byOffer.keys()]])).rows : [];
  const out: PenaltyLine[] = [];
  for (const [offerId, e] of byOffer) {
    const o = offers.find((x) => x.id === offerId);
    const status = (o?.penalty_schedule_status ?? 'none') as PenaltyLine['status'];
    const sched = o?.penalty_schedule as PenaltySchedule | null;
    let penalty: number | null = null;
    let rule: string | null = null;
    if (sched && penaltyScheduleUsable(status)) {
      if (input.type === 'cancellation') {
        const c = cancellationPenaltyPct(sched, daysBefore ?? 0);
        penalty = round2(e.amount * c.pct);
        rule = c.rule;
      } else {
        const a = attritionPenaltyAmount(sched, oldPax, newPax, e.amount);
        penalty = a.penalty;
        rule = a.rule;
      }
    }
    out.push({ supplierId: e.row.supplier_id, supplierName: e.row.supplier_name ?? '', offerId, description: e.description.join(', '), baseAmount: round2(e.amount), status, penalty, rule });
  }
  const total = round2(out.reduce((a, l) => a + (l.penalty ?? 0), 0));
  const customer = p.customer_id ? (await ctx.db.query('SELECT rules FROM customers WHERE id = $1', [p.customer_id])).rows[0] : null;
  const est: PenaltyEstimate = {
    type: input.type, daysBefore, baseCurrency: base, lines: out, supplierPenaltyTotal: total,
    customerHasNoCancellationClause: !!customer?.rules?.omitPaymentCancellationClauses,
    unverified: out.filter((l) => l.penalty == null).length,
  };
  if (!input.createCard || !out.length) return est; // nothing booked yet → nothing to charge
  const what = input.type === 'cancellation' ? `müşteri iptali (${daysBefore ?? '?'} gün kala)` : `kişi sayısı ${oldPax} → ${newPax}`;
  const d = await createDecision(ctx, {
    projectId, kind: 'condition_risk', badge: 'critical', urgent: input.type === 'cancellation',
    summary: `${p.code}: ${what} — tedarikçi cezası ${fmt(total, base)}. Müşteriye yansıtılacak tutarı siz yazın.`, titleKey: 'rules.penalty', titleParams: { code: p.code, type: input.type, days: daysBefore ?? 0, oldPax: Number(oldPax ?? 0), newPax: Number(newPax ?? 0), amount: Number(total), currency: String(base) },
    detail: { type: 'cancellation_penalty', impact: true, estimate: est, supplierPenaltyTotal: total, currency: base, chargeAmountRequired: true },
    aiNote: [
      est.customerHasNoCancellationClause ? 'Müşteri teklifinde iptal maddesi yok (müşteri kuralı) — ne yapılacağına siz karar verin.' : null,
      est.unverified ? `${est.unverified} tedarikçinin ceza takvimi doğrulanmamış — o satırlar hesaba katılmadı.` : null,
    ].filter(Boolean).join(' ') || 'Doğrulanmış ceza takvimlerinden hesaplandı.',
    requiredRole: 'admin', entityType: 'project', entityId: projectId, primaryActionLabel: 'Yazdığım tutarı yansıt',
  });
  return { ...est, decisionId: d.id };
}

/** Admin decision on a penalty card (V5-Q4): approve / edit = charge the amount the admin TYPED (`edits.amount`, required;
 *  0 only with a reason — `reason` or `edits.reason`), reject = do not charge. There is no suggested amount to fall back on.
 *  The outcome is a task for the team (prepare the charge / inform the customer) — no money moves here. */
export async function penaltyDecisionEffect(ctx: Ctx, d: Row, input: { action: string; edits?: Record<string, unknown>; reason?: string; decidedBy: string | null }): Promise<string[]> {
  if (input.action === 'reject') return ['penalty_not_charged'];
  const reason = input.reason ?? (typeof input.edits?.reason === 'string' ? input.edits.reason : null);
  const v = validateCustomerPenaltyCharge(input.edits?.amount, reason);
  if (!v.ok) throw badRequest(v.message, undefined, v.code);
  const amount = v.amount;
  const p = (await ctx.db.query('SELECT code, owner_id FROM projects WHERE id = $1', [d.project_id])).rows[0];
  await ctx.db.query(
    `INSERT INTO tasks (tenant_id, project_id, assignee_id, kind, title, source, origin_key, entity_type, entity_id)
     VALUES (app_tenant_id(), $1, $2, 'penalty_charge', $3, 'rule', $4, 'decision', $5) ON CONFLICT (tenant_id, origin_key) DO NOTHING`,
    [d.project_id, p?.owner_id ?? null, amount > 0
      ? `${p?.code ?? ''}: müşteriye ${fmt(amount, String(d.detail?.currency ?? ''))} iptal / attrition bedeli yansıtın (yönetici kararı)`
      : `${p?.code ?? ''}: müşteriye iptal / attrition bedeli yansıtılmayacak — müşteriyi bilgilendirin (yönetici kararı: ${String(reason ?? '').slice(0, 120)})`,
    `penalty:${d.id}`, d.id]);
  return [`penalty_charge_task:${amount}`];
}

// ================================================================ §20.5 negotiation approval (P-1 / P-2)
/** Who approves this negotiation draft: the author when the admin granted canApproveNegotiation and the project markup stays at or
 *  above target; otherwise the admin. Projection: the lowest option markup of the latest quote that contains this offer. */
export async function negotiationRouting(ctx: Ctx, offerId: string, authorId: string): Promise<{ selfApproverId: string | null; projectedMarkup: number | null; reason: string }> {
  const rules = await ctx.rules();
  const u = (await ctx.db.query('SELECT can_approve_negotiation FROM users WHERE id = $1', [authorId])).rows[0];
  const can = !!u?.can_approve_negotiation;
  const q = (await ctx.db.query(
    `SELECT q.id FROM quotes q JOIN quote_lines ql ON ql.quote_id = q.id JOIN supplier_offers o ON o.id = ql.offer_id
      WHERE o.service_item_id = (SELECT service_item_id FROM supplier_offers WHERE id = $1) AND q.status NOT IN ('superseded','rejected')
      ORDER BY q.version DESC LIMIT 1`, [offerId])).rows[0];
  let projected: number | null = null;
  if (q) {
    const r = (await ctx.db.query(
      `SELECT option_no, sum(unit_cost_base * quantity * GREATEST(COALESCE(nights, 1), 1)) AS cost, sum(unit_price_base * quantity * GREATEST(COALESCE(nights, 1), 1)) AS sale
         FROM quote_lines WHERE quote_id = $1 GROUP BY option_no`, [q.id])).rows;
    const m = r.map((x) => (Number(x.cost) > 0 ? Number(x.sale) / Number(x.cost) - 1 : null)).filter((x): x is number => x != null);
    if (m.length) projected = Math.min(...m);
  }
  const who = negotiationApprover({ authorCanApprove: can, projectedMarkup: projected, targetMarkup: rules.targetMarkup });
  const reason = !can ? 'Pazarlık onay yetkisi yok — yönetici onaylar.'
    : who === 'admin' ? `Proje markup'ı ${pct(projected ?? 0)} hedefin (${pct(rules.targetMarkup)}) altında — yönetici onaylar.`
      : 'Pazarlık onay yetkiniz var — kendiniz onaylarsınız.';
  return { selfApproverId: who === 'self' ? authorId : null, projectedMarkup: projected, reason };
}

/** Yearly volume argument for a negotiation draft (null when nothing to say). */
export async function volumeNoteFor(ctx: Ctx, supplierId: string): Promise<string | null> {
  const v = await supplierVolume(ctx, supplierId, new Date(ctx.now()).getUTCFullYear());
  return v.argument;
}

/** P-2: after N clean (unedited, approved) negotiation drafts the system SUGGESTS granting the authority — the admin decides. */
async function runNegotiationGrantSuggestions(ctx: Ctx): Promise<string[]> {
  const rules = await ctx.rules();
  const n = rules.negotiationGrantSuggestAfter;
  if (!(n > 0)) return [];
  const { rows } = await ctx.db.query(
    `SELECT r.created_by AS user_id, u.full_name, count(*)::int AS clean FROM negotiation_rounds r JOIN decisions d ON d.id = r.decision_id
       JOIN users u ON u.id = r.created_by
      WHERE d.status = 'approved' AND d.action = 'approve' AND NOT u.can_approve_negotiation AND u.active AND u.role <> 'admin'
        AND NOT EXISTS (SELECT 1 FROM decisions x WHERE x.kind = 'condition_risk' AND x.detail->>'type' = 'negotiation_grant' AND x.detail->>'userId' = r.created_by::text)
      GROUP BY r.created_by, u.full_name HAVING count(*) >= $1`, [n]);
  for (const r of rows) {
    await createDecision(ctx, {
      kind: 'condition_risk', badge: 'suggestion',
      summary: `${r.full_name}: ${r.clean} pazarlık taslağı düzeltmesiz onaylandı — pazarlık mesajlarını kendisi onaylayabilsin mi?`, titleKey: 'rules.negotiation_autonomy', titleParams: { name: r.full_name, clean: Number(r.clean) },
      detail: { type: 'negotiation_grant', impact: true, userId: r.user_id, cleanDrafts: r.clean },
      aiNote: 'Öneri: yetkiyi verirseniz kendi taslaklarını onaylar; proje markup\'ı hedefin altına inerse kart yine size gelir.',
      requiredRole: 'admin', entityType: 'user', entityId: r.user_id, primaryActionLabel: 'Yetkiyi ver',
    });
  }
  return rows.length ? [`negotiation_grant_suggestions:${rows.length}`] : [];
}

export async function setNegotiationAuthority(ctx: Ctx, userId: string, value: boolean, by: string | null): Promise<void> {
  await ctx.db.query(`UPDATE users SET can_approve_negotiation = $2, can_approve_negotiation_by = $3, can_approve_negotiation_at = $4 WHERE id = $1`,
    [userId, value, by, ctx.now()]);
}

// ================================================================ §20.5 / §22.2 RFQ reminder → fast-approval card (no autonomous send)
export const RFQ_REMINDER_TEMPLATE: Record<string, (v: { contact: string; code: string; item: string; sender: string; contractRef?: string | null }) => { subject: string; body: string }> = {
  tr: (v) => ({ subject: `Hatırlatma: ${v.code} fiyat talebi`, body: `Merhaba ${v.contact},\n\n${v.code} referanslı "${v.item}" fiyat talebimiz için yanıtınızı bekliyoruz.${v.contractRef ? ` ${v.contractRef}` : ''} Teklif formu bağlantısı ilk e-postamızdadır; dilerseniz bu e-postaya yanıt olarak da iletebilirsiniz.\n\nTeşekkürler,\n${v.sender}` }),
  en: (v) => ({ subject: `Reminder: ${v.code} request for quotation`, body: `Dear ${v.contact},\n\nWe are looking forward to your quotation for "${v.item}" (ref. ${v.code}). The offer form link is in our first e-mail; you may also simply reply to this e-mail.\n\nThank you,\n${v.sender}` }),
  ru: (v) => ({ subject: `Напоминание: запрос ${v.code}`, body: `Здравствуйте, ${v.contact}!\n\nНапоминаем о нашем запросе цены «${v.item}» (${v.code}). Ссылка на форму — в нашем первом письме; можно ответить и на это письмо.\n\nСпасибо,\n${v.sender}` }),
};

/** 24h after an RFQ without answer: a template draft from the RFQ sender's address + a one-tap card. Nothing is sent here. */
export async function rfqReminderCard(ctx: Ctx, rfqId: string, now: Date): Promise<string> {
  const r = (await ctx.db.query(
    `SELECT r.*, s.email, s.contact_name, s.name AS supplier_name, p.code, p.owner_id, si.description, u.full_name AS sender_name, u.id AS sender_id
       FROM rfqs r JOIN suppliers s ON s.id = r.supplier_id JOIN projects p ON p.id = r.project_id JOIN service_items si ON si.id = r.service_item_id
       LEFT JOIN users u ON u.id = COALESCE(r.sent_by, p.owner_id) WHERE r.id = $1 FOR UPDATE OF r`, [rfqId])).rows[0];
  if (!r) return 'skip';
  await ctx.db.query('UPDATE rfqs SET reminder_sent_at = $2 WHERE id = $1', [rfqId, now]);
  if (!r.email) return 'supplier_reminder_no_email';
  const code = await supplierRef(ctx, r.code, r.supplier_id);
  const tpl = (RFQ_REMINDER_TEMPLATE[r.language] ?? RFQ_REMINDER_TEMPLATE.tr)({ contact: r.contact_name ?? r.supplier_name, code, item: r.description, sender: r.sender_name ?? '' });
  const draft = await createDraft(ctx, {
    projectId: r.project_id, kind: 'rfq_reminder', to: r.email, subject: tpl.subject, body: tpl.body, language: r.language ?? 'tr',
    status: 'pending_approval', requiresApproval: true, fromUserId: r.sender_id ?? r.owner_id, aiGenerated: false, entityType: 'rfq', entityId: r.id,
  });
  await logAiAction(ctx, { actionType: 'supplier_rfq_reminder', projectId: r.project_id, entityType: 'rfq', entityId: r.id, result: { confidence: 1, model: 'template', data: { template: r.language, draftId: draft.id } } });
  await createDecision(ctx, {
    projectId: r.project_id, kind: 'outbound_message', badge: 'within_rules',
    summary: `${r.code}: ${r.supplier_name} 24 saattir yanıt vermedi — hatırlatma`, titleKey: 'rfq.reminder', titleParams: { code: String(r.code), supplier: String(r.supplier_name) },
    detail: { draftId: draft.id, rfqId: r.id, to: r.email, template: 'rfq_reminder' }, draft: { subject: draft.subject, body: draft.body },
    requiredRole: 'clerk_sales', entityType: 'message_draft', entityId: draft.id, primaryActionLabel: 'Hatırlatmayı gönder',
  });
  return 'supplier_reminder';
}

// ================================================================ §20.6 IBAN at payment request
/** Payment request to a supplier needs its bank details (409): IBAN countries → valid IBAN (SUPPLIER_IBAN_REQUIRED, as before);
 *  v0.5-C §20.11 other countries (US, CN, JP …) → SWIFT/BIC + account no + bank name/address + beneficiary
 *  (SUPPLIER_BANK_DETAILS_REQUIRED) — or a valid IBAN. */
export async function assertSupplierIban(ctx: Ctx, supplierId: string | null | undefined): Promise<void> {
  if (!supplierId) return;
  const s = (await ctx.db.query(
    'SELECT name, iban, country, swift_bic, bank_account_no, bank_name, bank_address, beneficiary_name FROM suppliers WHERE id = $1', [supplierId])).rows[0];
  if (!s) return;
  const b = supplierBankingCheck({ country: s.country, iban: s.iban, swiftBic: s.swift_bic, accountNumber: s.bank_account_no, bankName: s.bank_name, bankAddress: s.bank_address, beneficiaryName: s.beneficiary_name }, validateIban);
  if (b.paymentReady) return;
  if (b.scheme === 'iban') {
    const v = validateIban(s.iban);
    throw conflict(`${s.name}: ödeme talebi için tedarikçi kartında geçerli IBAN gerekli${s.iban ? ` (${v.reason})` : ''} — Tedarikçiler → ${s.name} → Banka bilgisi`,
      'SUPPLIER_IBAN_REQUIRED', { supplierId, missing: b.missing });
  }
  throw conflict(`${s.name} (${s.country}): yurt dışı ödeme için banka bilgisi eksik — ${b.missing.join(', ')}. Tedarikçiler → ${s.name} → Banka bilgisi`,
    'SUPPLIER_BANK_DETAILS_REQUIRED', { supplierId, missing: b.missing, scheme: b.scheme });
}

// ================================================================ §20.7 yearly volume
export async function supplierVolume(ctx: Ctx, supplierId: string, year: number): Promise<SupplierVolume> {
  const base = (await ctx.db.query('SELECT base_currency FROM tenants WHERE id = app_tenant_id()')).rows[0]?.base_currency ?? 'EUR';
  // accepted customer quotes of the year (event start), accepted option, lines of this supplier: room-nights + cost (turnover with us)
  const r = (await ctx.db.query(
    `SELECT COALESCE(sum(CASE WHEN ql.kind = 'accommodation' THEN ql.quantity * GREATEST(COALESCE(ql.nights, 1), 1) ELSE 0 END), 0) AS rn,
            COALESCE(sum(COALESCE(ql.unit_cost_eur, 0) * ql.quantity * GREATEST(COALESCE(ql.nights, 1), 1)), 0) AS turnover_eur
       FROM quotes q JOIN projects p ON p.id = q.project_id JOIN quote_lines ql ON ql.quote_id = q.id AND ql.option_no = q.accepted_option_no
      WHERE q.status = 'accepted' AND ql.supplier_id = $1 AND EXTRACT(YEAR FROM COALESCE(p.start_date, q.accepted_at::date)) = $2`, [supplierId, year])).rows[0];
  const t = (await ctx.db.query('SELECT * FROM supplier_volume_targets WHERE supplier_id = $1 AND year = $2', [supplierId, year])).rows[0];
  // turnover: EUR equivalents (deprecated *_eur columns stay filled) → agency base currency with the current table
  let turnover = Number(r.turnover_eur);
  if (base !== 'EUR') {
    const fx = await quoteMarketFx(ctx.db, 'EUR', localDate(ctx.now(), 'Europe/Istanbul'));
    turnover = turnover * (fx.rates[base] ?? 1);
  }
  const v: SupplierVolume = {
    supplierId, year, roomNights: Math.round(Number(r.rn)), turnover: round2(turnover), currency: base as SupplierVolume['currency'],
    targetRoomNights: t?.target_room_nights ?? null, targetTurnover: t?.target_turnover == null ? null : Number(t.target_turnover), argument: null,
  };
  v.argument = volumeArgument(v);
  return v;
}

export async function setVolumeTarget(ctx: Ctx, supplierId: string, input: { year: number; targetRoomNights?: number | null; targetTurnover?: number | null }): Promise<SupplierVolume> {
  const user = requireUser(ctx);
  if (!['admin', 'clerk_sales', 'clerk_ops'].includes(user.role)) throw forbidden('Hedefi satış / operasyon ekibi girer', 'FORBIDDEN');
  const base = (await ctx.db.query('SELECT base_currency FROM tenants WHERE id = app_tenant_id()')).rows[0]?.base_currency ?? 'EUR';
  await ctx.db.query(
    `INSERT INTO supplier_volume_targets (tenant_id, supplier_id, year, target_room_nights, target_turnover, currency, updated_by)
     VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6)
     ON CONFLICT (tenant_id, supplier_id, year) DO UPDATE SET target_room_nights = EXCLUDED.target_room_nights, target_turnover = EXCLUDED.target_turnover,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [supplierId, input.year, input.targetRoomNights ?? null, input.targetTurnover ?? null, base, user.id]);
  return supplierVolume(ctx, supplierId, input.year);
}

/** §20.7: "kontrat fiyatımız geçerli mi?" reference for an RFQ (null when no active contract rate covers the item). */
export async function contractRateReference(ctx: Ctx, supplierId: string, item: Row): Promise<string | null> {
  const date = item.date_from ? String(item.date_from).slice(0, 10) : null;
  if (!date) return null;
  const r = (await ctx.db.query(
    `SELECT price, currency, room_type, board FROM contract_rates WHERE supplier_id = $1 AND kind = $2 AND status = 'active' AND valid_from <= $3::date AND valid_to >= $3::date
      ORDER BY (room_type IS NOT NULL) DESC, valid_from DESC LIMIT 1`, [supplierId, item.kind, date])).rows[0];
  if (!r) return null;
  const what = [r.room_type, r.board].filter(Boolean).join(' / ');
  return `Kontrat fiyatımız: ${fmt(Number(r.price), r.currency)}${what ? ` (${what})` : ''} — bu tarihler için geçerli mi?`;
}

// ================================================================ §20.8 customer documents, PO, overdue
function mapCustomerDocument(r: Row, today: string, warnDays: number): CustomerDocument {
  const vu = r.valid_until ? String(r.valid_until).slice(0, 10) : null;
  return {
    id: r.id, customerId: r.customer_id, title: r.title, kind: r.kind, validUntil: vu, fileName: r.file_name ?? null, status: r.status,
    createdAt: new Date(r.created_at).toISOString(), expiry: documentExpiry(vu, today, warnDays),
  };
}

export async function listCustomerDocuments(ctx: Ctx, customerId: string): Promise<CustomerDocument[]> {
  const rules = await ctx.rules();
  const today = localDate(ctx.now(), rules.businessHours.timezone);
  const { rows } = await ctx.db.query(`SELECT * FROM customer_documents WHERE customer_id = $1 AND status = 'active' ORDER BY valid_until NULLS LAST, created_at`, [customerId]);
  return rows.map((r) => mapCustomerDocument(r, today, rules.customerDocumentWarningDays));
}

export async function addCustomerDocument(ctx: Ctx, customerId: string, input: { title: string; kind?: CustomerDocument['kind']; validUntil?: string | null; fileName?: string | null }): Promise<CustomerDocument> {
  const user = requireUser(ctx);
  if (user.role === 'field') throw forbidden('Saha rolü müşteri belgesi ekleyemez', 'FORBIDDEN');
  const c = (await ctx.db.query('SELECT id FROM customers WHERE id = $1', [customerId])).rows[0];
  if (!c) throw notFound('Müşteri');
  if (!input.title?.trim()) throw badRequest('Belge adı zorunlu', undefined, 'TITLE_REQUIRED');
  const rules = await ctx.rules();
  const r = (await ctx.db.query(
    `INSERT INTO customer_documents (tenant_id, customer_id, kind, title, valid_until, file_name, created_by) VALUES (app_tenant_id(), $1,$2,$3,$4,$5,$6) RETURNING *`,
    [customerId, input.kind ?? 'other', input.title.trim(), input.validUntil ?? null, input.fileName ?? null, user.id])).rows[0];
  return mapCustomerDocument(r, localDate(ctx.now(), rules.businessHours.timezone), rules.customerDocumentWarningDays);
}

export async function archiveCustomerDocument(ctx: Ctx, id: string): Promise<{ ok: true }> {
  requireUser(ctx);
  const u = await ctx.db.query(`UPDATE customer_documents SET status = 'archived' WHERE id = $1`, [id]);
  if (!u.rowCount) throw notFound('Belge');
  return { ok: true };
}

/** "PO zorunlu" customers: no customer invoice draft without the customer's PO number (409 PO_REQUIRED). */
export async function assertPoForInvoice(ctx: Ctx, projectId: string): Promise<void> {
  const r = (await ctx.db.query(
    `SELECT c.name, c.rules, (SELECT q.po_number FROM quotes q WHERE q.project_id = p.id AND q.status = 'accepted' ORDER BY q.version DESC LIMIT 1) AS po
       FROM projects p LEFT JOIN customers c ON c.id = p.customer_id WHERE p.id = $1`, [projectId])).rows[0];
  if (r?.rules?.poRequired && !String(r.po ?? '').trim()) {
    throw conflict(`${r.name}: PO zorunlu — müşterinin PO numarası girilmeden fatura taslağı oluşmaz (Teklif → PO / imzalı form)`, 'PO_REQUIRED', { projectId });
  }
}

/** Customer payment term → due date of a customer invoice when none was given. */
export async function customerTermDays(ctx: Ctx, projectId: string): Promise<number | null> {
  const r = (await ctx.db.query('SELECT c.rules FROM projects p JOIN customers c ON c.id = p.customer_id WHERE p.id = $1', [projectId])).rows[0];
  const d = Number(r?.rules?.paymentTermDays ?? 0);
  return d > 0 ? d : null;
}

// ================================================================ worker jobs
/** §20.2: daily TCMB bulletin after rule fxAutoImportAfter (local); weekend / holiday = no bulletin → last one stays in force. */
async function runFxAutoImport(ctx: Ctx, now: Date): Promise<string[]> {
  const rules = await ctx.rules();
  if (!rules.fxAutoImportEnabled) return [];
  const tz = rules.businessHours.timezone;
  const today = localDate(now, tz);
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  if (hm < rules.fxAutoImportAfter) return [];
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return [];
  const have = (await ctx.db.query(`SELECT 1 FROM fx_rates WHERE rate_type = 'tcmb_forex_selling' AND rate_date = $1::date LIMIT 1`, [today])).rowCount;
  if (have) return [];
  // one attempt per day (holiday 404 / network error must not retry every tick)
  const tried = (await ctx.db.query(`SELECT 1 FROM ai_actions WHERE action_type = 'calculation_normalization' AND input_summary->>'tcmbDate' = $1 LIMIT 1`, [today])).rowCount;
  if (tried) return [];
  const { importTcmbRates } = await import('./fx-rates.js');
  let result: string;
  try {
    const r = await importTcmbRates(ctx, { date: today });
    result = `fx_tcmb_imported:${r.date}:${r.inserted}`;
  } catch (e) {
    result = `fx_tcmb_skipped:${(e as { code?: string }).code ?? 'error'}`;
  }
  await logAiAction(ctx, { actionType: 'calculation_normalization', inputSummary: { tcmbDate: today, result }, result: { confidence: 1, model: 'tcmb', data: { result } } });
  return [result];
}

/** §20.2: agency carries the FX risk (customer pays in X, supplier in Y): today's rate > quote rate by the rule threshold →
 *  project profit recomputed + decision card (once per threshold step). */
async function runFxRiskAlerts(ctx: Ctx, now: Date): Promise<string[]> {
  const rules = await ctx.rules();
  if (!(rules.fxRiskAlertThreshold > 0)) return [];
  const { rows } = await ctx.db.query(
    `SELECT q.*, p.code, p.owner_id FROM quotes q JOIN projects p ON p.id = q.project_id
      WHERE q.status = 'accepted' AND p.outcome = 'won' AND p.closed_at IS NULL AND (p.end_date IS NULL OR p.end_date >= $1::date)
        AND q.fx_policy ? 'rateTable'`, [localDate(now, rules.businessHours.timezone)]);
  const out: string[] = [];
  for (const q of rows) {
    const base = q.base_currency ?? 'EUR';
    const lines = (await ctx.db.query('SELECT * FROM quote_lines WHERE quote_id = $1 AND option_no = $2', [q.id, q.accepted_option_no ?? 1])).rows;
    if (!lines.some((l) => l.cost_currency && l.cost_currency !== (l.part_currency ?? q.currency))) continue;
    const market = await quoteMarketFx(ctx.db, base, localDate(now, rules.businessHours.timezone));
    const res = fxRiskCheck({
      lines: lines.map((l) => {
        const m = Number(l.quantity) * Math.max(Number(l.nights ?? 1) || 1, 1);
        return { costCurrency: l.cost_currency, partCurrency: l.part_currency ?? q.currency, costBase: Number(l.unit_cost_base ?? l.unit_cost_eur) * m, saleBase: Number(l.unit_price_base ?? l.unit_price_eur) * m };
      }),
      rateThen: q.fx_policy.rateTable, rateNow: market.rates, baseCurrency: base, threshold: rules.fxRiskAlertThreshold,
    });
    if (!res.exceeded) continue;
    const step = Math.floor(res.worstMove / rules.fxRiskAlertThreshold);
    const prevStep = q.fx_risk_alerted_move == null ? 0 : Math.floor(Number(q.fx_risk_alerted_move) / rules.fxRiskAlertThreshold);
    if (step <= prevStep) continue;
    await ctx.db.query('UPDATE quotes SET fx_risk_alerted_move = $2 WHERE id = $1', [q.id, res.worstMove]);
    await createDecision(ctx, {
      projectId: q.project_id, kind: 'condition_risk', badge: 'critical', urgent: true,
      summary: `${q.code}: kur ${res.pair} teklif kurundan ${pct(res.worstMove)} yukarıda — proje kârı ${fmt(res.plannedProfit, base)} → ${fmt(res.currentProfit, base)}`, titleKey: 'fx.drift', titleParams: { code: String(q.code), pair: String(res.pair), move: Math.round(res.worstMove * 1000) / 10, planned: Number(res.plannedProfit), current: Number(res.currentProfit), currency: String(base) },
      detail: { type: 'fx_risk', impact: true, quoteId: q.id, ...res, threshold: rules.fxRiskAlertThreshold, rateSource: market.source, rateDate: market.date },
      aiNote: 'Kur riski acentada (müşteri sabit fiyatla ödüyor). Öneri: tedarikçi ödemesini öne çekmek / döviz almak — karar sizin.',
      requiredRole: 'admin', entityType: 'quote', entityId: q.id, primaryActionLabel: 'Gördüm',
    });
    out.push(`fx_risk:${q.id}`);
  }
  return out;
}

/** §20.8: customer documents expiring within rule days / expired → warning card (once per stage). */
async function runCustomerDocumentWarnings(ctx: Ctx, now: Date): Promise<string[]> {
  const rules = await ctx.rules();
  const today = localDate(now, rules.businessHours.timezone);
  const { rows } = await ctx.db.query(
    `SELECT d.*, c.name AS customer_name FROM customer_documents d JOIN customers c ON c.id = d.customer_id
      WHERE d.status = 'active' AND d.valid_until IS NOT NULL AND d.valid_until <= $1::date + $2::int`, [today, rules.customerDocumentWarningDays]);
  let n = 0;
  for (const d of rows) {
    const stage = documentExpiry(String(d.valid_until).slice(0, 10), today, rules.customerDocumentWarningDays);
    if (stage !== 'expired' && stage !== 'expiring') continue;
    if (d.warned_stage === stage || (d.warned_stage === 'expired' && stage === 'expiring')) continue;
    await ctx.db.query('UPDATE customer_documents SET warned_stage = $2 WHERE id = $1', [d.id, stage]);
    await createDecision(ctx, {
      kind: 'condition_risk', badge: stage === 'expired' ? 'critical' : 'suggestion',
      summary: `${d.customer_name}: "${d.title}" ${stage === 'expired' ? 'süresi doldu' : `${String(d.valid_until).slice(0, 10)} tarihinde doluyor`} — yenisini gönderin`, titleKey: 'quote.validity', titleParams: { customer: String(d.customer_name), title: String(d.title), stage: stage, date: String(d.valid_until).slice(0, 10) },
      detail: { type: 'customer_document_expiry', impact: true, customerId: d.customer_id, documentId: d.id, validUntil: String(d.valid_until).slice(0, 10) },
      requiredRole: 'clerk_sales', entityType: 'customer_document', entityId: d.id, primaryActionLabel: 'Gördüm',
    });
    n++;
  }
  return n ? [`customer_document_warnings:${n}`] : [];
}

export async function runV05RulesAJobs(ctx: Ctx, now: Date): Promise<string[]> {
  return [
    ...(await runFxAutoImport(ctx, now)),
    ...(await runFxRiskAlerts(ctx, now)),
    ...(await runCustomerDocumentWarnings(ctx, now)),
    ...(await runNegotiationGrantSuggestions(ctx)),
  ];
}

export const _test = { DAY };
