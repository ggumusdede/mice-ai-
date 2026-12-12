// v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı] "Mevcut kayıtları birleştirme") — ADDITIVE contract.
//
// Two records of the same kind that are BOTH already in the database (contact / customer / supplier) can be merged by the
// human admin (never by the AI — `record_merge` is on the forbidden list, ai-authority.ts; DB guard in migration 033):
//   * "Olası mükerrerler": the import duplicate logic (domain import-dedup.ts) run over the live records; customers are matched
//     through their blind index only (never decrypted in bulk);
//   * a side-by-side compare sheet: the admin picks the surviving record and, per field, which value to keep. Default = the
//     survivor's value, only its EMPTY fields are filled from the other record. Sensitive fields (bank / tax / invoice details)
//     are never auto-filled: when the other record has a different value the admin must choose explicitly;
//   * the other record is NOT deleted: it is marked merged (merged_into / merged_by / merged_at), everything is audited;
//   * history is the single source of truth: closed / historical projects, issued documents, offers, contracts and payments keep
//     pointing at the merged record. Open projects move only when the admin ticks "açık projeleri de taşı";
//   * undo is offered only when nothing was repointed.
import type { ID, ISODateTime } from './models.js';

export type MergeKind = 'contact' | 'customer' | 'supplier';
export const MERGE_KINDS = ['contact', 'customer', 'supplier'] as const satisfies readonly MergeKind[];

/** Which value to keep for a field: the survivor's, the merged record's, or (list fields only) both. */
export type MergeChoice = 'survivor' | 'merged' | 'both';

export interface MergeFieldSpec {
  key: string;
  /** bank / tax / invoice details: never auto-filled, an explicit choice is required when the values differ */
  sensitive: boolean;
  /** list value (customer contacts, supplier service kinds): 'both' keeps the union */
  list: boolean;
}

const f = (key: string, o: { sensitive?: boolean; list?: boolean } = {}): MergeFieldSpec => ({ key, sensitive: !!o.sensitive, list: !!o.list });

/** Mergeable fields per kind (API field names). Everything else (rules, status, owners, scores, history) stays the survivor's. */
export const MERGE_FIELDS: Record<MergeKind, MergeFieldSpec[]> = {
  contact: [
    f('fullName'), f('jobTitle'), f('organizationName'), f('city'), f('email'), f('phone'), f('mobile'), f('notes'),
    // the organisation link (supplierId / customerId as one value: "supplier:<id>" | "customer:<id>" | null)
    f('organization'),
  ],
  customer: [
    f('name'), f('city'), f('website'), f('email'), f('phone'), f('contacts', { list: true }),
    f('taxOffice', { sensitive: true }), f('taxNumber', { sensitive: true }), f('billingAddress', { sensitive: true }),
  ],
  supplier: [
    f('name'), f('city'), f('district'), f('segment'), f('kinds', { list: true }), f('capacityPax'), f('roomCount'),
    f('email'), f('phone'), f('contactName'), f('contactEmail'), f('contactPhone'), f('signatoryName'), f('signatoryTitle'), f('paymentTerms'),
    f('taxNumber', { sensitive: true }), f('taxOffice', { sensitive: true }), f('foreignTaxId', { sensitive: true }),
    f('invoiceTitle', { sensitive: true }), f('invoiceAddress', { sensitive: true }), f('iban', { sensitive: true }),
    f('swiftBic', { sensitive: true }), f('bankAccountNumber', { sensitive: true }), f('bankName', { sensitive: true }),
    f('bankAddress', { sensitive: true }), f('beneficiaryName', { sensitive: true }),
  ],
};

/** Why two records look alike (mirrors DuplicateReason in packages/domain/src/import-dedup.ts). */
export type MergeReason = 'tax_no' | 'email' | 'phone' | 'same_name' | 'same_name_city' | 'similar_name' | 'email_domain' | 'same_org' | 'other_city';

