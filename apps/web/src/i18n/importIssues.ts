// v0.6 L-2: English rendering of the bulk-import "Checks" column. The server keeps sending the Turkish `message` (unchanged,
// CSV export + e2e use it) and, additively, a stable `code` + `params`; in English the web renders by code. Unknown codes
// (or a row validated before `params` existed) fall back to the server message.
import { getLang } from './lang';

export interface ImportIssueLike { code: string; message: string; field?: string; params?: Record<string, string | number> }
export interface ImportCandidateLike { reasons: string[]; score: number; confidence: 'exact' | 'probable'; reasonText: string }

/** Import-template column key → English label (the Turkish template column labels themselves never change). */
export const IMPORT_FIELD_EN: Record<string, string> = {
  name: 'Name', vkn: 'Tax no.', city: 'City', district: 'District', kinds: 'Service types', status: 'Status', accredit: 'Accredit', segment: 'Segment',
  email: 'Email', phone: 'Phone', contact_name: 'Contact person', capacity_pax: 'Capacity', room_count: 'Room count', payment_terms: 'Payment terms',
  tax_office: 'Tax office', invoice_title: 'Invoice title', invoice_address: 'Invoice address', iban: 'IBAN', contact_phone: 'Contact phone',
  contact_email: 'Contact email', signatory_name: 'Signatory', short_code: 'Short code', billing_address: 'Billing address',
  company_phone: 'Company phone', company_email: 'Company email', website: 'Website', code: 'Project code', title: 'Title', customer: 'Customer',
  customer_vkn: 'Customer tax no.', event_type: 'Event type', start_date: 'Start date', end_date: 'End date', closed_date: 'Closing date', pax: 'Guests',
  venue: 'Venue', outcome: 'Outcome', lost_reason: 'Lost reason', notes: 'Notes', sales_owner: 'Sales owner', project_code: 'Project code', kind: 'Type',
  description: 'Description', supplier: 'Supplier', supplier_vkn: 'Supplier tax no.', date_from: 'Date (from)', date_to: 'Date (to)', quantity: 'Quantity',
  unit: 'Unit', nights: 'Nights', currency: 'Currency', unit_cost: 'Unit cost', unit_sale: 'Unit sale', room_type: 'Room type', board: 'Board',
  date: 'Date', price: 'Unit price', cancellation: 'Cancellation', stay_date: 'Stay date', source: 'Source', captured_at: 'Captured on', type: 'Type',
  amount: 'Amount', rate: 'Rate', try_amount: 'TRY amount', eur_amount: 'EUR amount', doc_no: 'Document no.', settles_doc_no: 'Settles document',
  full_name: 'Full name', job_title: 'Job title', organization: 'Organisation', organization_vkn: 'Organisation tax no.', organization_type: 'Organisation type',
  mobile: 'Mobile phone', legal_basis: 'Legal basis',
};

const DUP_REASON_EN: Record<string, string> = {
  tax_no: 'same tax no.', email: 'same email', phone: 'same phone', same_name: 'same name', same_name_city: 'same name and city',
  similar_name: 'similar name', email_domain: 'same email domain', same_org: 'same organisation', other_city: 'different city',
};

/** "same tax no., similar name (similarity 91%)" */
export function duplicateReasonText(c: ImportCandidateLike): string {
  if (getLang() !== 'en') return c.reasonText;
  const parts = c.reasons.map((r) => DUP_REASON_EN[r] ?? r);
  return `${parts.join(', ')}${c.confidence === 'probable' ? ` (similarity ${Math.round(c.score * 100)}%)` : ''}`;
}

type P = Record<string, string | number>;
const s = (p: P, k: string) => String(p[k] ?? '');
const reasonList = (p: P) => String(p.reasons ?? '').split(',').filter(Boolean).map((r) => DUP_REASON_EN[r] ?? r).join(', ');
const IBAN_REASON_EN: Record<string, string> = {
  'IBAN boş': 'IBAN is empty', 'IBAN biçimi geçersiz': 'invalid IBAN format', 'TR IBAN 26 karakter olmalı': 'a TR IBAN must be 26 characters',
  'IBAN kontrol hanesi tutmuyor': 'the IBAN check digits do not match',
};

