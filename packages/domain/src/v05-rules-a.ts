// PRD v0.5 §20 "kurallar A" — pure rules (no I/O). Every threshold comes from the `rules` table (ana çatı 8).
import type {
  ComplianceViolation, CustomerComplianceRule, FxBufferSuggestion, MarkupBand, MarkupStatus, PenaltySchedule, PenaltyScheduleStatus,
  ProfitSummary, QuoteCurrencyReason, SupplierAccreditationFields, TenantRules,
} from '@mice/shared';
import { round2 } from './pricing.js';
import { supplierTaxIdRequirement } from './event-scope.js';
import { IBAN_LENGTHS, bankingSchemeFor, supplierBankingCheck } from './outbound.js';

const DAY = 86_400_000;
const pctTxt = (x: number) => `%${(Math.round(x * 1000) / 10).toString().replace('.', ',')}`;
/** Whole days from ISO date a to ISO date b (b − a). */
export function daysBetweenDates(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / DAY);
}

// ================================================================ §20.4 markup rengi (blok yok)
/** ≥ target green · ≥ lightYellow light yellow · ≥ yellow yellow · below red. */
export function markupBand(markup: number, rules: Pick<TenantRules, 'targetMarkup' | 'markupBands'>): MarkupBand {
  const m = Number.isFinite(markup) ? markup : 0;
  if (m >= rules.targetMarkup - 1e-9) return 'green';
  if (m >= rules.markupBands.lightYellow - 1e-9) return 'light_yellow';
  if (m >= rules.markupBands.yellow - 1e-9) return 'yellow';
  return 'red';
}
export const MARKUP_BAND_LABEL: Record<MarkupBand, string> = { green: 'yeşil', light_yellow: 'açık sarı', yellow: 'sarı', red: 'kırmızı' };

export function markupStatusOf(optionNo: number, totals: ProfitSummary, rules: Pick<TenantRules, 'targetMarkup' | 'markupBands'>): MarkupStatus {
  // rounded to 0.01 percentage point: cent-rounded unit prices must not turn an exact 15% into "below target"
  const markup = Math.round((totals.costEur > 0 ? totals.markup : totals.saleEur > 0 ? 1 : 0) * 10000) / 10000;
  const band = markupBand(markup, rules);
  return { optionNo, markup: Math.round(markup * 10000) / 10000, margin: Math.round((totals.margin || 0) * 10000) / 10000, band, target: rules.targetMarkup, belowTarget: band !== 'green' };
}
export function markupStatusMessage(s: MarkupStatus): string {
  return `Seçenek ${s.optionNo}: proje markup'ı ${pctTxt(s.markup)} (${MARKUP_BAND_LABEL[s.band]}) — hedef ${pctTxt(s.target)}${s.belowTarget ? ', gerekçe zorunlu' : ''}.`;
}

// ================================================================ §20.1 teklif para birimi
/** Cost share per supplier cost currency (amounts already in one common unit, e.g. base currency). */
export function costShares(lines: { costCurrency: string | null | undefined; cost: number }[]): Record<string, number> {
  const by = new Map<string, number>();
  let total = 0;
  for (const l of lines) {
    if (!l.costCurrency || !(l.cost > 0)) continue;
    by.set(l.costCurrency, (by.get(l.costCurrency) ?? 0) + l.cost);
    total += l.cost;
  }
  const out: Record<string, number> = {};
  if (total <= 0) return out;
  for (const [c, v] of [...by.entries()].sort((a, b) => b[1] - a[1])) out[c] = Math.round((v / total) * 10000) / 10000;
  return out;
}

export interface QuoteCurrencyChoice { mode: 'single' | 'split'; currency: string; partCurrencies: string[]; reason: QuoteCurrencyReason }
/**
 * §20.1 order: explicit request → customer preferred currency → currency with ≥ threshold of project cost → split into one part per
 * cost currency. No cost data → base currency. splitMode 'single' never splits (largest share wins).
 */
