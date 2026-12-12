// PRD v0.5 kalan kod işleri ("v0.5-C") — additive contract:
//   §20.11 yurt dışı Faz 1 kalanı: yabancı tedarikçi banka bilgisi (IBAN / SWIFT), etkinlik yerel saati, yabancı belge okuma;
//   docs/12 plan 5: haftalık "kapora önce istisnaları" ekranı; §20.8 müşteri uyum kuralları → saha ekstraları.
// Rules are merged into TenantRules (rules.ts) so every threshold lives in the `rules` table (ana çatı 8).
import type { Currency } from './enums.js';
import type { ID, ISODate, ISODateTime } from './models.js';

// ================================================================== rules (DEFAULT_RULES part C)
export interface V05CRules {
  /** §20.8: a customer compliance rule without its own `enforcement` uses this on field extras / operations.
   *  'warn' (default, temkinli) = the extra is recorded and the warning is shown; 'block' = the extra is refused. */
  fieldExtraComplianceDefault: 'warn' | 'block';
  /** §20.11: for events whose local time zone differs from the agency's, show the agency time next to the event time. */
  showAgencyTimeForForeignEvents: boolean;
}

export const V05C_DEFAULT_RULES: V05CRules = {
  fieldExtraComplianceDefault: 'warn',
  showAgencyTimeForForeignEvents: true,
};

// ================================================================== §20.11 yabancı tedarikçi banka bilgisi
/** IBAN countries pay to an IBAN; every other country needs SWIFT/BIC + account number + bank name/address + beneficiary. */
export type BankingScheme = 'iban' | 'swift';

export interface SupplierBanking {
  /** supplier residence (ISO-2) — decides the scheme */
  country: string;
  scheme: BankingScheme;
  iban: string | null;
  swiftBic: string | null;
  accountNumber: string | null;
  bankName: string | null;
  bankAddress: string | null;
  beneficiaryName: string | null;
  /** fields a payment request still needs (plain Turkish); empty = payment request possible */
  missing: string[];
  /** recommended but not required (e.g. SWIFT for a foreign IBAN) */
  warnings: string[];
  paymentReady: boolean;
}

// ================================================================== §20.11 etkinlik yerel saati
export interface EventTimeInfo {
  /** IANA zone of the event (project.event_timezone, else the event country's default, else Europe/Istanbul) */
  eventTimezone: string;
  /** where it came from: set on the project, or the country default */
  source: 'project' | 'country' | 'fallback';
  agencyTimezone: string;
  /** true when the event zone currently has a different UTC offset than the agency zone */
  differsFromAgency: boolean;
  /** "+2 sa" style difference event − agency right now (null when equal) */
  offsetLabel: string | null;
}

// ================================================================== docs/12 plan 5: kapora önce istisnaları
export interface DepositFirstException {
  entryId: ID;
  projectId: ID | null;
  projectCode: string | null;
  customerName: string | null;
  supplierName: string | null;
  amount: number;
  currency: Currency;
  /** amount in the project's base currency */
  amountBase: number;
  baseCurrency: Currency;
  /** customer deposit still missing at request time (project base currency) */
  missingDeposit: number | null;
  reason: string;
  requestedBy: string | null;
  requestedAt: ISODateTime;
  /** payment approval card status: open (bekliyor) / approved / rejected */
  decisionStatus: 'open' | 'approved' | 'rejected' | 'other';
  approvedBy: string | null;
  approvedAt: ISODateTime | null;
  entryStatus: string;
}
export interface DepositFirstExceptionList {
  weekStart: ISODate;
  weekEnd: ISODate;
  items: DepositFirstException[];
  summary: { count: number; approved: number; pending: number; rejected: number; totalBase: number; baseCurrency: Currency };
}
/** one line in the weekly report */
export interface WeeklyDepositExceptionSummary { count: number; approved: number; pending: number; totalBase: number; baseCurrency: Currency }

// HTTP (additive)
// GET  /api/suppliers/:id/banking                    -> SupplierBanking
// PUT  /api/suppliers/:id/banking  body {country?, iban?, swiftBic?, accountNumber?, bankName?, bankAddress?, beneficiaryName?} -> SupplierBanking
// GET  /api/projects/:id/event-time                  -> EventTimeInfo
// PATCH /api/projects/:id/scope    body {eventCountry?, eventTimezone?: string|null}   (eventTimezone null = country default)
// GET  /api/finance/deposit-exceptions?weekStart=YYYY-MM-DD -> DepositFirstExceptionList   (admin + read-only accountant)
// POST /api/projects/:id/field-extras -> FieldExtra (+ complianceWarnings; 409 COMPLIANCE_BLOCKED when a rule says 'block')