type Ctx = { p: P; field?: string; label: (field: string | undefined, fallback: string) => string };
const TEXT: Record<string, (c: Ctx) => string> = {
  REQUIRED: ({ p, field, label }) => `${label(field, s(p, 'label'))} is required`,
  INVALID_DATE: ({ p, field, label }) => `${label(field, s(p, 'label'))}: date could not be read (dd.mm.yyyy)`,
  INVALID_NUMBER: ({ p, field, label }) => `${label(field, s(p, 'label'))}: number could not be read`,
  NEGATIVE: ({ p, field, label }) => `${label(field, s(p, 'label'))} must be ${s(p, 'min')} or more`,
  UNKNOWN_CURRENCY: ({ p }) => `Unknown currency: ${s(p, 'value')}`,
  NOT_CLOSED: ({ p, field, label }) => `${label(field, s(p, 'label'))} ${s(p, 'date')} is in the future — only closed work is imported`,
  FUTURE_DATE: ({ p, field, label }) => (p.label != null ? `${label(field, s(p, 'label'))} ${s(p, 'date')} is in the future` : `Date ${s(p, 'date')} is in the future — only completed movements are imported`),
  OUT_OF_WINDOW: ({ p, field, label }) => `${label(field, s(p, 'label'))} ${s(p, 'date')} is outside the import window (last ${s(p, 'months')} months: after ${s(p, 'after')}; rule initialImportWindowMonths)`,
  INVALID_VKN: () => 'Tax no. must be 10 digits (national ID 11 digits)',
  TAX_NO_CHECKSUM: ({ p }) => `${s(p, 'kind')} check digit does not match — please check`,
  UNKNOWN_KIND: ({ p }) => (p.list != null ? `Unknown service type: ${s(p, 'list')}` : p.value != null ? `Unknown type: ${s(p, 'value')}` : 'Service type could not be read'),
  UNKNOWN_STATUS: () => 'Status must be candidate / accredited / passive',
  ACCREDIT_BY_ADMIN: () => 'Admin accreditation: granted on import through the decision inbox with the admin’s approval',
  ACCREDITATION_REVIEW: () => 'The file says “accredited”; it is imported as a candidate. To accredit, tick “Accredit” on the row (admin only)',
  INVALID_EMAIL: ({ p, field }) => (field === 'company_email' ? 'Company email format is invalid — imported empty' : p.variant === 'suspicious' ? 'Email format looks suspicious' : 'Email format is invalid — imported empty'),
  INVALID_IBAN: ({ p }) => `IBAN is invalid (${IBAN_REASON_EN[s(p, 'reason')] ?? s(p, 'reason')}) — imported empty; fix it before a payment request`,
  SHORT_CODE_DERIVED: ({ p }) => `Short code derived from the name: ${s(p, 'code')}`,
  INVALID_PHONE: ({ field }) => (field === 'company_phone' ? 'Company phone could not be read — imported empty' : field === 'mobile' ? 'Mobile phone could not be read — imported empty' : 'Phone could not be read — imported empty'),
  INVALID_NAME: () => 'Full name could not be read',
  UNKNOWN_ORG_TYPE: () => 'Organisation type must be supplier / customer',
  NO_CONTACT_INFO: () => 'No email or phone',
  UNKNOWN_LEGAL_BASIS: () => 'Legal basis must be legitimate interest / explicit consent / contract / made public',
  LEGAL_BASIS_DEFAULT: () => 'Legal basis is empty — legitimate interest assumed for the business relationship [To be verified: lawyer]',
  DATE_ORDER: () => 'The end cannot be before the start',
  UNKNOWN_OUTCOME: () => 'Outcome must be won / lost',
  LOST_REASON_REQUIRED: () => 'A lost reason is required for a lost project',
  LOST_REASON_IGNORED: () => 'The lost reason is ignored for a won project',
  ZERO_QUANTITY: () => 'Quantity cannot be 0',
  UNKNOWN_UNIT: ({ p }) => `Unit not recognised (${s(p, 'unit')}); it may not match in price comparisons`,
  COST_ABOVE_SALE: ({ p }) => `Cost (${s(p, 'cost')}) is higher than sale (${s(p, 'sale')}) — a loss; please check`,
  ZERO_PRICES: () => 'Cost and sale are both 0',
  VALUE_ADD: () => 'Cost is 0 — value-add (complimentary) item; not written to price history',
  MARKUP_SUSPICIOUS: () => 'Sale is more than 3 times the cost — please check',
  ROOM_TYPE_MISSING: () => 'No room type on an accommodation line; it is left out of channel comparison',
  SUPPLIER_MISSING: () => 'No supplier — not written to price history or the score',
  ZERO_PRICE: () => 'Price cannot be 0',
  UNKNOWN_CANCELLATION: () => 'Cancellation must be flexible / non-refundable',
  UNKNOWN_MOVEMENT_TYPE: () => 'Movement type must be customer invoice / supplier invoice / collection / payment',
  ZERO_AMOUNT: () => 'Amount cannot be 0',
  FX_EVIDENCE_MISSING: ({ p }) => `No exchange-rate evidence — the ${s(p, 'missing')} equivalent is not guessed; the central bank rate for the value date is used if available, otherwise profit is partial`,
  RATE_TRY_MISMATCH: ({ p }) => `Rate × amount (${s(p, 'value')}) does not match the TRY equivalent — the rate was used`,
  SETTLES_IGNORED: () => '“Settles document” is ignored on an invoice',
  // live-data checks (apps/api services/initial-import.ts)
  DUPLICATE_IN_FILE: ({ p }) => `Duplicate row in the file (same as row ${s(p, 'row')})`,
  FX_MISSING: ({ p }) => `No exchange rate for ${s(p, 'currency')} (EUR equivalent cannot be calculated)`,
  SUPPLIER_AMBIGUOUS: ({ p }) => `The supplier name matches more than one record: ${s(p, 'name')} — enter the tax no.`,
  SUPPLIER_NOT_USABLE: () => 'The linked supplier row has errors or was rejected',
  SUPPLIER_NOT_FOUND: ({ p }) => `Supplier not found: ${s(p, 'name')} — add it to the supplier file or fix the name`,
  SUPPLIER_IN_BATCH: ({ p }) => `Supplier is from this import: ${s(p, 'name')}`,
  ORGANIZATION_AMBIGUOUS: ({ p }) => (p.variant === 'both'
    ? `"${s(p, 'name')}" exists as both a supplier and a customer — enter the organisation type; the contact is imported unlinked`
    : `The organisation name matches more than one record: ${s(p, 'name')} — enter the organisation tax no.; the contact is imported unlinked`),
  ORGANIZATION_NOT_USABLE: () => 'The linked organisation row has errors or was rejected — the contact is imported unlinked',
  ORGANIZATION_NOT_FOUND: ({ p }) => `Organisation not found: ${s(p, 'name')} — the contact is imported with the organisation name (unlinked)`,
  ORGANIZATION_IN_BATCH: ({ p }) => `Organisation is from this import: ${s(p, 'name')}`,
  EXISTING_RECORD: ({ p }) => `Matched an existing record (${p.reasons === 'tax_no' ? 'tax no.' : reasonList(p) || 'name'}): ${s(p, 'label')} — no new record is created, it is linked (empty fields are completed from the file)`,
  MERGE_EXISTING: ({ p }) => `Will be merged into the existing record: ${s(p, 'label')} (empty fields are completed from the file)`,
  ACCREDIT_IGNORED: () => 'For an existing supplier, accreditation is requested from the decision inbox; the import does not change it',
  NAME_DIFFERS: ({ p }) => `Tax no. matched but the name differs (in the system: ${s(p, 'name')})`,
  DUPLICATE_TARGET_NOT_USABLE: ({ p }) => `The row to merge into (row ${s(p, 'row')}) has errors or was rejected — change the decision`,
  MERGE_IN_FILE: ({ p }) => `Will be merged with row ${s(p, 'row')} (${s(p, 'label')}); empty fields are completed from that row`,
  KEEP_SEPARATE: () => 'Will be imported as a separate record (the duplicate suggestion was rejected)',
  DUPLICATE_DECISION_NEEDED: ({ p }) => `${p.confidence === 'exact' ? 'Duplicate' : 'Possible duplicate'}: ${p.row != null ? `row ${s(p, 'row')} — ` : 'in the system — '}${s(p, 'label')} (${reasonList(p)}${p.confidence === 'probable' ? `, similarity ${Math.round(Number(p.score) * 100)}%` : ''}) — Merge or Keep separate`,
  ALREADY_IMPORTED: ({ field }) => (field === 'code' ? 'This project code was already imported' : 'This record was already imported'),
  SALES_OWNER_AMBIGUOUS: ({ p }) => `The sales owner matches more than one user: ${s(p, 'name')} — enter an email`,
  SALES_OWNER_NOT_FOUND: ({ p }) => `The sales owner did not match any user: ${s(p, 'name')} — the project is imported without an owner (it does not count in team performance)`,
  CUSTOMER_AMBIGUOUS: () => 'The customer name matches more than one record — enter the tax no.',
  CUSTOMER_NOT_USABLE: () => 'The linked customer row has errors or was rejected',
  CUSTOMER_NOT_FOUND: ({ p }) => `Customer not found: ${s(p, 'name')} — add it to the customer file or fix the name`,
  POSSIBLE_DUPLICATE: () => 'A live project with the same customer and start date exists — it may be a duplicate',
  PROJECT_NOT_USABLE: () => 'The linked project row has errors or was rejected',
  PROJECT_EXISTING: () => 'Will be added to a previously imported historical project',
  PROJECT_NOT_FOUND: ({ p }) => `Project not found: ${s(p, 'code')} — add it to the project file`,
  NOT_ACCOMMODATION: () => 'A channel price only makes sense for accommodation suppliers',
};
/** Codes with an English text (guard: importIssues.test.ts scans the server sources for every issue code). */
export const IMPORT_ISSUE_CODES_EN: string[] = Object.keys(TEXT);
// ALREADY_IMPORTED has a third wording for price records ("Aynı fiyat kaydı sistemde zaten var"); the generic English covers all three.

/** The issue text in the UI language: English by code + params, Turkish = the server message. */
export function importIssueText(i: ImportIssueLike): string {
  if (getLang() !== 'en') return i.message;
  const f = TEXT[i.code];
  if (!f) return i.message;
  const label = (field: string | undefined, fallback: string) => (field ? IMPORT_FIELD_EN[field] : undefined) ?? fallback;
  try {
    return f({ p: i.params ?? {}, field: i.field, label });
  } catch {
    return i.message;
  }
}