export function chooseQuoteCurrency(i: {
  requested?: string | null; customerPreferred?: string | null; shares: Record<string, number>; baseCurrency: string; threshold: number; splitMode?: 'auto' | 'single';
}): QuoteCurrencyChoice {
  if (i.requested) return { mode: 'single', currency: i.requested.toUpperCase(), partCurrencies: [i.requested.toUpperCase()], reason: 'requested' };
  if (i.customerPreferred) return { mode: 'single', currency: i.customerPreferred.toUpperCase(), partCurrencies: [i.customerPreferred.toUpperCase()], reason: 'customer_preferred' };
  const entries = Object.entries(i.shares).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return { mode: 'single', currency: i.baseCurrency, partCurrencies: [i.baseCurrency], reason: 'base_currency' };
  const [top, share] = entries[0];
  if (share >= i.threshold - 1e-9 || entries.length === 1 || i.splitMode === 'single') return { mode: 'single', currency: top, partCurrencies: [top], reason: 'dominant_share' };
  return { mode: 'split', currency: top, partCurrencies: entries.map(([c]) => c), reason: 'split' };
}

export interface OptionCurrencyChoice extends QuoteCurrencyChoice { optionNo: number; shares: Record<string, number> }
export interface QuoteCurrencyPlan {
  /** headline currency of the quote (quotes.currency): the largest cost share over ALL options (not "option 1 decides") */
  currency: string;
  /** 'split' when at least one option is split into currency parts */
  mode: 'single' | 'split';
  reason: QuoteCurrencyReason;
  /** every currency a customer amount is quoted in (union over the options, headline first) */
  partCurrencies: string[];
  options: OptionCurrencyChoice[];
}
/**
 * V5-Q3 (ürün sahibi kararı 05.12.2026): the §20.1 currency decision is made PER OPTION — each option evaluates its own cost
 * shares (request → customer preference → ≥ threshold → split), so one option may be single-currency while another is split.
 * `cost` amounts must be in one common unit (base currency).
 */
export function chooseOptionCurrencies(i: {
  requested?: string | null; customerPreferred?: string | null; baseCurrency: string; threshold: number; splitMode?: 'auto' | 'single';
  options: { optionNo: number; lines: { costCurrency: string | null | undefined; cost: number }[] }[];
}): QuoteCurrencyPlan {
  const options: OptionCurrencyChoice[] = i.options.map((o) => {
    const shares = costShares(o.lines);
    return { optionNo: o.optionNo, shares, ...chooseQuoteCurrency({ requested: i.requested, customerPreferred: i.customerPreferred, shares, baseCurrency: i.baseCurrency, threshold: i.threshold, splitMode: i.splitMode }) };
  });
  const overall = Object.keys(costShares(i.options.flatMap((o) => o.lines)));
  const used = [...new Set(options.flatMap((o) => o.partCurrencies))];
  const currency = options.every((o) => o.currency === options[0]?.currency) ? (options[0]?.currency ?? i.baseCurrency)
    : (overall.find((c) => used.includes(c)) ?? options[0]?.currency ?? i.baseCurrency);
  const partCurrencies = [currency, ...used.filter((c) => c !== currency).sort((a, b) => overall.indexOf(a) - overall.indexOf(b))];
  const mode: 'single' | 'split' = options.some((o) => o.mode === 'split') ? 'split' : 'single';
  const reasons = new Set(options.map((o) => o.reason));
  const reason: QuoteCurrencyReason = reasons.size === 1 ? options[0].reason : mode === 'split' ? 'split' : 'dominant_share';
  return { currency, mode, reason, partCurrencies, options };
}

/** Currency part of a quote line under an option's own choice: null = the quote's headline currency (no part needed). */
export function linePartCurrency(choice: Pick<QuoteCurrencyChoice, 'mode' | 'currency' | 'partCurrencies'>, quoteCurrency: string, costCurrency: string | null | undefined): string | null {
  if (choice.mode === 'split') return costCurrency && choice.partCurrencies.includes(costCurrency) ? costCurrency : choice.currency;
  return choice.currency === quoteCurrency ? null : choice.currency;
}

export const CURRENCY_REASON_LABEL: Record<QuoteCurrencyReason, string> = {
  requested: 'satışçı seçti', customer_preferred: 'müşteri kartındaki tercih', dominant_share: 'maliyetin çoğu bu para biriminde',
  split: 'maliyet iki para birimine bölünüyor — teklif parçalı', base_currency: 'ana para birimi', merged: 'müşteri isteğiyle tek para birimine birleştirildi',
};

