// PRD v0.5 §20 kurallar A — pure rules (docs/10 V5-xx domain rows)
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '@mice/shared';
import {
  attritionPenaltyAmount, cancellationPenaltyPct, chooseOptionCurrencies, chooseQuoteCurrency, costShares, linePartCurrency, documentExpiry, dueDateFromTerm, fxBufferSuggestionFor, fxRiskCheck,
  keywordViolations, markupBand, markupStatusOf, negotiationApprover, normalizePenaltySchedule, penaltyScheduleUsable, profitSummary,
  quoteComplianceViolations, resolveFxPolicy, supplierAccreditationGaps, validateCustomerPenaltyCharge, validateIban, volumeArgument,
} from '../src/index.js';

const R = DEFAULT_RULES;

describe('§20.4 markup colour bands (rules targetMarkup / markupBands)', () => {
  it('≥15 green · 10–15 light yellow · 5–10 yellow · <5 red', () => {
    expect(markupBand(0.15, R)).toBe('green');
    expect(markupBand(0.2, R)).toBe('green');
    expect(markupBand(0.1499, R)).toBe('light_yellow');
    expect(markupBand(0.1, R)).toBe('light_yellow');
    expect(markupBand(0.07, R)).toBe('yellow');
    expect(markupBand(0.05, R)).toBe('yellow');
    expect(markupBand(0.049, R)).toBe('red');
    expect(markupBand(-0.1, R)).toBe('red');
  });
  it('thresholds come from the rules', () => {
    expect(markupBand(0.12, { targetMarkup: 0.12, markupBands: { lightYellow: 0.08, yellow: 0.04 } })).toBe('green');
  });
  it('status uses project total markup (Kâr ÷ Alış) and keeps margin separate', () => {
    const s = markupStatusOf(1, profitSummary(1000, 1100), R);
    expect(s).toMatchObject({ markup: 0.1, band: 'light_yellow', belowTarget: true, target: 0.15 });
    expect(s.margin).toBeCloseTo(0.0909, 3);
  });
});

describe('V5-Q3 currency decision per option', () => {
  const opt = (optionNo: number, eur: number, tl: number) => ({ optionNo, lines: [{ costCurrency: 'EUR', cost: eur }, { costCurrency: 'TRY', cost: tl }] });
  it('each option evaluates its own shares: one single, one split (option 1 does not decide for the others)', () => {
    const plan = chooseOptionCurrencies({ baseCurrency: 'TRY', threshold: 0.6, options: [opt(1, 200, 800), opt(2, 500, 500)] });
    expect(plan.options[0]).toMatchObject({ mode: 'single', currency: 'TRY', reason: 'dominant_share', shares: { TRY: 0.8, EUR: 0.2 } });
    expect(plan.options[1]).toMatchObject({ mode: 'split', partCurrencies: ['EUR', 'TRY'], reason: 'split' });
    expect(plan).toMatchObject({ mode: 'split', reason: 'split', currency: 'TRY' }); // headline = largest share over all options
    expect([...plan.partCurrencies].sort()).toEqual(['EUR', 'TRY']);
    // reversed order: the split option first does not split the single one
    const rev = chooseOptionCurrencies({ baseCurrency: 'TRY', threshold: 0.6, options: [opt(1, 500, 500), opt(2, 200, 800)] });
    expect(rev.options.map((o) => o.mode)).toEqual(['split', 'single']);
    // two single options in different currencies
    const two = chooseOptionCurrencies({ baseCurrency: 'TRY', threshold: 0.6, options: [opt(1, 900, 100), opt(2, 100, 900)] });
    expect(two.options.map((o) => o.currency)).toEqual(['EUR', 'TRY']);
    expect(two.mode).toBe('single');
  });
  it('customer preference / request apply to every option (no split); line part currency follows the option', () => {
    const pref = chooseOptionCurrencies({ customerPreferred: 'eur', baseCurrency: 'TRY', threshold: 0.6, options: [opt(1, 200, 800), opt(2, 500, 500)] });
    expect(pref.options.every((o) => o.mode === 'single' && o.currency === 'EUR' && o.reason === 'customer_preferred')).toBe(true);
    expect(pref).toMatchObject({ currency: 'EUR', mode: 'single', reason: 'customer_preferred', partCurrencies: ['EUR'] });
    const split = { mode: 'split' as const, currency: 'EUR', partCurrencies: ['EUR', 'TRY'] };
    expect(linePartCurrency(split, 'TRY', 'TRY')).toBe('TRY');
    expect(linePartCurrency(split, 'TRY', null)).toBe('EUR');
    expect(linePartCurrency({ mode: 'single', currency: 'TRY', partCurrencies: ['TRY'] }, 'TRY', 'EUR')).toBeNull();
    expect(linePartCurrency({ mode: 'single', currency: 'EUR', partCurrencies: ['EUR'] }, 'TRY', 'TRY')).toBe('EUR');
  });
});

