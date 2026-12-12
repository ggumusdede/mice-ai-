// Entity shapes as exchanged over the API (camelCase JSON). The DB uses snake_case; the API layer maps.
// All monetary "Eur" fields are in the PROJECT'S BASE CURRENCY (v0.5 S-19, ana çatı 7: `baseCurrency`, EUR / TRY / USD; the
// legacy name "Eur" is kept for API compatibility — for projects created before v0.5 the base is EUR). Dates: ISO strings.
import type {
  AuthorityLevel, ContractStatus, Currency, DecisionAction, DecisionBadge, DecisionKind, DecisionStatus,
  DocumentKind, DocumentStatus, FinanceKind, InboundChannel, Language, OfferSource, PriceClass, ProjectOutcome,
  QuoteStatus, RfqStatus, Role, ServiceKind, SupplierStatus, TaskStatus, WorkflowStep, ActorType,
} from './enums.js';
import type { AiActionType } from './ai-authority.js';
import type { DeviceKeyAssertion } from './mobile.js';

export type ID = string; // uuid
export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string;

/** Value + AI confidence (0..1). Every AI-extracted field carries a confidence (§6, §7 Adım 0). */
export interface Extracted<T> {
  value: T | null;
  confidence: number;
  /** true when confidence < threshold → needs human verification */
  needsReview?: boolean;
  source?: string;
}

export interface User {
  id: ID;
  tenantId: ID;
  email: string;
  fullName: string;
  role: Role;
  authorityLevel: AuthorityLevel;
  /** for 'scoped': customers / event types the user may send quotes for without approval */
  authorityScope: { customerIds?: ID[]; eventTypes?: string[] };
  canSign: boolean;
  languages: Language[];
  active: boolean;
  /** (additive, PRD v0.5 §20.5 / P-2) admin granted: approves own negotiation drafts (unless project markup < target) */
  canApproveNegotiation?: boolean;
  /** (additive, pilot) invited but not accepted yet — inactive until the invite link is used */
  invitePending?: boolean;
  /** (additive, v0.6 L-1) UI language of this user — 'tr' (default) | 'en'; PUT /api/auth/language */
  uiLanguage?: 'tr' | 'en';
  /** (additive, v0.6 K-1) admin-granted "toplu veri erişimi" (contact / customer / supplier list export) valid until; null = none */
  bulkDataAccessUntil?: ISODateTime | null;
}

export interface Delegation {
  id: ID;
  tenantId: ID;
  adminId: ID;
  delegateId: ID;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
}

export interface Supplier {
  id: ID;
  tenantId: ID;
  name: string;
  kinds: ServiceKind[];
  city: string;
  district: string | null;
  lat: number | null;
  lng: number | null;
  capacityPax: number | null;
  roomCount: number | null;
  halls: { name: string; capacityTheatre?: number; capacityClassroom?: number; capacityBanquet?: number }[];
  status: SupplierStatus;
  segment: string | null; // 4*, 5*, boutique
  email: string | null;
  phone: string | null;
  contactName: string | null;
  commission: { rate?: number; vatIncluded?: boolean; billedSeparately?: boolean } | null;
  paymentTerms: string | null;
  /** 0..100 */
  performanceScore: number | null;
  avgResponseHours: number | null;
  accreditedBy: ID | null;
  accreditedAt: ISODateTime | null;
  /** VKN / TCKN — e-Fatura (UBL-TR) supplier matching (additive) */
  taxNumber?: string | null;
  // (additive, PRD v0.5 §20.6) accreditation fields — missing = warning only; IBAN mandatory at payment request
  taxOffice?: string | null;
  invoiceTitle?: string | null;
  invoiceAddress?: string | null;
  iban?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  /** computed: plain-Turkish list of missing accreditation fields */
  accreditationWarnings?: string[];
  // (additive, v0.5 §20.11 yurt dışı) residence + foreign bank details (IBAN countries: IBAN; others: SWIFT/BIC + account …)
  country?: string;
  foreignTaxId?: string | null;
  swiftBic?: string | null;
  bankAccountNumber?: string | null;
  bankName?: string | null;
  bankAddress?: string | null;
  beneficiaryName?: string | null;
  /** (additive, v0.6 K-1) true → email / phone / contactEmail / contactPhone are masked for this user ("Göster" reveals) */
  piiMasked?: boolean;
  /** (additive, v0.6 kayıt birleştirme) set when this supplier was merged into another one (hidden from lists / pickers by default) */
  mergedInto?: ID | null;
  mergedIntoName?: string | null;
  mergedAt?: ISODateTime | null;
}