// ================================================================ §20.2 +%3 kur payı önerisi
export function fxBufferSuggestionFor(i: {
  quoteCurrencies: string[]; costCurrencies: string[]; baseCurrency: string; mergedFromSplit: boolean; eventStartDate: string | null; quoteDate: string;
  appliedBufferPct: number; rules: Pick<TenantRules, 'quoteFxBufferSuggestion' | 'quoteFxBufferLeadDays'>;
}): FxBufferSuggestion | null {
  if (!(i.rules.quoteFxBufferSuggestion > 0)) return null;
  // a buffer only works on a converted price: at least one customer currency ≠ base currency
  if (!i.quoteCurrencies.some((c) => c !== i.baseCurrency)) return null;
  const reasons: FxBufferSuggestion['reasons'] = [];
  const labels: string[] = [];
  const mismatch = i.costCurrencies.some((c) => !i.quoteCurrencies.includes(c));
  if (mismatch) { reasons.push('currency_mismatch'); labels.push('teklif para birimi maliyet para biriminden farklı'); }
  if (i.mergedFromSplit) { reasons.push('merged_split'); labels.push('bölünmüş teklif tek para birimine birleştirildi'); }
  if (i.eventStartDate && daysBetweenDates(i.quoteDate, i.eventStartDate) > i.rules.quoteFxBufferLeadDays) {
    reasons.push('long_lead'); labels.push(`etkinlik ${i.rules.quoteFxBufferLeadDays} günden uzak`);
  }
  if (!reasons.length) return null;
  return { pct: i.rules.quoteFxBufferSuggestion, reasons, labels, applied: i.appliedBufferPct > 0 };
}

// ================================================================ §20.2 kur riski (acenta üstlendi)
/**
 * Agency carries the FX risk where the customer pays in X and the supplier is paid in Y ≠ X. rateThen / rateNow: 1 base = r[c].
 * Cost in Y gets more expensive in X by (X per Y now ÷ X per Y then − 1). Returns the worst move and the recomputed profit (base).
 */
export function fxRiskCheck(i: {
  lines: { costCurrency: string | null; partCurrency: string; costBase: number; saleBase: number }[];
  rateThen: Record<string, number>; rateNow: Record<string, number>; baseCurrency: string; threshold: number;
}): { exceeded: boolean; worstMove: number; pair: string | null; plannedProfit: number; currentProfit: number } {
  const r = (t: Record<string, number>, c: string) => (c === i.baseCurrency ? 1 : t[c]);
  let worst = 0; let pair: string | null = null;
  let plannedProfit = 0; let currentProfit = 0;
  for (const l of i.lines) {
    plannedProfit += l.saleBase - l.costBase;
    const x = l.partCurrency; const y = l.costCurrency ?? x;
    const xThen = r(i.rateThen, x); const yThen = r(i.rateThen, y); const xNow = r(i.rateNow, x); const yNow = r(i.rateNow, y);
    if (!xThen || !yThen || !xNow || !yNow) { currentProfit += l.saleBase - l.costBase; continue; }
    // amounts in the original currencies
    const saleX = l.saleBase * xThen; const costY = l.costBase * yThen;
    // today's base value
    currentProfit += saleX / xNow - costY / yNow;
    if (y !== x) {
      const move = (xNow / yNow) / (xThen / yThen) - 1; // X per Y now vs then
      if (move > worst) { worst = move; pair = `${y}/${x}`; }
    }
  }
  return { exceeded: i.threshold > 0 && worst > i.threshold + 1e-9, worstMove: Math.round(worst * 10000) / 10000, pair, plannedProfit: round2(plannedProfit), currentProfit: round2(currentProfit) };
}