describe('§20.1 quote currency order', () => {
  const shares = costShares([{ costCurrency: 'EUR', cost: 700 }, { costCurrency: 'TRY', cost: 300 }, { costCurrency: null, cost: 50 }]);
  it('shares by cost currency', () => expect(shares).toEqual({ EUR: 0.7, TRY: 0.3 }));
  it('requested → customer preferred → ≥60% → split', () => {
    expect(chooseQuoteCurrency({ requested: 'usd', customerPreferred: 'TRY', shares, baseCurrency: 'TRY', threshold: 0.6 })).toMatchObject({ currency: 'USD', reason: 'requested', mode: 'single' });
    expect(chooseQuoteCurrency({ customerPreferred: 'TRY', shares, baseCurrency: 'TRY', threshold: 0.6 })).toMatchObject({ currency: 'TRY', reason: 'customer_preferred' });
    expect(chooseQuoteCurrency({ customerPreferred: null, shares, baseCurrency: 'TRY', threshold: 0.6 })).toMatchObject({ currency: 'EUR', reason: 'dominant_share', mode: 'single' });
    const split = chooseQuoteCurrency({ customerPreferred: null, shares: { EUR: 0.55, TRY: 0.45 }, baseCurrency: 'TRY', threshold: 0.6 });
    expect(split).toEqual({ mode: 'split', currency: 'EUR', partCurrencies: ['EUR', 'TRY'], reason: 'split' });
    expect(chooseQuoteCurrency({ shares: { EUR: 0.55, TRY: 0.45 }, baseCurrency: 'TRY', threshold: 0.6, splitMode: 'single' }).mode).toBe('single');
    expect(chooseQuoteCurrency({ shares: {}, baseCurrency: 'EUR', threshold: 0.6 })).toMatchObject({ currency: 'EUR', reason: 'base_currency' });
  });
});

