// PRD v0.5 §20 "kurallar A" — teklif para birimi / bölünmüş teklif, kur, ceza takvimi, markup rengi, tedarikçi akreditasyonu,
// kontrat fiyatı & yıllık hacim, kurumsal müşteri. Additive contract: every field here is optional on existing models.
import type { Currency } from './enums.js';
import type { ID, ISODate, QuoteFxPolicy } from './models.js';

// ---------------------------------------------------------------- §20.1 / §20.2 teklif para birimi + kur
/** Why the quote currency was chosen (§20.1 order). */
export type QuoteCurrencyReason = 'requested' | 'customer_preferred' | 'dominant_share' | 'split' | 'base_currency' | 'merged';
export interface QuoteCurrencySelection {
  mode: 'single' | 'split';
  reason: QuoteCurrencyReason;
  /** cost share per supplier cost currency over ALL options (fractions summing to 1) */
  shares: Record<string, number>;
  /** rule quoteCurrencyDominantShare at quote time */
  threshold: number;
  /** V5-Q3: the decision is made per option (each on its own cost shares) — one option may be single, another split */
  options?: QuoteOptionCurrencySelection[];
}
export interface QuoteOptionCurrencySelection {
  optionNo: number;
  mode: 'single' | 'split';
  reason: QuoteCurrencyReason;
  /** the option's (main) currency */
  currency: Currency;
  /** currencies the option is quoted in (one for single) */
  partCurrencies: Currency[];
  /** this option's own cost shares */
  shares: Record<string, number>;
}
/** One currency part of a split quote (single-currency quotes have no parts: quotes.currency is the only part). */
export interface QuotePart {
  partNo: number;
  currency: Currency;
  /** 1 <base> = fxRate <currency> (customer rate: TCMB döviz satış × (1+bank spread) × (1+buffer)); 1 when currency = base */
  fxRate: number;
  fxPolicy: QuoteFxPolicy;
}
/** Per-option, per-part customer amounts (customer currency of the part). */
export interface QuotePartTotals {
  currency: Currency;
  subtotal: number;
  vat: number;
  accommodationTax: number;
  grandTotal: number;
}
/** §20.2 +%3 kur payı ÖNERİSİ — shown to the salesperson; applying it is their choice, visible on the approval card. */
export interface FxBufferSuggestion {
  pct: number;
  reasons: ('currency_mismatch' | 'merged_split' | 'long_lead')[];
  /** human labels (plain Turkish) */
  labels: string[];
  applied: boolean;
}

// ---------------------------------------------------------------- §20.4 markup rengi
export type MarkupBand = 'green' | 'light_yellow' | 'yellow' | 'red';
export interface MarkupStatus {
  optionNo: number;
  /** project-total markup (Kâr ÷ Alış) of the option */
  markup: number;
  /** margin (Kâr ÷ Satış) — shown separately */
  margin: number;
  band: MarkupBand;
  target: number;
  belowTarget: boolean;
}

// ---------------------------------------------------------------- §20.3 ceza takvimi
export interface PenaltyTier {
  /** applies when the cancellation is at least this many days before the event start (largest matching tier wins) */
  minDaysBefore: number;
  /** penalty as fraction of the cancelled amount (0.5 = %50) */
  pct: number;
}
export interface PenaltySchedule {
  cancellation: PenaltyTier[];
  /** pax / room drop: first freePct of the contracted quantity is free; beyond that penaltyPct of the dropped value */
  attrition?: { freePct: number; penaltyPct: number } | null;
  note?: string | null;
}
/** none = no schedule · proposed = AI read it from free text (NOT used for calculation until verified) ·
 *  verified = team checked it · supplier_form = supplier entered it in the structured link form */
export type PenaltyScheduleStatus = 'none' | 'proposed' | 'verified' | 'supplier_form';
export interface PenaltyLine {
  supplierId: ID;
  supplierName: string;
  offerId: ID;
  description: string;
  /** cost basis in project base currency */
  baseAmount: number;
  status: PenaltyScheduleStatus;
  /** null when the schedule is missing / not verified (never computed from an unverified schedule) */
  penalty: number | null;
  rule: string | null;
}
export interface PenaltyEstimate {
  type: 'cancellation' | 'pax_drop';
  daysBefore: number | null;
  baseCurrency: Currency;
  lines: PenaltyLine[];
  /** computed supplier penalty only — V5-Q4: there is no suggested customer charge; the admin types that amount on the card */
  supplierPenaltyTotal: number;
  /** customer's quote carries no cancellation clause (customer rule) — admin decides what to do */
  customerHasNoCancellationClause: boolean;
  unverified: number;
}

// ---------------------------------------------------------------- §20.6 akreditasyon
export interface SupplierAccreditationFields {
  taxOffice?: string | null;
  taxNumber?: string | null;
  invoiceTitle?: string | null;
  invoiceAddress?: string | null;
  iban?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
}

// ---------------------------------------------------------------- §20.7 yıllık hacim
export interface SupplierVolume {
  supplierId: ID;
  year: number;
  roomNights: number;
  turnover: number;
  currency: Currency;
  targetRoomNights: number | null;
  targetTurnover: number | null;
  /** plain-Turkish negotiation argument ("Bu yıl sizinle 420 oda-gece …") */
  argument: string | null;
}

// ---------------------------------------------------------------- §20.8 kurumsal müşteri
export type CustomerComplianceRuleType = 'max_per_person' | 'forbidden_keyword' | 'note';
export interface CustomerComplianceRule {
  id: string;
  type: CustomerComplianceRuleType;
  /** max_per_person: amount per person (grand total incl. taxes ÷ pax) */
  amount?: number | null;
  currency?: Currency | null;
  /** forbidden_keyword: e.g. "refakatçi", "alkol" — matched in line descriptions / field extras */
  keyword?: string | null;
  text: string;
  /** (additive, v0.5-C) on field extras / operations: 'warn' (record + show) or 'block' (refuse). Absent → rule
   *  fieldExtraComplianceDefault (default 'warn'). Quotes are never blocked by compliance rules. */
  enforcement?: 'warn' | 'block' | null;
}
export interface CustomerDocument {
  id: ID;
  customerId: ID;
  title: string;
  kind: 'ethics' | 'nda' | 'tax_plate' | 'other';
  validUntil: ISODate | null;
  fileName: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  /** computed: expired / expiring (within customerDocumentWarningDays) / ok / no_expiry */
  expiry: 'expired' | 'expiring' | 'ok' | 'no_expiry';
}
export interface ComplianceViolation { ruleId: string; type: CustomerComplianceRuleType; message: string; optionNo?: number }

// HTTP (additive)
// POST /api/quotes/:id/merge-currency  body {currency, applyFxBufferSuggestion?} -> Quote   (§20.1 müşteri isteğiyle tek para birimi)
// PUT  /api/offers/:id/penalty-schedule body {schedule}       -> SupplierOffer (team verification → status 'verified')
// POST /api/offers/:id/penalty-schedule/extract               -> SupplierOffer (AI reads cancellation/attrition text → 'proposed')
// POST /api/projects/:id/penalty-estimate body {type, cancelDate?, newPax?, createCard?} -> PenaltyEstimate (+ admin card)
// GET  /api/suppliers/:id/volume?year=  · PUT /api/suppliers/:id/volume-target body {year, targetRoomNights?, targetTurnover?}
// GET  /api/customers/:id/documents · POST /api/customers/:id/documents · POST /api/customer-documents/:id/archive