// ================================================================ §20.3 ceza takvimi
/** Normalises a schedule: tiers sorted (largest minDaysBefore first), pct clamped to 0..1, duplicates removed. Returns errors. */
export function normalizePenaltySchedule(s: PenaltySchedule | null | undefined): { schedule: PenaltySchedule | null; errors: string[] } {
  if (!s) return { schedule: null, errors: [] };
  const errors: string[] = [];
  const tiers = (s.cancellation ?? []).map((t) => ({ minDaysBefore: Math.max(0, Math.round(Number(t.minDaysBefore))), pct: Number(t.pct) }));
  for (const t of tiers) {
    if (!Number.isFinite(t.minDaysBefore)) errors.push('Gün sayısı geçersiz');
    if (!Number.isFinite(t.pct) || t.pct < 0 || t.pct > 1) errors.push('Ceza oranı %0–%100 arasında olmalı');
  }
  const seen = new Set<number>();
  const cancellation = tiers.filter((t) => (seen.has(t.minDaysBefore) ? false : (seen.add(t.minDaysBefore), true))).sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  let attrition = s.attrition ?? null;
  if (attrition) {
    const freePct = Number(attrition.freePct); const penaltyPct = Number(attrition.penaltyPct);
    if (![freePct, penaltyPct].every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) errors.push('Attrition oranları %0–%100 arasında olmalı');
    attrition = { freePct, penaltyPct };
  }
  if (!cancellation.length && !attrition) errors.push('Takvim boş');
  return { schedule: { cancellation, attrition, note: s.note?.trim() || null }, errors };
}

/** Only a team-verified or supplier-entered (structured form) schedule may be used for calculation. */
export function penaltyScheduleUsable(status: PenaltyScheduleStatus | null | undefined): boolean {
  return status === 'verified' || status === 'supplier_form';
}

/** Cancellation penalty fraction for a cancellation `daysBefore` the event (largest tier whose minDaysBefore ≤ daysBefore). */
export function cancellationPenaltyPct(s: PenaltySchedule, daysBefore: number): { pct: number; rule: string } {
  const tiers = [...s.cancellation].sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  const t = tiers.find((x) => daysBefore >= x.minDaysBefore);
  if (!t) {
    // cancellation later than the last tier's lower bound (e.g. tiers start at 3 days, cancelled 1 day before) → strictest tier
    const strict = tiers[tiers.length - 1];
    return strict ? { pct: strict.pct, rule: `${strict.minDaysBefore}+ gün: ${pctTxt(strict.pct)} (en sıkı kademe)` } : { pct: 0, rule: 'kademe yok' };
  }
  return { pct: t.pct, rule: `${t.minDaysBefore}+ gün kala ${pctTxt(t.pct)}` };
}

/** Pax / room drop penalty: (dropped − free share of original) × unit value × penaltyPct. */
export function attritionPenaltyAmount(s: PenaltySchedule, originalQty: number, newQty: number, amount: number): { penalty: number; rule: string } {
  const a = s.attrition;
  if (!a || !(originalQty > 0) || newQty >= originalQty) return { penalty: 0, rule: a ? 'düşüş yok' : 'attrition kuralı yok' };
  const dropped = originalQty - Math.max(0, newQty);
  const free = originalQty * a.freePct;
  const chargeable = Math.max(0, dropped - free);
  return { penalty: round2((chargeable / originalQty) * amount * a.penaltyPct), rule: `%${Math.round(a.freePct * 100)} serbest, aşan kısma ${pctTxt(a.penaltyPct)}` };
}

/**
 * V5-Q4 (05.12.2026): no pass-through SUGGESTION — the system shows the supplier penalty only and the admin types the amount to
 * charge the customer. Required when approving; 0 is allowed with a written reason. Returns the rounded amount or an error.
 */
