// v0.6 K-1 (docs/12 K-1) — iş kişisi iletişim verisinin gizliliği: contact list (masked), "Göster", list exports, status, grant.
// Kept out of client.ts (like dataImport.ts) to keep that shared file small.
import type {
  BusinessContactPage, ContactAccessLogEntry, ContactPrivacyStatus, ContactRecordKind, ContactRevealResult, List, User,
} from '@mice/shared';
import { buildQuery, openBinary, request } from './client';

const enc = encodeURIComponent;
export type ExportList = 'contacts' | 'customers' | 'suppliers';

export const privacyApi = {
  me: () => request<ContactPrivacyStatus>('GET', '/privacy/me'),
  contacts: (q: { q?: string; customerId?: string; supplierId?: string; offset?: number; limit?: number } = {}) =>
    request<BusinessContactPage>('GET', `/contacts${buildQuery({ ...q })}`),
  /** one record in clear — audited; non-admins have a daily limit (429 REVEAL_LIMIT_REACHED) */
  reveal: (kind: ContactRecordKind, id: string) => request<ContactRevealResult>('POST', '/privacy/reveal', { kind, id }),
  /** admin or an active "toplu veri erişimi" grant (else 403 BULK_ACCESS_REQUIRED) */
  exportList: (list: ExportList, format: 'xlsx' | 'csv' = 'xlsx') =>
    openBinary(`/${list}/export${buildQuery({ format })}`, `${list}.${format}`),
  accessLog: (limit = 200) => request<List<ContactAccessLogEntry>>('GET', `/privacy/access-log${buildQuery({ limit })}`).then((r) => r.items),
  /** admin: time-limited bulk data access (null = revoke) */
  grant: (userId: string, until: string | null) => request<User>('PATCH', `/users/${enc(userId)}`, { bulkDataAccessUntil: until }),
};