export interface CustomerRules {
  /** §17.2 Kesin onay tanımı. Default for new customers: 'signed_or_po' */
  firmApproval: 'online' | 'signed_or_po';
  /** Kapora oranı (0 = yok) */
  depositRate: number;
  /** e.g. "no payment/cancellation clause in quotes" */
  omitPaymentCancellationClauses: boolean;
  specialClauses: string[];
  preferredLanguage: Language;
  /** null (v0.5 §20.1) = no preference → currency by cost share (≥ rule quoteCurrencyDominantShare) or a split quote */
  preferredCurrency: Currency | null;
  // (additive, PRD v0.5 §20.8 kurumsal müşteri)
  /** customer invoice draft needs the customer's PO number */
  poRequired?: boolean;
  /** payment term in days (30 / 60 / 90) → customer invoice due date, staged overdue reminders */
  paymentTermDays?: number | null;
  /** free-form compliance rules added by the salesperson (per-person limit, forbidden item, note) */
  complianceRules?: import('./v05a.js').CustomerComplianceRule[];
}

export interface Customer {
  id: ID;
  tenantId: ID;
  name: string;
  shortCode: string; // used in project code
  taxOffice: string | null;
  taxNumber: string | null;
  billingAddress: string | null;
  contacts: { name: string; email?: string; phone?: string; title?: string }[];
  rules: CustomerRules;
  /** (additive, v0.6) company card fields from the founding import (migration 030); e-mail / phone are encrypted at rest (K-1) */
  city?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  /** (additive, v0.6 K-1) true → e-mail / phone values (here and in `contacts`) are masked for this user; "Göster" reveals one record */
  piiMasked?: boolean;
  /** (additive, v0.6 kayıt birleştirme) set when this customer was merged into another one (hidden from lists / pickers by default) */
  mergedInto?: ID | null;
  mergedIntoName?: string | null;
  mergedAt?: ISODateTime | null;
}

export interface RequestExtraction {
  customerName: Extracted<string>;
  eventType: Extracted<string>;
  startDate: Extracted<ISODate>;
  endDate: Extracted<ISODate>;
  dateFlexibility: Extracted<string>;
  pax: Extracted<number>;
  roomsSgl: Extracted<number>;
  roomsDbl: Extracted<number>;
  city: Extracted<string>;
  district: Extracted<string>;
  hallLayout: Extracted<string>;
  fnb: Extracted<string>;
  technical: Extracted<string>;
  transfer: Extracted<string>;
  budget: Extracted<number>;
  budgetCurrency: Extracted<Currency>;
  decisionDate: Extracted<ISODate>;
  billingInfo: Extracted<string>;
  language: Language;
}

export interface Project {
  id: ID;
  tenantId: ID;
  code: string; // PRJ-####-MÜŞTERİ-TARİH-KİŞİ-TESİS
  seq: number;
  customerId: ID | null;
  customerName: string | null;
  title: string;
  eventType: string | null;
  startDate: ISODate | null;
  endDate: ISODate | null;
  dateFlexibility: string | null;
  pax: number | null;
  roomsSgl: number | null;
  roomsDbl: number | null;
  city: string | null;
  district: string | null;
  hallLayout: string | null;
  fnbNeeds: string | null;
  technicalNeeds: string | null;
  transferNeeds: string | null;
  budget: number | null;
  budgetCurrency: Currency | null;
  budgetSegment: string | null; // when no budget: 4*, 5*, butik
  decisionDate: ISODate | null;
  billingInfo: string | null;
  extraction: RequestExtraction | null;
  step: WorkflowStep;
  outcome: ProjectOutcome;
  lostReason: string | null;
  ownerId: ID | null;
  venueName: string | null;
  receivedAt: ISODateTime;
  quoteSentAt: ISODateTime | null;
  /** §17.10 */
  targetBusinessDays: number;
  targetOverrideReason: string | null;
  customerWaitMinutes: number;
  eventEndedAt: ISODateTime | null;
  closedAt: ISODateTime | null;
  createdAt: ISODateTime;
  /** (additive, v0.5 S-19) the agency's base currency when the project was created — fixed for the project's lifetime */
  baseCurrency?: Currency;
  /** §8 İlk veri yükü: imported past project (never in active lists / worker; feeds know-how and price history) */
  historical?: boolean;
  /** (additive, v0.5 §20.11) event country (ISO-2) and the event's local IANA time zone (project value or country default) */
  eventCountry?: string;
  eventTimezone?: string;
  /** (additive, v0.6 L-1) language of the customer-facing documents (quote PDF); null = follow the customer's preferred language */
  documentLanguage?: 'tr' | 'en' | null;
}

export interface InboundMessage {
  id: ID;
  tenantId: ID;
  projectId: ID | null;
  channel: InboundChannel;
  fromAddress: string | null;
  subject: string | null;
  body: string;
  receivedAt: ISODateTime;
}