describe('§20.2 bank spread + buffer suggestion', () => {
  it('customer rate = TCMB × (1 + spread) × (1 + buffer); spread 0 in base currency', () => {
    const p = resolveFxPolicy({ baseCurrency: 'EUR', quoteCurrency: 'TRY', marketRate: 40, bankSpreadPct: 0.01, bufferPct: 0.03 }, { rateSource: 'TCMB', rateDate: '2026-11-27', validUntil: '2026-12-10', rules: R });
    expect(p.policy.customerRate).toBeCloseTo(40 * 1.01 * 1.03, 6);
    expect(p.policy.bankSpreadPct).toBe(0.01);
    const same = resolveFxPolicy({ baseCurrency: 'EUR', quoteCurrency: 'EUR', marketRate: 1, bankSpreadPct: 0.01 }, { rateSource: 'x', rateDate: '2026-11-27', validUntil: '2026-12-10', rules: R });
    expect(same.policy.customerRate).toBe(1);
    expect(same.policy.bankSpreadPct).toBe(0);
  });
  it('suggests +3% for currency mismatch, merged split and > 90 days lead — never when the quote is in base currency', () => {
    const base = { baseCurrency: 'EUR', mergedFromSplit: false, eventStartDate: '2027-01-10', quoteDate: '2026-11-29', appliedBufferPct: 0, rules: R };
    expect(fxBufferSuggestionFor({ ...base, quoteCurrencies: ['EUR'], costCurrencies: ['TRY'] })).toBeNull();
    const s = fxBufferSuggestionFor({ ...base, quoteCurrencies: ['TRY'], costCurrencies: ['EUR'] })!;
    expect(s).toMatchObject({ pct: 0.03, reasons: ['currency_mismatch'], applied: false });
    expect(fxBufferSuggestionFor({ ...base, quoteCurrencies: ['TRY'], costCurrencies: ['TRY'], mergedFromSplit: true })!.reasons).toEqual(['merged_split']);
    expect(fxBufferSuggestionFor({ ...base, quoteCurrencies: ['TRY'], costCurrencies: ['TRY'], eventStartDate: '2027-03-15' })!.reasons).toEqual(['long_lead']);
    expect(fxBufferSuggestionFor({ ...base, quoteCurrencies: ['TRY'], costCurrencies: ['TRY'] })).toBeNull();
    expect(fxBufferSuggestionFor({ ...base, quoteCurrencies: ['TRY'], costCurrencies: ['EUR'], appliedBufferPct: 0.03 })!.applied).toBe(true);
  });
  it('FX risk: EUR cost sold in TRY — TRY weakens > 3% → exceeded, profit recomputed', () => {
    const r = fxRiskCheck({
      lines: [{ costCurrency: 'EUR', partCurrency: 'TRY', costBase: 1000, saleBase: 1150 }],
      rateThen: { TRY: 40 }, rateNow: { TRY: 42 }, baseCurrency: 'EUR', threshold: 0.03,
    });
    expect(r.exceeded).toBe(true);
    expect(r.worstMove).toBeCloseTo(0.05, 4);
    expect(r.plannedProfit).toBe(150);
    expect(r.currentProfit).toBeCloseTo(1150 * 40 / 42 - 1000, 1);
    expect(fxRiskCheck({ lines: [{ costCurrency: 'EUR', partCurrency: 'TRY', costBase: 1000, saleBase: 1150 }], rateThen: { TRY: 40 }, rateNow: { TRY: 41 }, baseCurrency: 'EUR', threshold: 0.03 }).exceeded).toBe(false);
    // same currency → no risk
    expect(fxRiskCheck({ lines: [{ costCurrency: 'TRY', partCurrency: 'TRY', costBase: 1000, saleBase: 1150 }], rateThen: { TRY: 40 }, rateNow: { TRY: 50 }, baseCurrency: 'EUR', threshold: 0.03 }).exceeded).toBe(false);
  });
});

describe('§20.3 penalty schedule', () => {
  const { schedule } = normalizePenaltySchedule({ cancellation: [{ minDaysBefore: 15, pct: 0.5 }, { minDaysBefore: 30, pct: 0 }, { minDaysBefore: 0, pct: 1 }], attrition: { freePct: 0.1, penaltyPct: 1 } });
  it('tiers by days before the event', () => {
    expect(schedule!.cancellation.map((t) => t.minDaysBefore)).toEqual([30, 15, 0]);
    expect(cancellationPenaltyPct(schedule!, 45).pct).toBe(0);
    expect(cancellationPenaltyPct(schedule!, 30).pct).toBe(0);
    expect(cancellationPenaltyPct(schedule!, 20).pct).toBe(0.5);
    expect(cancellationPenaltyPct(schedule!, 3).pct).toBe(1);
  });
  it('attrition: free share then penalty', () => {
    expect(attritionPenaltyAmount(schedule!, 100, 95, 10000).penalty).toBe(0);
    expect(attritionPenaltyAmount(schedule!, 100, 80, 10000).penalty).toBe(1000); // 20 dropped − 10 free = 10 → 10% of 10000
  });
  it('validation + only verified / supplier-form schedules are usable', () => {
    expect(normalizePenaltySchedule({ cancellation: [{ minDaysBefore: 10, pct: 1.5 }] }).errors).not.toHaveLength(0);
    expect(penaltyScheduleUsable('proposed')).toBe(false);
    expect(penaltyScheduleUsable('none')).toBe(false);
    expect(penaltyScheduleUsable('verified')).toBe(true);
    expect(penaltyScheduleUsable('supplier_form')).toBe(true);
  });
  it('V5-Q4 müşteriye yansıtma: öneri yok — tutar zorunlu, 0 yalnız gerekçeyle', () => {
    expect(validateCustomerPenaltyCharge(undefined)).toMatchObject({ ok: false, code: 'CHARGE_AMOUNT_REQUIRED' });
    expect(validateCustomerPenaltyCharge('  ')).toMatchObject({ ok: false, code: 'CHARGE_AMOUNT_REQUIRED' });
    expect(validateCustomerPenaltyCharge(-5)).toMatchObject({ ok: false, code: 'INVALID_AMOUNT' });
    expect(validateCustomerPenaltyCharge(0)).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(validateCustomerPenaltyCharge(0, 'İyi niyet — müşteri ilişkisi')).toEqual({ ok: true, amount: 0 });
    expect(validateCustomerPenaltyCharge('1250,555')).toEqual({ ok: true, amount: 1250.56 });
    expect(validateCustomerPenaltyCharge(2000)).toEqual({ ok: true, amount: 2000 });
  });
});