/** A record in a suggestion pair — a label only, never e-mail / phone (lists stay free of contact data). */
export interface MergeRecordLabel {
  id: ID;
  name: string;
  /** city · short code / organisation (no contact data) */
  detail: string | null;
  createdAt: ISODateTime | null;
}

// GET /api/merge/:kind/suggestions                 -> List<DuplicateSuggestion>   (admin only; 403 ADMIN_ONLY)
export interface DuplicateSuggestion {
  kind: MergeKind;
  a: MergeRecordLabel;
  b: MergeRecordLabel;
  confidence: 'exact' | 'probable';
  /** 0..1 */
  score: number;
  reasons: MergeReason[];
}

// POST /api/merge/dismiss  body MergeDismissRequest -> { ok: true }   ("ayrı kayıtlar" — the pair leaves the suggestion list)
export interface MergeDismissRequest { kind: MergeKind; aId: ID; bId: ID }

// GET /api/merge/:kind/compare?a=&b=               -> MergeComparison  (admin; both records in clear, each view logged)
export interface MergeFieldView {
  key: string;
  sensitive: boolean;
  list: boolean;
  a: unknown;
  b: unknown;
  /** display text when the value is a reference (contact organisation link) */
  aLabel?: string;
  bLabel?: string;
  same: boolean;
}
export interface MergeSideInfo {
  id: ID;
  name: string;
  createdAt: ISODateTime | null;
  /** open (not closed / historical) projects that point at this record — customer / supplier only */
  openProjects: number;
  /** closed / historical projects (never moved) */
  closedProjects: number;
  /** business contacts linked to this record (customer / supplier) or merged into it (contact) */
  linkedContacts: number;
  mergedInto: ID | null;
}
export interface MergeComparison {
  kind: MergeKind;
  a: MergeSideInfo;
  b: MergeSideInfo;
  fields: MergeFieldView[];
}

// POST /api/merge  body MergeRequest -> MergeResult   (admin; 400 SENSITIVE_CHOICE_REQUIRED / MERGE_SAME_RECORD, 409 ALREADY_MERGED)
export interface MergeRequest {
  kind: MergeKind;
  survivorId: ID;
  mergedId: ID;
  /** per field (MERGE_FIELDS key); missing = default (survivor, empty survivor fields filled — never for sensitive fields) */
  choices?: Record<string, MergeChoice>;
  /** "açık projeleri de taşı" — customer: open projects' customer link; supplier: open projects' not-yet-sent RFQs. Default false. */
  moveOpenProjects?: boolean;
  /** customer / supplier: move the merged record's business contacts to the survivor. Default true. */
  moveContacts?: boolean;
}
export interface MergeResult {
  mergeId: ID;
  kind: MergeKind;
  survivorId: ID;
  mergedId: ID;
  changedFields: string[];
  /** what was repointed to the survivor: { projects, contacts, rfqs, mergedContacts } (only non-zero entries) */
  repointed: Record<string, number>;
  /** documents of moved projects that became stale (must be regenerated before sending) */
  staleDocuments: number;
  /** false when anything was repointed — see MergeHistoryEntry.undoBlockedReason */
  undoAvailable: boolean;
}

// GET /api/merge/history?kind=&recordId=            -> List<MergeHistoryEntry>   (admin)
// POST /api/merge/:id/undo                          -> MergeHistoryEntry          (admin; 409 MERGE_UNDO_UNAVAILABLE / MERGE_ALREADY_UNDONE)
export interface MergeHistoryEntry {
  id: ID;
  kind: MergeKind;
  survivorId: ID;
  survivorName: string;
  mergedId: ID;
  mergedName: string;
  changedFields: string[];
  repointed: Record<string, number>;
  moveOpenProjects: boolean;
  mergedAt: ISODateTime;
  mergedByName: string | null;
  undoneAt: ISODateTime | null;
  undoneByName: string | null;
  undoAvailable: boolean;
  /** 'repointed' → links were moved to the survivor, so the merge cannot be undone; 'undone' → already undone */
  undoBlockedReason: 'repointed' | 'undone' | 'survivor_merged' | null;
}

