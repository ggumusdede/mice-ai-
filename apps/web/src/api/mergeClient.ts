// v0.6 kayıt birleştirme (docs/14 §15a ek) — "Olası mükerrerler", compare, merge, history, undo; lists with merged records.
// Kept out of client.ts (like privacyClient.ts) to keep that shared file small.
import type {
  BusinessContactPage, Customer, DuplicateSuggestion, List, MergeComparison, MergeHistoryEntry, MergeKind, MergeRequest, MergeResult, Supplier,
} from '@mice/shared';
import { buildQuery, request } from './client';

const enc = encodeURIComponent;

export const mergeApi = {
  suggestions: (kind: MergeKind) => request<List<DuplicateSuggestion>>('GET', `/merge/${kind}/suggestions`).then((r) => r.items),
  compare: (kind: MergeKind, a: string, b: string) => request<MergeComparison>('GET', `/merge/${kind}/compare${buildQuery({ a, b })}`),
  dismiss: (kind: MergeKind, aId: string, bId: string) => request<{ ok: true }>('POST', '/merge/dismiss', { kind, aId, bId }),
  merge: (req: MergeRequest) => request<MergeResult>('POST', '/merge', req),
  history: (q: { kind?: MergeKind; recordId?: string } = {}) => request<List<MergeHistoryEntry>>('GET', `/merge/history${buildQuery({ ...q })}`).then((r) => r.items),
  undo: (mergeId: string) => request<MergeHistoryEntry>('POST', `/merge/${enc(mergeId)}/undo`),
  /** lists with "birleştirilmiş kayıtları göster" */
  customers: (includeMerged: boolean) => request<List<Customer>>('GET', `/customers${buildQuery({ includeMerged: includeMerged ? '1' : undefined })}`).then((r) => r.items),
  suppliers: (q: { kind?: string; city?: string; status?: string; includeMerged?: boolean } = {}) =>
    request<List<Supplier>>('GET', `/suppliers${buildQuery({ kind: q.kind, city: q.city, status: q.status, includeMerged: q.includeMerged ? '1' : undefined })}`).then((r) => r.items),
  contacts: (q: { q?: string; limit?: number; includeMerged?: boolean } = {}) =>
    request<BusinessContactPage>('GET', `/contacts${buildQuery({ q: q.q, limit: q.limit, includeMerged: q.includeMerged ? '1' : undefined })}`),
};