export function validateCustomerPenaltyCharge(amount: unknown, reason?: string | null):
  { ok: true; amount: number } | { ok: false; code: 'CHARGE_AMOUNT_REQUIRED' | 'INVALID_AMOUNT' | 'REASON_REQUIRED'; message: string } {
  if (amount === null || amount === undefined || (typeof amount === 'string' && !amount.trim())) {
    return { ok: false, code: 'CHARGE_AMOUNT_REQUIRED', message: 'Müşteriye yansıtılacak tutarı yazın (0 da olabilir)' };
  }
  const n = typeof amount === 'number' ? amount : Number(String(amount).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return { ok: false, code: 'INVALID_AMOUNT', message: 'Tutar geçersiz' };
  if (n === 0 && !(reason ?? '').trim()) return { ok: false, code: 'REASON_REQUIRED', message: 'Tutar 0 ise gerekçe zorunlu' };
  return { ok: true, amount: round2(n) };
}

// ================================================================ §20.6 akreditasyon alanları
/** IBAN check: ISO 13616 mod-97; TR IBANs are 26 characters. Spaces ignored. */
export function validateIban(raw: string | null | undefined): { ok: boolean; normalized: string | null; reason?: string } {
  if (!raw || !raw.trim()) return { ok: false, normalized: null, reason: 'IBAN boş' };
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return { ok: false, normalized: iban, reason: 'IBAN biçimi geçersiz' };
  if (iban.startsWith('TR') && iban.length !== 26) return { ok: false, normalized: iban, reason: 'TR IBAN 26 karakter olmalı' };
  // v0.5-C §20.11: every registry country has a fixed IBAN length (DE 22, GB 22, AE 23, FR 27 …)
  const len = IBAN_LENGTHS[iban.slice(0, 2)];
  if (len && iban.length !== len) return { ok: false, normalized: iban, reason: `${iban.slice(0, 2)} IBAN ${len} karakter olmalı` };
  if (!len) return { ok: false, normalized: iban, reason: `${iban.slice(0, 2)} ülkesinde IBAN kullanılmıyor — SWIFT/BIC + hesap no girin` };
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1 ? { ok: true, normalized: iban } : { ok: false, normalized: iban, reason: 'IBAN kontrol hanesi tutmuyor' };
}

const ACCREDITATION_FIELDS: { key: keyof SupplierAccreditationFields; label: string }[] = [
  { key: 'taxOffice', label: 'vergi dairesi' }, { key: 'taxNumber', label: 'vergi no' }, { key: 'invoiceTitle', label: 'fatura unvanı' },
  { key: 'invoiceAddress', label: 'fatura adresi' }, { key: 'iban', label: 'IBAN' }, { key: 'contactName', label: 'muhatap adı' },
  { key: 'contactPhone', label: 'muhatap telefonu' }, { key: 'contactEmail', label: 'muhatap e-postası' }, { key: 'signatoryName', label: 'imza yetkilisi' },
];
/** Missing accreditation fields — WARNING only (never blocks; IBAN is enforced separately at payment request). */
export function supplierAccreditationGaps(f: SupplierAccreditationFields & { country?: string | null; foreignTaxId?: string | null; swiftBic?: string | null; accountNumber?: string | null; bankName?: string | null; bankAddress?: string | null; beneficiaryName?: string | null }): string[] {
  // v0.5 §20.11 (rules B): a foreign supplier has no VKN / vergi dairesi — its foreign tax id is checked instead
  const foreign = supplierTaxIdRequirement(f.country) === 'foreign_tax_id';
  // v0.5-C: a supplier in a non-IBAN country (US, CN, JP …) is paid via SWIFT — its bank gaps replace "Eksik: IBAN"
  const swift = bankingSchemeFor(f.country) === 'swift';
  const out = ACCREDITATION_FIELDS.filter((x) => !(foreign && (x.key === 'taxNumber' || x.key === 'taxOffice')))
    .filter((x) => !(swift && x.key === 'iban'))
    .filter((x) => !String(f[x.key] ?? '').trim()).map((x) => `Eksik: ${x.label}`);
  if (foreign && !String(f.foreignTaxId ?? '').trim()) out.unshift('Eksik: yabancı vergi no');
  if (f.iban && !validateIban(f.iban).ok) out.push(`IBAN geçersiz (${validateIban(f.iban).reason})`);
  if (swift && !(f.iban && validateIban(f.iban).ok)) {
    const b = supplierBankingCheck({ country: f.country, iban: f.iban, swiftBic: f.swiftBic, accountNumber: f.accountNumber, bankName: f.bankName, bankAddress: f.bankAddress, beneficiaryName: f.beneficiaryName }, validateIban);
    out.push(...b.missing.map((m) => `Eksik: ${m}`));
  }
  return out;
}

// ================================================================ §20.7 yıllık hacim argümanı
export function volumeArgument(v: { year: number; roomNights: number; turnover: number; currency: string; targetRoomNights?: number | null }): string | null {
  if (!(v.roomNights > 0) && !(v.turnover > 0)) return null;
  const parts: string[] = [];
  if (v.roomNights > 0) parts.push(`${Math.round(v.roomNights)} oda-gece`);
  if (v.turnover > 0) parts.push(`${Math.round(v.turnover).toLocaleString('tr-TR')} ${v.currency} ciro`);
  const target = v.targetRoomNights && v.targetRoomNights > v.roomNights ? ` (yıl hedefimiz ${Math.round(v.targetRoomNights)} oda-gece)` : '';
  return `${v.year} yılında sizinle ${parts.join(' ve ')} çalıştık${target}.`;
}

// ================================================================ §20.8 kurumsal müşteri
export function documentExpiry(validUntil: string | null, today: string, warnDays: number): 'expired' | 'expiring' | 'ok' | 'no_expiry' {
  if (!validUntil) return 'no_expiry';
  const d = daysBetweenDates(today, validUntil);
  if (d < 0) return 'expired';
  if (d <= warnDays) return 'expiring';
  return 'ok';
}

export function dueDateFromTerm(issueDate: string, termDays: number | null | undefined): string | null {
  if (!(termDays && termDays > 0)) return null;
  return new Date(Date.parse(`${issueDate.slice(0, 10)}T00:00:00Z`) + termDays * DAY).toISOString().slice(0, 10);
}

const norm = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/[̀-ͯ]/g, '');
/** Forbidden keyword rules matched in a free text (line description, field extra). */
export function keywordViolations(text: string, rules: CustomerComplianceRule[] | undefined): ComplianceViolation[] {
  const t = norm(text);
  return (rules ?? []).filter((r) => r.type === 'forbidden_keyword' && r.keyword?.trim() && t.includes(norm(r.keyword.trim())))
    .map((r) => ({ ruleId: r.id, type: r.type, message: `Müşteri kuralı: "${r.keyword}" yasak — ${r.text}` }));
}

