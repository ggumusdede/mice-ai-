// Pure helpers for the "Veri aktarımı" verification screen (§8 İlk veri yükü). Unit-tested.
import type { ImportBatch, ImportBatchDetail, ImportEntityName, ImportRow, ImportRowStatusName } from '@mice/shared';
import { IMPORT_ENTITIES, IMPORT_TEMPLATES } from '@mice/domain';
import { imp } from '../i18n/v06import';
import { defineDict } from '../i18n/lang';

export const ENTITY_ORDER = IMPORT_ENTITIES as readonly ImportEntityName[];
const ENTITY_LABEL_EN: Record<ImportEntityName, string> = {
  suppliers: 'Suppliers', customers: 'Customers', projects: 'Closed projects', service_lines: 'Project service lines', price_points: 'Supplier price history',
  channel_prices: 'Channel (OTA) prices', finance_movements: 'Financial movements (past projects)', contacts: 'Contacts',
};
export const ENTITY_LABEL = defineDict(
  Object.fromEntries(ENTITY_ORDER.map((e) => [e, IMPORT_TEMPLATES[e].title])) as Record<ImportEntityName, string>,
  ENTITY_LABEL_EN,
);
export const STATUS_ORDER: ImportRowStatusName[] = ['error', 'warning', 'ok'];
export const STATUS_LABEL: Record<ImportRowStatusName, string> = defineDict<Record<ImportRowStatusName, string>>(
  { ok: 'Hatasız', warning: 'Uyarı', error: 'Hata' },
  { ok: 'Valid', warning: 'Warning', error: 'Error' },
);

export interface RowFilter { entity?: ImportEntityName | 'all'; status?: ImportRowStatusName | 'all' }

export function filterRows(rows: ImportRow[], f: RowFilter): ImportRow[] {
  return rows.filter((r) => (!f.entity || f.entity === 'all' || r.entity === f.entity) && (!f.status || f.status === 'all' || r.status === f.status));
}

/** Rows grouped by validation status, errors first (what needs attention comes first). */
export function groupByStatus(rows: ImportRow[]): { status: ImportRowStatusName; rows: ImportRow[] }[] {
  return STATUS_ORDER.map((status) => ({ status, rows: rows.filter((r) => r.status === status) })).filter((g) => g.rows.length);
}

/** First columns of the entity template — the compact row label in the table. */
export function rowLabel(row: ImportRow, max = 4): string {
  const cols = IMPORT_TEMPLATES[row.entity].columns.slice(0, max + 2);
  return cols.map((c) => row.input[c.key]).filter((v) => v != null && String(v).trim() !== '').slice(0, max).join(' · ');
}

export interface CommitReadiness { canCommit: boolean; approved: number; pending: number; rejected: number; excluded: number; reason: string | null }

/** Mirrors the server rule: every non-error row decided (approve / reject), at least one approved. */
export function commitReadiness(detail: ImportBatchDetail | null | undefined): CommitReadiness {
  const rows = detail?.rows ?? [];
  const pending = rows.filter((r) => r.status !== 'error' && r.review === 'pending').length;
  const approved = rows.filter((r) => r.status !== 'error' && r.review === 'approved').length;
  const rejected = rows.filter((r) => r.status !== 'error' && r.review === 'rejected').length;
  const excluded = rows.filter((r) => r.status === 'error').length;
  let reason: string | null = null;
  if (!detail) reason = imp.readiness.noBatch;
  else if (detail.batch.status !== 'open') reason = detail.batch.status === 'committed' ? imp.readiness.committed : imp.readiness.abandoned;
  else if (pending) reason = imp.readiness.pending(pending);
  else if (!approved) reason = imp.readiness.nothing;
  return { canCommit: reason == null, approved, pending, rejected, excluded, reason };
}

/** Count of approved rows per entity (commit summary preview). */
export function approvedByEntity(rows: ImportRow[]): Partial<Record<ImportEntityName, number>> {
  const out: Partial<Record<ImportEntityName, number>> = {};
  for (const r of rows) if (r.review === 'approved' && r.status !== 'error') out[r.entity] = (out[r.entity] ?? 0) + 1;
  return out;
}

/** v0.6: the same rule from the batch summary alone (large batches load rows page by page). */
export function summaryReadiness(batch: ImportBatch | null | undefined): CommitReadiness & { duplicatePending: number } {
  const s = batch?.summary;
  const by = Object.values(s?.byEntity ?? {});
  const pending = by.reduce((n, e) => n + (e?.pending ?? 0), 0);
  const approved = s?.approved ?? 0;
  const duplicatePending = s?.preview?.duplicatePending ?? 0;
  let reason: string | null = null;
  if (!batch) reason = imp.readiness.noBatch;
  else if (batch.status !== 'open') reason = batch.status === 'committed' ? imp.readiness.committed : imp.readiness.abandoned;
  else if (duplicatePending) reason = imp.readiness.duplicates(duplicatePending);
  else if (pending) reason = imp.readiness.pending(pending);
  else if (!approved) reason = imp.readiness.nothing;
  return { canCommit: reason == null, approved, pending, rejected: s?.rejected ?? 0, excluded: s?.error ?? 0, reason, duplicatePending };
}

/** Approved rows per entity from the summary (commit preview). */
export function approvedFromSummary(batch: ImportBatch): Partial<Record<ImportEntityName, number>> {
  const out: Partial<Record<ImportEntityName, number>> = {};
  for (const [e, c] of Object.entries(batch.summary.byEntity ?? {})) if (c?.approved) out[e as ImportEntityName] = c.approved;
  return out;
}

/** Label of a duplicate candidate: "satır 2 — Yalı Konak Otel · İstanbul" / "sistemde — …". */
export function candidateLabel(c: { rowNo?: number; label: string }): string {
  return `${c.rowNo ? imp.dupRow(c.rowNo) : imp.dupLive} — ${c.label}`;
}
