// §8 İlk veri yükü — client for /api/import/* (admin only). Kept out of client.ts to keep that shared file small.
// v0.6: large batches use `?rows=none` on mutations + paged GET …/rows; duplicate decisions; error-row download.
import type {
  ImportBatch, ImportBatchDetail, ImportDuplicateRequest, ImportEntityName, ImportReviewRequest, ImportRowStatusName, ImportRowsPage, List,
} from '@mice/shared';
import { buildQuery, openBinary, request } from './client';

const enc = encodeURIComponent;
const NO_ROWS = '?rows=none';

export interface RowQuery {
  entity?: ImportEntityName; status?: ImportRowStatusName; review?: 'pending' | 'approved' | 'rejected'; duplicate?: 'pending' | 'any';
  q?: string; offset?: number; limit?: number;
}

export const importApi = {
  template: (entity: ImportEntityName, format: 'xlsx' | 'csv' = 'xlsx') =>
    openBinary(`/import/templates/${enc(entity)}${buildQuery({ format })}`, `sablon-${entity}.${format}`),
  errorRows: (id: string, format: 'xlsx' | 'csv' = 'xlsx') =>
    openBinary(`/import/batches/${enc(id)}/errors${buildQuery({ format })}`, `hatali-satirlar.${format}`),
  batches: () => request<List<ImportBatch>>('GET', '/import/batches').then((r) => r.items),
  create: (label?: string) => request<ImportBatch>('POST', '/import/batches', { label }),
  get: (id: string) => request<ImportBatchDetail>('GET', `/import/batches/${enc(id)}`),
  /** batch + files + summary (no rows) */
  head: (id: string) => request<ImportBatchDetail>('GET', `/import/batches/${enc(id)}${NO_ROWS}`),
  rows: (id: string, q: RowQuery) => request<ImportRowsPage>('GET', `/import/batches/${enc(id)}/rows${buildQuery({ ...q })}`),
  upload: (id: string, entity: ImportEntityName, file: File) => {
    const fd = new FormData();
    fd.append('entity', entity);
    fd.append('file', file, file.name);
    return request<ImportBatchDetail>('POST', `/import/batches/${enc(id)}/files${NO_ROWS}`, fd);
  },
  editRow: (rowId: string, input: Record<string, string | number | boolean | null>) =>
    request<ImportBatchDetail>('PATCH', `/import/rows/${enc(rowId)}${NO_ROWS}`, { input }),
  review: (id: string, b: ImportReviewRequest) => request<ImportBatchDetail>('POST', `/import/batches/${enc(id)}/review${NO_ROWS}`, b),
  duplicates: (id: string, b: ImportDuplicateRequest) => request<ImportBatchDetail>('POST', `/import/batches/${enc(id)}/duplicates${NO_ROWS}`, b),
  revalidate: (id: string) => request<ImportBatchDetail>('POST', `/import/batches/${enc(id)}/revalidate${NO_ROWS}`, {}),
  commit: (id: string) => request<ImportBatchDetail>('POST', `/import/batches/${enc(id)}/commit${NO_ROWS}`, {}),
  abandon: (id: string, reason?: string) => request<ImportBatch>('POST', `/import/batches/${enc(id)}/abandon`, { reason }),
};