/**
 * Quote-time compliance warnings (never a block): per-person limit (grand total ÷ pax, converted with `toRuleCurrency`) and forbidden
 * keywords in line descriptions. 'note' rules are listed for visibility.
 */
export function quoteComplianceViolations(i: {
  rules: CustomerComplianceRule[] | undefined; pax: number | null;
  options: { optionNo: number; grandTotalBase: number; lineTexts: string[] }[];
  /** converts an amount in base currency to the rule's currency (null = not convertible) */
  toRuleCurrency: (amountBase: number, currency: string | null | undefined) => number | null;
}): ComplianceViolation[] {
  const out: ComplianceViolation[] = [];
  for (const r of i.rules ?? []) {
    if (r.type === 'max_per_person' && r.amount && r.amount > 0 && i.pax && i.pax > 0) {
      for (const o of i.options) {
        const v = i.toRuleCurrency(o.grandTotalBase, r.currency);
        if (v == null) continue;
        const per = v / i.pax;
        if (per > r.amount + 1e-6) out.push({ ruleId: r.id, type: r.type, optionNo: o.optionNo, message: `Seçenek ${o.optionNo}: kişi başı ${round2(per)} ${r.currency ?? ''} — müşteri limiti ${r.amount} ${r.currency ?? ''} (${r.text})`.replace(/\s+\(/, ' (') });
      }
    } else if (r.type === 'forbidden_keyword') {
      for (const o of i.options) {
        for (const txt of o.lineTexts) {
          for (const v of keywordViolations(txt, [r])) out.push({ ...v, optionNo: o.optionNo, message: `Seçenek ${o.optionNo}: "${txt}" — ${v.message}` });
        }
      }
    } else if (r.type === 'note' && r.text?.trim()) {
      out.push({ ruleId: r.id, type: r.type, message: `Müşteri kuralı (not): ${r.text.trim()}` });
    }
  }
  return out;
}

// ================================================================ §20.5 / P-1 pazarlık onayı
/** Holder of canApproveNegotiation approves own drafts — unless the result would bring project markup below target → admin. */
export function negotiationApprover(i: { authorCanApprove: boolean; projectedMarkup: number | null; targetMarkup: number }): 'self' | 'admin' {
  if (!i.authorCanApprove) return 'admin';
  if (i.projectedMarkup != null && i.projectedMarkup < i.targetMarkup - 1e-9) return 'admin';
  return 'self';
}