export interface ServiceItem {
  id: ID;
  tenantId: ID;
  projectId: ID;
  kind: ServiceKind;
  description: string;
  dateFrom: ISODate | null;
  dateTo: ISODate | null;
  quantity: number; // pax, rooms, vehicles...
  unit: string; // 'room_night', 'pax_day', 'vehicle', 'lump_sum', ...
  nights: number | null;
  specs: Record<string, unknown>; // room type, board, layout, menu...
  selectedOfferId: ID | null;
  /** §17.4 Yalnız satış kalemi (acenta katma değer kalemi): alış 0, satış acenta belirler */
  valueAdd: boolean;
  status: 'open' | 'rfq' | 'offered' | 'selected' | 'confirmed' | 'cancelled';
}

export interface Rfq {
  id: ID;
  tenantId: ID;
  projectId: ID;
  serviceItemId: ID;
  supplierId: ID;
  status: RfqStatus;
  sentBy: ID | null;
  sentAt: ISODateTime | null;
  deadlineAt: ISODateTime | null;
  linkExpiresAt: ISODateTime | null;
  reminderSentAt: ISODateTime | null;
  callTaskCreatedAt: ISODateTime | null;
  overrideReason: string | null;
  /** only returned once on creation (plain token never stored) */
  supplierLink?: string;
}

export interface OfferLine {
  description: string;
  kind: ServiceKind;
  quantity: number;
  unit: string;
  nights?: number;
  unitPrice: number; // in offer currency, as quoted
  vatIncluded: boolean;
  vatRate: number;
  accommodationTaxIncluded?: boolean;
  roomType?: string;
  board?: string; // BB, HB, FB
}