describe('§20.6 accreditation fields', () => {
  it('IBAN checksum (TR, 26 chars)', () => {
    expect(validateIban('TR33 0006 1005 1978 6457 8413 26').ok).toBe(true);
    expect(validateIban('TR330006100519786457841327').ok).toBe(false);
    expect(validateIban('TR3300061005197864578413').reason).toContain('26');
    expect(validateIban('DE89370400440532013000').ok).toBe(true);
    expect(validateIban('').ok).toBe(false);
  });
  it('missing fields are warnings', () => {
    const gaps = supplierAccreditationGaps({ taxOffice: 'Kadıköy', taxNumber: '1234567890', iban: 'TR000' });
    expect(gaps).toContain('Eksik: fatura unvanı');
    expect(gaps.some((g) => g.startsWith('IBAN geçersiz'))).toBe(true);
    expect(gaps).not.toContain('Eksik: vergi dairesi');
  });
});

describe('§20.7 / §20.8 / §20.5 helpers', () => {
  it('volume argument', () => {
    expect(volumeArgument({ year: 2026, roomNights: 420, turnover: 0, currency: 'EUR', targetRoomNights: 600 })).toBe('2026 yılında sizinle 420 oda-gece çalıştık (yıl hedefimiz 600 oda-gece).');
    expect(volumeArgument({ year: 2026, roomNights: 0, turnover: 0, currency: 'EUR' })).toBeNull();
  });
  it('document expiry + due date from payment term', () => {
    expect(documentExpiry('2026-12-10', '2026-11-29', 30)).toBe('expiring');
    expect(documentExpiry('2026-11-28', '2026-11-29', 30)).toBe('expired');
    expect(documentExpiry('2027-06-01', '2026-11-29', 30)).toBe('ok');
    expect(documentExpiry(null, '2026-11-29', 30)).toBe('no_expiry');
    expect(dueDateFromTerm('2026-11-29', 30)).toBe('2026-12-29');
    expect(dueDateFromTerm('2026-11-29', null)).toBeNull();
  });
  it('compliance rules: per-person limit, forbidden keyword (accent-insensitive), note', () => {
    const rules = [
      { id: 'r1', type: 'max_per_person' as const, amount: 500, currency: 'EUR' as const, text: 'Kişi başı 500 EUR' },
      { id: 'r2', type: 'forbidden_keyword' as const, keyword: 'refakatçi', text: 'Refakatçi yok' },
      { id: 'r3', type: 'note' as const, text: 'Hediye verilmez' },
    ];
    const v = quoteComplianceViolations({ rules, pax: 10, options: [{ optionNo: 1, grandTotalBase: 6000, lineTexts: ['Refakatci konaklaması'] }], toRuleCurrency: (a) => a });
    expect(v.map((x) => x.ruleId)).toEqual(['r1', 'r2', 'r3']);
    expect(keywordViolations('Alkol', rules)).toHaveLength(0);
  });
  it('P-1 negotiation approver', () => {
    expect(negotiationApprover({ authorCanApprove: false, projectedMarkup: 0.3, targetMarkup: 0.15 })).toBe('admin');
    expect(negotiationApprover({ authorCanApprove: true, projectedMarkup: null, targetMarkup: 0.15 })).toBe('self');
    expect(negotiationApprover({ authorCanApprove: true, projectedMarkup: 0.12, targetMarkup: 0.15 })).toBe('admin');
  });
});

describe('§20.6 × §20.11 foreign supplier accreditation', () => {
  it('a foreign supplier is not warned for VKN / tax office, but for its foreign tax id', () => {
    const g = supplierAccreditationGaps({ country: 'DE', iban: 'DE89370400440532013000' });
    expect(g).not.toContain('Eksik: vergi no');
    expect(g).not.toContain('Eksik: vergi dairesi');
    expect(g).toContain('Eksik: yabancı vergi no');
    expect(supplierAccreditationGaps({ country: 'DE', foreignTaxId: 'DE123' })).not.toContain('Eksik: yabancı vergi no');
  });
});
