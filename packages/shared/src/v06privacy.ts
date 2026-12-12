// v0.6 K-1 (ürün sahibi kararı 09.12.2026, docs/12) — iş kişisi iletişim verisinin gizliliği. ADDITIVE contract:
//   "Admin herkesi görebilir, çalışan verileri toplu şekilde izinsiz göremez, indirilmez, kopyalayamaz, veriler şifresiz saklanır,
//    müşteri verileri şifrelidir. Tedarikçi verileri şifresizdir."
//   * customer contact e-mail / phone (customers.email/phone/contacts, contacts of customer companies) encrypted at rest +
//     blind index (HMAC) for search / duplicate detection; supplier contact data stays plain;
//   * non-admin lists show masked e-mail / phone; "Göster" reveals one record (audited, daily limit rule);
//   * list export (CSV / XLSX) admin only, or an admin-granted, time-limited "toplu veri erişimi";
//   * records of the user's own active projects are shown unmasked (no reveal needed).
// Rules are merged into TenantRules (rules.ts) so the limits live in the `rules` table (ana çatı 8).
import type { ID, ISODateTime } from './models.js';

// ================================================================== rules (DEFAULT_RULES part K-1)
export interface V06PrivacyRules {
  /** "Göster" (single-record reveal) per non-admin user per day (agency time zone). 0 = reveal off. Temkinli varsayılan 20. */
  contactRevealDailyLimit: number;
  /** Longest "toplu veri erişimi" (bulk export) grant the admin may give, in days. Temkinli varsayılan 7. */
  bulkDataAccessMaxDays: number;
}

export const V06_PRIVACY_DEFAULT_RULES: V06PrivacyRules = {
  contactRevealDailyLimit: 20,
  bulkDataAccessMaxDays: 7,
};

// ================================================================== business contacts (migration 030 `contacts`)
/** A business contact (kişi) of a supplier / venue or a customer company. NOT a guest. Never sent to the model. */
export interface BusinessContact {
  id: ID;
  fullName: string;
  jobTitle: string | null;
  /** masked ("a***@firma.com") when `piiMasked` */
  email: string | null;
  phone: string | null;
  mobile: string | null;
  supplierId: ID | null;
  customerId: ID | null;
  organizationName: string | null;
  city: string | null;
  status: 'active' | 'passive' | 'merged';
  /** true → e-mail / phone / mobile are masked for this user */
  piiMasked: boolean;
  /** true → stored encrypted (customer or unlinked contact); false → supplier contact (plain, K-1) */
  encrypted: boolean;
  /** (additive, v0.6 kayıt birleştirme) status 'merged' → the surviving contact */
  mergedInto?: ID | null;
  mergedIntoName?: string | null;
}

export interface BusinessContactPage { items: BusinessContact[]; total: number; offset: number; limit: number }

// ================================================================== reveal / export
export type ContactRecordKind = 'customer' | 'supplier' | 'contact';

// POST /api/privacy/reveal  body ContactRevealRequest -> ContactRevealResult   (audited; non-admin: daily limit, 429 REVEAL_LIMIT_REACHED)
export interface ContactRevealRequest { kind: ContactRecordKind; id: ID }
export interface ContactRevealResult {
  kind: ContactRecordKind;
  id: ID;
  /** full values of this one record: customer → { email, phone, contacts }, supplier → { email, phone, contactEmail, contactPhone },
   *  contact → { email, phone, mobile } */
  values: Record<string, unknown>;
  /** reveals left today for this user (null = no limit: admin, or the record is in the user's own project) */
  remainingToday: number | null;
}

// GET /api/contacts?q=&customerId=&supplierId=&status=&offset=&limit=   -> BusinessContactPage (masked for non-admins)
// GET /api/contacts/export?format=csv|xlsx                              -> file   (admin or bulk grant; 403 BULK_ACCESS_REQUIRED)
// GET /api/customers/export?format=csv|xlsx                             -> file   (same)
// GET /api/suppliers/export?format=csv|xlsx                             -> file   (same)
// GET /api/privacy/me                                                   -> ContactPrivacyStatus
// PATCH /api/users/:id  body { bulkDataAccessUntil: ISODateTime | null } (admin) -> User   (grant / revoke, audited)
export interface ContactPrivacyStatus {
  isAdmin: boolean;
  /** active bulk export grant (null = none / expired) */
  bulkDataAccessUntil: ISODateTime | null;
  canExport: boolean;
  revealDailyLimit: number;
  revealsUsedToday: number;
}

/** contact_access_log row (admin: GET /api/privacy/access-log) */
export interface ContactAccessLogEntry {
  id: ID;
  userId: ID | null;
  userName: string | null;
  action: 'reveal' | 'export' | 'grant' | 'revoke';
  recordKind: ContactRecordKind | null;
  recordId: ID | null;
  rowCount: number | null;
  at: ISODateTime;
}