export interface HiddenCost {
  type: 'guarantee' | 'attrition' | 'payment' | 'cancellation' | 'overtime' | 'other';
  description: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface SupplierOffer {
  id: ID;
  tenantId: ID;
  rfqId: ID | null;
  serviceItemId: ID;
  supplierId: ID;
  version: number;
  source: OfferSource;
  currency: Currency;
  lines: OfferLine[];
  optionUntil: ISODate | null;
  guaranteePax: number | null;
  attritionTerms: string | null;
  paymentTerms: string | null;
  /** e.g. supplier pre-payment percentage required */
  prepaymentRate: number | null;
  cancellationTerms: string | null;
  overtimeTerms: string | null;
  notes: string | null;
  /** AI reading confidence; null for structured form input */
  confidence: number | null;
  verifiedBy: ID | null;
  supersededBy: ID | null;
  negotiationRound: number;
  createdAt: ISODateTime;
  /** (additive, PRD v0.5 §20.3) structured cancellation / attrition schedule; only 'verified' / 'supplier_form' are used */
  penaltySchedule?: import('./v05a.js').PenaltySchedule | null;
  penaltyScheduleStatus?: import('./v05a.js').PenaltyScheduleStatus;
}

/** Output of domain normalization (§7 Adım 2) */
export interface NormalizedOffer {
  offerId: ID;
  supplierId: ID;
  totalNetExVatEur: number;
  accommodationTaxEur: number;
  vatEur: number;
  perPersonEur: number | null;
  perPersonPerDayEur: number | null;
  perRoomNightEur: number | null;
  fxRate: number;
  hiddenCosts: HiddenCost[];
  /** (additive, v0.5 S-19) currency of the *Eur amounts (project base currency; default EUR) */
  baseCurrency?: Currency;
}

export interface OfferEvaluation {
  offerId: ID;
  normalized: NormalizedOffer;
  priceClass: PriceClass;
  /** accommodation: (channel - net)/channel ; others: (median - price)/median */
  advantage: number | null;
  benchmark: { type: 'channel' | 'history_median' | 'contract' | 'none'; value: number | null; sampleSize?: number };
  suggestedMarkup: number | null;
  risks: string[];
  candidateSupplier: boolean;
  /** (additive, v0.5 S-03) agreed contract rate of the supplier for this item, as comparison anchor ("kontrat fiyatı") */
  contractBenchmark?: { contractRateId: ID; price: number; basis: 'room_night' | 'unit'; advantage: number | null; label: string } | null;
}

export interface QuoteLine {
  id?: ID;
  optionNo: number; // 1..3
  serviceItemId: ID;
  offerId: ID | null;
  description: string;
  kind: ServiceKind;
  quantity: number;
  unit: string;
  nights: number | null;
  unitCostEur: number;
  unitPriceEur: number;
  markup: number; // fraction
  vatRate: number;
  valueAdd: boolean;
  supplierOptionUntil: ISODate | null;
  /** (additive, v0.5 §20.1) supplier cost currency of the line (offer currency; null for value-add) */
  costCurrency?: Currency | null;
  /** (additive, v0.5 §20.1) customer currency part of a split quote (null / omitted = quote currency) */
  partCurrency?: Currency | null;
}

export interface ProfitSummary {
  costEur: number;
  saleEur: number;
  profitEur: number;
  /** Kâr ÷ Satış */
  margin: number;
  /** Kâr ÷ Alış */
  markup: number;
}

export interface QuoteOption {
  optionNo: number;
  title: string;
  lines: QuoteLine[];
  totals: ProfitSummary;
  vatEur: number;
  accommodationTaxEur: number;
  grandTotalCustomerCurrency: number;
  /** (additive, v0.5 S-07) FX buffer ("kur payı") in base currency: sale × buffer. Internal only — never on the customer view
   *  unless the rule showFxBufferToCustomer is on. 0 when quote currency = base currency. */
  fxBufferEur?: number;
  /** (additive, v0.5 §20.1) split quote: customer amounts per currency part (omitted for single-currency quotes) */
  parts?: import('./v05a.js').QuotePartTotals[];
  /** (additive, v0.5 §20.4) project-total markup colour */
  markupStatus?: import('./v05a.js').MarkupStatus;
}

/** v0.5 S-07 — mandatory quote FX policy ("kur politikası"). */
export interface QuoteFxPolicy {
  /** rate source + date the quote is priced with (e.g. 'TCMB döviz satış', '2026-11-20') */
  rateSource: string;
  rateDate: ISODate;
  /** prices are fixed until this date (FX validity) */
  validUntil: ISODate;
  /** buffer as fraction (0.02 = %2); 0 when quote currency = base currency */
  bufferPct: number;
  /** market rate (1 base = x quote currency) before the buffer */
  marketRate?: number;
  /** clause printed on the PDF (only when rule showFxClauseOnQuote) */
  clause?: string | null;
  /** (additive, v0.5 §20.2) fixed bank spread applied on top of the TCMB rate (0.01 = %1); 0 when currency = base */
  bankSpreadPct?: number;
  /** (additive, v0.5 §20.2) rate type of marketRate ('tcmb_forex_selling' or 'internal') */
  rateType?: string;
  /** (additive, v0.5 §20.2) 1 base = x per currency at quote time (FX-risk recomputation) */
  rateTable?: Record<string, number>;
}

export interface Quote {
  id: ID;
  tenantId: ID;
  projectId: ID;
  version: number;
  status: QuoteStatus;
  currency: Currency;
  fxRate: number; // 1 <baseCurrency> = fxRate currency (customer rate, buffer included); legacy rows: 1 EUR = fxRate
  fxSource: string;
  fxDate: ISODate;
  optionUntil: ISODate | null;
  options: QuoteOption[];
  appliedCustomerRules: string[];
  blockReasons: string[];
  requiresApproval: boolean;
  createdBy: ID | null;
  approvedBy: ID | null;
  sentAt: ISODateTime | null;
  openedAt: ISODateTime | null;
  acceptedOptionNo: number | null;
  acceptedAt: ISODateTime | null;
  marginOverrideReason: string | null;
  approvalLink?: string;
  /** (additive, v0.5) project base currency the option amounts are in */
  baseCurrency?: Currency;
  /** (additive, v0.5 S-07) quote FX policy */
  fxPolicy?: QuoteFxPolicy | null;
  /** (additive, v0.5 D-1) this revision changes an ACCEPTED quote: the customer must re-approve it (new link) */
  revisesAcceptedQuoteId?: ID | null;
  createdAt: ISODateTime;
  // (additive, ürün sahibi kararı Q8) customer's own purchasing number — distinct from our project code (never equal)
  poNumber?: string | null;
  acceptedByName?: string | null;
  firmApprovedAt?: ISODateTime | null;
  awaitingSignedForm?: boolean;
  // (additive, Q9) the revision that replaced this one (Rev.N+1); a sent revision stays read-only and visible
  supersededBy?: ID | null;
  // (additive, PRD v0.5 §20.1 / §20.2 / §20.4)
  /** split quote parts (omitted / empty = single-currency quote, behaves as before) */
  parts?: import('./v05a.js').QuotePart[];
  currencySelection?: import('./v05a.js').QuoteCurrencySelection | null;
  fxBufferSuggestion?: import('./v05a.js').FxBufferSuggestion | null;
  /** reason written by the salesperson when the project markup is below target (mandatory then) */
  markupReason?: string | null;
  /** customer compliance rule warnings (§20.8) */
  complianceWarnings?: import('./v05a.js').ComplianceViolation[];
}

/** Fields compared field-by-field in §7 Adım 5 */
export interface ContractFields {
  supplierName: string | null;
  customerName: string | null;
  billingInfo: string | null;
  startDate: ISODate | null;
  endDate: ISODate | null;
  pax: number | null;
  guaranteePax: number | null;
  rooms: { type: string; count: number; nights: number; unitPrice: number }[];
  menu: string | null;
  hall: string | null;
  unitPrices: { description: string; unitPrice: number; quantity: number }[];
  vatSeparated: boolean | null;
  accommodationTaxSeparated: boolean | null;
  currency: Currency | null;
  totalAmount: number | null;
  paymentTerms: string | null;
  prepaymentRate: number | null;
  cancellationTerms: string | null;
  attritionTerms: string | null;
  optionDate: ISODate | null;
}

export interface ContractDiffItem {
  field: string;
  label: string;
  contractValue: unknown;
  quoteValue: unknown;
  severity: 'error' | 'warning' | 'info';
  /** §17.4: value-add items are flagged, not counted as errors */
  kind: 'mismatch' | 'missing_in_contract' | 'missing_in_quote' | 'empty_field' | 'value_add' | 'date_inconsistency';
  message: string;
}

export interface Contract {
  id: ID;
  tenantId: ID;
  projectId: ID;
  supplierId: ID;
  serviceItemIds: ID[];
  version: number;
  template: 'agency' | 'supplier';
  status: ContractStatus;
  fields: ContractFields;
  extractionConfidence: number | null;
  diff: ContractDiffItem[];
  conditionRiskEur: number | null;
  conditionRiskNote: string | null;
  locked: boolean;
  signedAt: ISODateTime | null;
  signedBy: ID | null;
  amendmentOf: ID | null;
  createdAt: ISODateTime;
}

/** Structured form of the DB staleness reason (v0.6 L-2, additive): the web renders it in the UI language. `staleReason` keeps the Turkish DB text. */
export interface StaleReasonInfo {
  /** `changed` = "<entity> değişti: f1, f2"; `new` = a new row ("yeni kayıt"); `option_extended` = supplier option extended; `program` = programme edit */
  kind: 'changed' | 'new' | 'option_extended' | 'program';
  /** source entity type: quote, project, service_item, supplier_offer, contract, finance_entry, guest, field_extra, customer, program */
  entity: string;
  /** changed column names (DB identifiers) */
  fields: string[];
  /** option_extended: previous → new option date; program: 'session' | 'person' */
  from?: string;
  to?: string;
  part?: string;
}

export interface GeneratedDocument {
  id: ID;
  tenantId: ID;
  projectId: ID;
  kind: DocumentKind;
  version: number;
  status: DocumentStatus;
  staleReason: string | null;
  /** structured staleReason (additive) */
  staleInfo?: StaleReasonInfo | null;
  generatedAt: ISODateTime;
  /** structured content the document renders from */
  content: Record<string, unknown>;
  downloadUrl?: string;
}

export interface Task {
  id: ID;
  tenantId: ID;
  projectId: ID | null;
  assigneeId: ID | null;
  kind: string; // 'call_supplier', 'final_pax', 'rooming_list', 'menu_approval', 'tech_brief', 'transfer_list', 'payment_due', ...
  title: string;
  dueAt: ISODateTime | null;
  status: TaskStatus;
  source: 'ai' | 'rule' | 'user';
}

export interface Decision {
  id: ID;
  tenantId: ID;
  projectId: ID | null;
  projectCode: string | null;
  kind: DecisionKind;
  badge: DecisionBadge;
  /** tek satır özet */
  summary: string;
  /** v0.6 L-2 (additive): set when `summary` is built from a server template — the web renders `titleKey` + `titleParams` in the UI language; absent = free text */
  titleKey?: string;
  titleParams?: Record<string, string | number>;
  /** alt panel detay */
  detail: Record<string, unknown>;
  /** yapay zekâ notu */
  aiNote: string | null;
  /** e.g. "Face ID ile onayla", "Revizyon talebini gönder", "Akredite et" */
  primaryActionLabel: string;
  /** minimum role required to decide; admin always can; delegate per §17.1 */
  requiredRole: Role;
  requiresBiometric: boolean;
  urgent: boolean;
  entityType: string | null;
  entityId: ID | null;
  /** editable draft (message body, price, etc.) for the "Düzelt" action */
  draft: Record<string, unknown> | null;
  status: DecisionStatus;
  decidedBy: ID | null;
  decidedAt: ISODateTime | null;
  decidedDevice: string | null;
  viaDelegation: boolean;
  createdAt: ISODateTime;
  /** v0.5 S-01 / S-13 (additive): the person the card is routed to (on-call / escalation / busy-deputy); null = role-based */
  assignedTo?: ID | null;
  assignedToName?: string | null;
  /** 0 = first assignee; +1 per escalation step (nöbetçi → vekili → yönetici) */
  escalationLevel?: number;
  /** deadline-linked card (option expiry, ticket time limit, release date …) */
  deadlineAt?: ISODateTime | null;
  /** S-13: routed to the approver's deputy before the deadline (never auto-approved) */
  routedToDeputy?: boolean;
}

export interface DecisionInput {
  action: DecisionAction;
  /** edited draft for 'edit' (Düzelt). Edits are learning data (§16.4). */
  edits?: Record<string, unknown>;
  reason?: string;
  device?: string;
  /** WebAuthn assertion (Face ID) — required when decision.requiresBiometric. M-1 (additive): the store app signs the server
   *  challenge with a device-bound key that only the OS biometric prompt unlocks (`device_key`, see mobile.ts). */
  biometric?: { method: 'webauthn'; assertion: unknown } | { method: 'device_key'; assertion: DeviceKeyAssertion } | { method: 'dev' };
}

export interface FinanceEntry {
  id: ID;
  tenantId: ID;
  projectId: ID | null;
  serviceItemId: ID | null;
  supplierId: ID | null;
  kind: FinanceKind;
  amount: number;
  currency: Currency;
  amountEur: number;
  /** (additive, v0.5 S-19) currency of amountEur (project base currency; agency base for entries without project) */
  baseCurrency?: Currency;
  dueDate: ISODate | null;
  status: 'open' | 'pending_approval' | 'approved' | 'paid' | 'matched' | 'cancelled';
  reference: string | null;
  invoiceNo: string | null;
  meta: Record<string, unknown>;
  createdAt: ISODateTime;
  /** (additive) actual-rate evidence (Q5): rate the document / payment was made at; null fields = not proven */
  fxEvidence?: {
    actualFxRate: number | null; eurTryRate: number | null; rateSource: string | null; valueDate: ISODate | null;
    paid: { amount: number | null; currency: Currency | null; fxRate: number | null; eurTryRate: number | null; rateSource: string | null } | null;
  };
}

export interface BankTransaction {
  id: ID;
  tenantId: ID;
  bookedAt: ISODate;
  amount: number; // negative = outgoing
  currency: Currency;
  description: string;
  counterparty: string | null;
  matchedEntryId: ID | null;
  matchConfidence: number | null;
  status: 'unmatched' | 'suggested' | 'matched' | 'ignored';
  payerUserId: ID | null;
  /** (additive, Q5) actual rate of the line: derived from the matched amounts or carried from the invoice; null = not proven */
  fxRate?: number | null;
  eurTryRate?: number | null;
  rateSource?: string | null;
}

export interface FieldExtra {
  id: ID;
  projectId: ID;
  description: string;
  amountTry: number;
  enteredBy: ID;
  needsAdminApproval: boolean;
  customerApprovedAt: ISODateTime | null;
  customerApproverName: string | null;
  reflectedToCustomer: boolean | null;
  notReflectedReason: string | null;
  createdAt: ISODateTime;
  /** (additive, v0.5 §20.8) customer compliance rule warnings at entry (per-person limit, forbidden item) — never a block
   *  unless the rule says 'block' */
  complianceWarnings?: import('./v05a.js').ComplianceViolation[];
}

export interface Guest {
  id: ID;
  projectId: ID;
  fullName: string; // decrypted only for authorized roles
  email: string | null;
  phone: string | null;
  roomType: string | null;
  arrival: ISODate | null;
  departure: ISODate | null;
  consentReuse: boolean;
  consentAt: ISODateTime | null;
  consentWithdrawnAt: ISODateTime | null;
  anonymizedAt: ISODateTime | null;
  retentionUntil: ISODate | null;
}

export interface ChecklistQuestion {
  id: ID;
  tenantId: ID;
  eventType: string | null; // null = all event types
  question: string;
  field: string | null;
  status: 'active' | 'suggested' | 'rejected';
  source: 'seed' | 'ai' | 'closing' | 'user';
}

export interface AutomationCounter {
  actionType: AiActionType;
  mode: 'approval' | 'auto';
  consecutiveClean: number;
  threshold: number;
  sampleRate: number;
  promotedAt: ISODateTime | null;
  demotedAt: ISODateTime | null;
  totalAuto: number;
  totalSampled: number;
  sampleErrors: number;
}

export interface AuditEntry {
  id: string;
  tenantId: ID;
  actorType: ActorType;
  actorId: string | null;
  entity: string;
  entityId: string | null;
  action: string;
  before: unknown;
  after: unknown;
  device: string | null;
  at: ISODateTime;
}

export interface MessageDraft {
  id: ID;
  tenantId: ID;
  projectId: ID | null;
  kind: 'missing_info' | 'rfq' | 'rfq_reminder' | 'negotiation' | 'quote_cover' | 'quote_followup' | 'option_extension' | 'revision_request' | 'supplier_confirmation' | 'daily_summary' | 'other'
    /** v0.5 S-01 hazır şablon / tahsilat hatırlatması (additive) */
    | 'quick_template' | 'collection_reminder';
  channel: 'email' | 'whatsapp' | 'sms';
  to: string | null;
  subject: string | null;
  body: string;
  language: Language;
  status: 'draft' | 'pending_approval' | 'approved' | 'sent' | 'discarded';
  fromUserId: ID | null;
  aiGenerated: boolean;
  createdAt: ISODateTime;
}

/** "Gelen kutusu": an inbound e-mail / WhatsApp message linked to a project (GET /api/projects/:id/inbound-messages, additive). */
export interface InboundMessageSummary {
  id: ID;
  channel: string;
  /** webhook | postmark | mailgun | mime | imap | whatsapp | manual */
  source: string;
  fromAddress: string | null;
  senderName: string | null;
  subject: string | null;
  preview: string;
  receivedAt: ISODateTime | null;
  /** new_request | supplier_reply | supplier_message | customer_reply | customer_revision | customer_acceptance | project_reply | extra_approval | auto_reply | unlinked | rejected */
  kind: string | null;
  linkMethod: string | null;
  status: string;
  note: string | null;
  supplierId: ID | null;
  supplierName: string | null;
  rfqId: ID | null;
  offerId: ID | null;
  offerVersion: number | null;
  serviceItemId: ID | null;
  taskId: ID | null;
  intakeProjectId: ID | null;
  fieldExtraId: ID | null;
  attachments: { filename: string; size: number; accepted: boolean; reason?: string; usedFor?: string }[];
}

// ---------- Evidence-based realized FX (§7 Adım 7–8; ürün sahibi kararı Q5) ----------
/** A project money movement with the ACTUAL rate used (never today's rate). Rates: 1 EUR = x <currency>; 1 EUR = x TRY. */
export type FxMovementType = 'customer_invoice' | 'supplier_invoice' | 'collection' | 'payment';
export type FxRateSource =
  | 'currency' // EUR movement: EUR value exact
  | 'efatura' // UBL PricingExchangeRate
  | 'invoice' // rate printed on / entered from the invoice
  | 'bank_derived' // bank line amount ÷ matched invoice amount
  | 'payment_record' // rate / TL amount entered when marking paid
  | 'payment_derived' // paid amount ÷ settled entry amount
  | 'import' // historical movement from the initial import
  | 'tcmb' // EUR paid / collected without conversion: TCMB rate of the value date (rule fxRateTypeForReporting)
  | 'manual'
  | 'missing';
export interface FxMovement {
  id: ID;
  type: FxMovementType;
  date: ISODate | null;
  /** positive amount in the original currency */
  amount: number;
  currency: Currency;
  /** 1 EUR = eurRate <currency> at this movement (EUR → 1; TRY → eurTryRate). null = unknown */
  eurRate?: number | null;
  /** 1 EUR = eurTryRate TRY at this movement. null = unknown */
  eurTryRate?: number | null;
  /** (additive, v0.5 S-19) 1 EUR = eurBaseRate <project base currency> at this movement, for a base other than EUR/TRY (USD).
   *  Filled from the movement itself (USD movement) or the dated table; null = unknown */
  eurBaseRate?: number | null;
  rateSource: FxRateSource;
  /** cash movement: the invoice (movement id) it settles */
  settles?: ID | null;
  label?: string | null;
  /** human-readable provenance of the rate, e.g. "TCMB 2026-03-06 döviz alış" or "banka" */
  rateNote?: string | null;
}
export interface FxEvidence {
  movementId: ID; type: FxMovementType; date: ISODate | null; amount: number; currency: Currency;
  eurRate: number | null; eurTryRate: number | null; rateSource: FxRateSource; rateNote: string | null; label: string | null; settles: ID | null;
  /** full movement value at its own actual rate (null = rate unknown — "bilmiyorum") */
  eur: number | null; try: number | null;
  /** part of the movement counted in the totals (invoice: the part not yet replaced by cash; cash: whole) */
  countedEur: number | null; countedTry: number | null;
  /** 'settled' = invoice fully replaced by its cash; 'open' = (partly) unsettled invoice; 'cash' = settles an invoice; 'unbilled' = cash without invoice */
  usage: 'settled' | 'open' | 'cash' | 'unbilled' | 'partly_unbilled';
}
export type RealizedFxReasonCode = 'no_movements' | 'rate_missing' | 'no_revenue' | 'no_cost' | 'unsettled_invoices' | 'unbilled_cash' | 'no_fx_evidence';
export interface RealizedFx {
  /** none = no money movement yet ("henüz gerçekleşen hareket yok"); partial = see reasons; complete = invoiced, settled, every rate proven */
  status: 'none' | 'partial' | 'complete';
  revenue: { eur: number | null; try: number | null };
  cost: { eur: number | null; try: number | null };
  profit: { eur: number | null; try: number | null };
  /** Kâr ÷ Satış — null when a side has no movement */
  margin: { eur: number | null; try: number | null };
  /** Kâr ÷ Alış — null when a side has no movement */
  markup: { eur: number | null; try: number | null };
  /** weighted average EUR/TRY of customer collections / supplier payments / every counted movement */
  avgCollectionRate: number | null;
  avgPaymentRate: number | null;
  projectAvgRate: number | null;
  /** EUR/TRY of the accepted quote (fx_date) */
  quoteRate: number | null;
  /** profit at actual rates − profit at quote-time rates (+ = kur kazancı, − = kur kaybı) */
  fxGainLoss: { eur: number | null; try: number | null };
  /** TRY effect of paying on a different day / rate than collecting: cost EUR × avg collection rate − cost TRY (+ = kazanç) */
  collectionVsPaymentFx: { try: number | null };
  evidence: FxEvidence[];
  missingRates: { movementId: ID; type: FxMovementType; currency: Currency; need: ('EUR' | 'TRY')[] }[];
  reasons: { code: RealizedFxReasonCode; message: string }[];
  /** (additive, v0.5 S-19) realized figures in the project's base currency (EUR → = eur, TRY → = try, USD → each movement at its
   *  own proven EUR/USD rate; null when a needed rate is missing — never guessed) */
  base?: { currency: Currency; revenue: number | null; cost: number | null; profit: number | null; margin: number | null; markup: number | null; fxGainLoss: number | null; missing: number };
}

/** TCMB rate types (gösterge niteliğinde; tenant rule `fxRateTypeForReporting`). */
export type FxRateType = 'tcmb_forex_buying' | 'tcmb_forex_selling' | 'tcmb_banknote_buying' | 'tcmb_banknote_selling';
export interface FxRate { id: ID; currency: Currency; rate: number; rateType: FxRateType | null; source: string; rateDate: ISODate; createdAt: ISODateTime }

// ============================================================ v0.5-A — para ve tedarik çekirdeği
/** S-19: agency settings owned by the admin (base currency changes go through a Face ID decision). */
export interface TenantSettings {
  baseCurrency: Currency;
  /** open base-currency change decision, if any */
  pendingBaseCurrency?: { currency: Currency; decisionId: ID } | null;
  /** FX rates (1 EUR = x) used for agency-level conversions, with source */
  fx?: { source: string; date: ISODate } | null;
}

/** S-03 / K-11: yearly / seasonal agreed supplier price ("kontrat fiyatı"). */
export interface ContractRate {
  id: ID;
  supplierId: ID;
  supplierName?: string | null;
  kind: ServiceKind;
  roomType: string | null;
  board: string | null;
  unit: string;
  validFrom: ISODate;
  validTo: ISODate;
  price: number;
  currency: Currency;
  /** VAT included in price? (normalized ex VAT for comparisons) */
  vatIncluded: boolean;
  conditions: string | null;
  status: 'active' | 'archived';
  createdAt: ISODateTime;
}

/** S-03 / K-12: allotment (group block) with release and attrition terms. */
export interface AllotmentBlock {
  id: ID;
  projectId: ID | null;
  serviceItemId: ID | null;
  supplierId: ID;
  supplierName?: string | null;
  roomType: string | null;
  dateFrom: ISODate; // first night
  dateTo: ISODate; // last night
  roomsPerNight: number;
  ratePerRoomNight: number;
  currency: Currency;
  /** rooms not picked up may be released free of charge until this date */
  releaseDate: ISODate | null;
  /** tolerated shortfall after release (0.1 = %10) */
  attritionPct: number;
  /** share of the room-night rate charged for each room-night below the tolerance (1 = full rate) */
  penaltyPct: number;
  penaltyTerms: string | null;
  /** rooms released so far (per night) */
  releasedRooms: number;
  /** picked-up rooms per night (nameless count) */
  pickup: { date: ISODate; rooms: number }[];
  status: 'active' | 'released' | 'closed';
  createdAt: ISODateTime;
  /** computed */
  summary?: AllotmentSummary;
}
export interface AllotmentSummary {
  contractedRoomNights: number;
  pickedUpRoomNights: number;
  pickupPct: number;
  daysToRelease: number | null;
  /** rooms per night that can still be released free of charge (before the release date) */
  releasableRooms: number;
  /** estimated attrition penalty if the current pickup stays as is (in block currency) */
  penaltyIfHold: number;
  /** estimated penalty if the releasable rooms are released now */
  penaltyIfRelease: number;
  stage: 'before_release' | 'release_window' | 'after_release';
}

/** S-03 / K-13: supplier option (1st / 2nd option) on an offer, with extension history. */
export interface SupplierOption {
  id: ID;
  projectId: ID;
  serviceItemId: ID;
  supplierId: ID;
  supplierName?: string | null;
  offerId: ID | null;
  rank: 1 | 2;
  optionUntil: ISODate;
  status: 'active' | 'extension_requested' | 'released' | 'confirmed' | 'expired';
  extensions: { from: ISODate; to: ISODate; at: ISODateTime; by: ID | null }[];
  note: string | null;
  createdAt: ISODateTime;
}
