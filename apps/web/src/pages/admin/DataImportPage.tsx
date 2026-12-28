// §8 İlk veri yükü + v0.6 kuruluş yükü (≈ 20.000 kayıt) — Yönetim → Veri aktarımı: templates, upload, batch list,
// dry-run preview, duplicate decisions ("birleştir / ayrı tut"), paged verification table, error-row download, commit.
// Strings: i18n/v06import.ts.
import { useState } from 'react';
import type { ImportBatchDetail, ImportDuplicateCandidateView, ImportEntityName, ImportRow, ImportRowStatusName } from '@mice/shared';
import { IMPORT_TEMPLATES } from '@mice/domain';
import { api, errorMessage } from '../../api/client';
import { importApi } from '../../api/dataImport';
import { useApi } from '../../api/hooks';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../components/Toast';
import { Button, Callout, Card, Checkbox, ErrorBox, InlineError, Loading, Pill, Select, TextInput, type Tone } from '../../components/ui';
import { imp } from '../../i18n/v06import';
import { duplicateReasonText, importIssueText } from '../../i18n/importIssues';
import { getLocale } from '../../i18n';
import {
  ENTITY_LABEL, ENTITY_ORDER, STATUS_LABEL, approvedFromSummary, candidateLabel, groupByStatus, rowLabel, summaryReadiness,
} from '../../lib/dataImport';

const STATUS_TONE: Record<ImportRowStatusName, Tone> = { ok: 'success', warning: 'warning', error: 'danger' };
const REVIEW_TONE: Record<keyof typeof imp.review, Tone> = { pending: 'neutral', approved: 'success', rejected: 'purple' };
const PAGE = 100;
const DUP_PAGE = 20;

export function DataImportPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const batches = useApi(() => importApi.batches(), [], { enabled: isAdmin });
  const rules = useApi(() => api.rules.get(), [], { enabled: isAdmin });
  const [selected, setSelected] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [windowMonths, setWindowMonths] = useState<string>('');
  const [busy, setBusy] = useState(false);
  if (!isAdmin) return <Callout tone="warning" icon="shield">{imp.adminOnly}</Callout>;
  if (batches.error && !batches.data) return <ErrorBox error={batches.error} onRetry={() => void batches.reload()} />;
  if (!batches.data) return <Loading />;
  const months = rules.data?.initialImportWindowMonths ?? 18;

  return (
    <div className="stack stack--lg data-import">
      <Callout tone="accent" icon="info" title={imp.introTitle}>{imp.intro(months)}</Callout>
      <Callout tone="neutral" icon="user" title={imp.foundingTitle}>{imp.founding}</Callout>

      <Card title={imp.templates}>
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {ENTITY_ORDER.map((e) => (
                <tr key={e}>
                  <td className="strong">{ENTITY_LABEL[e]}</td>
                  <td className="small muted">{IMPORT_TEMPLATES[e].columns.filter((c) => c.required).map((c) => c.label).join(', ')}</td>
                  <td className="num">
                    <Button size="sm" variant="ghost" icon="doc" onClick={() => void importApi.template(e, 'xlsx').catch((x) => toast(errorMessage(x), 'danger'))}>XLSX</Button>
                    <Button size="sm" variant="ghost" icon="doc" onClick={() => void importApi.template(e, 'csv').catch((x) => toast(errorMessage(x), 'danger'))}>CSV</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row-end import-window">
          <TextInput label={imp.windowLabel} type="number" min={1} max={120}
            value={windowMonths || String(months)} onChange={(e) => setWindowMonths(e.target.value)} />
          <Button variant="secondary" disabled={!windowMonths || Number(windowMonths) === months} onClick={async () => {
            try {
              rules.setData(await api.rules.patch({ initialImportWindowMonths: Number(windowMonths) }));
              setWindowMonths('');
              toast(imp.windowSaved);
            } catch (x) { toast(errorMessage(x), 'danger'); }
          }}>{imp.save}</Button>
        </div>
      </Card>

      <Card title={imp.batches} padded={false}>
        <div className="row-end import-new">
          <TextInput label={imp.newBatchLabel} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={imp.newBatchPlaceholder} />
          <Button icon="plus" busy={busy} onClick={async () => {
            setBusy(true);
            try {
              const b = await importApi.create(label || undefined);
              batches.setData((p) => [b, ...(p ?? [])]);
              setSelected(b.id);
              setLabel('');
            } catch (x) { toast(errorMessage(x), 'danger'); } finally { setBusy(false); }
          }}>{imp.newBatch}</Button>
        </div>
        <div className="table-wrap">
          <table className="table table--hover" aria-label={imp.batchListLabel}>
            <thead><tr><th>{imp.col.name}</th><th>{imp.col.status}</th><th className="num">{imp.col.rows}</th><th className="num">{imp.col.errors}</th><th className="num">{imp.col.approved}</th><th>{imp.col.created}</th></tr></thead>
            <tbody>
              {batches.data.map((b) => (
                <tr key={b.id} className={`is-clickable ${selected === b.id ? 'is-selected' : ''}`} onClick={() => setSelected(b.id)}>
                  <td><button type="button" className="link-btn strong">{b.label ?? imp.untitledBatch}</button></td>
                  <td><Pill tone={b.status === 'committed' ? 'success' : b.status === 'abandoned' ? 'neutral' : 'accent'}>{imp.batchStatus[b.status]}</Pill></td>
                  <td className="num">{(b.summary?.rows ?? 0).toLocaleString(getLocale())}</td>
                  <td className="num">{(b.summary?.error ?? 0).toLocaleString(getLocale())}</td>
                  <td className="num">{(b.summary?.approved ?? 0).toLocaleString(getLocale())}</td>
                  <td className="small">{new Date(b.createdAt).toLocaleString(getLocale())}</td>
                </tr>
              ))}
              {!batches.data.length ? <tr><td colSpan={6} className="muted">{imp.noBatches}</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Card>

      {selected ? <BatchView key={selected} id={selected} onChanged={() => void batches.reload()} /> : null}
    </div>
  );
}

function BatchView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const toast = useToast();
  const head = useApi(() => importApi.head(id), [id]);
  const [entity, setEntity] = useState<ImportEntityName>('suppliers');
  const [filterEntity, setFilterEntity] = useState<ImportEntityName | 'all'>('all');
  const [filterStatus, setFilterStatus] = useState<ImportRowStatusName | 'all'>('all');
  const [offset, setOffset] = useState(0);
  const rowQuery = { entity: filterEntity === 'all' ? undefined : filterEntity, status: filterStatus === 'all' ? undefined : filterStatus, offset, limit: PAGE };
  const rows = useApi(() => importApi.rows(id, rowQuery), [id, filterEntity, filterStatus, offset]);
  const dups = useApi(() => importApi.rows(id, { duplicate: 'pending', limit: DUP_PAGE }), [id]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (head.error && !head.data) return <ErrorBox error={head.error} onRetry={() => void head.reload()} />;
  if (!head.data) return <Loading />;
  const d = head.data;
  const open = d.batch.status === 'open';
  const s = d.batch.summary;
  const ready = summaryReadiness(d.batch);
  const pv = s.preview;
  const run = async (key: string, fn: () => Promise<ImportBatchDetail | void>, ok?: string) => {
    setBusy(key);
    setError(null);
    try {
      const next = await fn();
      if (next) head.setData(next);
      else await head.reload();
      await Promise.all([rows.reload(), dups.reload()]);
      if (ok) toast(ok);
      onChanged();
    } catch (x) { setError(errorMessage(x)); } finally { setBusy(null); }
  };
  const total = rows.data?.total ?? 0;
  const items = rows.data?.items ?? [];

  return (
    <Card title={imp.batchTitle(d.batch.label ?? imp.untitled, imp.batchStatus[d.batch.status])} className="import-batch"
      actions={open ? <Button size="sm" variant="ghost" icon="refresh" busy={busy === 'reval'} onClick={() => void run('reval', () => importApi.revalidate(id))}>{imp.revalidate}</Button> : null}>
      <div className="stack">
        {open ? (
          <div className="row-end import-upload">
            <Select label={imp.fileKind} value={entity} onChange={(e) => setEntity(e.target.value as ImportEntityName)}>
              {ENTITY_ORDER.map((e) => <option key={e} value={e}>{ENTITY_LABEL[e]}</option>)}
            </Select>
            <span data-testid="import-upload">
              <FileUpload disabled={busy === 'upload'} onFile={(f) => void run('upload', () => importApi.upload(id, entity, f), imp.uploaded(ENTITY_LABEL[entity]))} />
            </span>
            {busy === 'upload' ? <span className="small muted" role="status">{imp.uploading}</span> : null}
          </div>
        ) : null}
        {d.files.length ? (
          <p className="small muted">{imp.files}: {d.files.map((f) => imp.fileLine(ENTITY_LABEL[f.entity], f.fileName, f.rowCount, f.unknownHeaders)).join(' · ')}</p>
        ) : null}

        {pv && s.rows ? (
          <div className="import-preview" aria-label={imp.previewTitle}>
            <p className="small strong">{imp.previewTitle}</p>
            <div className="row-wrap">
              <Pill tone="success">{imp.preview.new} {pv.new.toLocaleString(getLocale())}</Pill>{' '}
              <Pill tone="accent">{imp.preview.merge} {pv.merge.toLocaleString(getLocale())}</Pill>{' '}
              <Pill tone={pv.duplicatePending ? 'warning' : 'neutral'}>{imp.preview.duplicatePending} {pv.duplicatePending.toLocaleString(getLocale())}</Pill>{' '}
              <Pill tone={pv.error ? 'danger' : 'neutral'}>{imp.preview.error} {pv.error.toLocaleString(getLocale())}</Pill>
              {pv.rejected ? <> <Pill tone="purple">{imp.preview.rejected} {pv.rejected.toLocaleString(getLocale())}</Pill></> : null}
            </div>
          </div>
        ) : null}
        <div className="import-stats small" aria-label={imp.summaryLabel}>
          <Pill tone="success">{imp.reviewPills.ok} {s.ok ?? 0}</Pill> <Pill tone="warning">{imp.reviewPills.warning} {s.warning ?? 0}</Pill> <Pill tone="danger">{imp.reviewPills.error} {s.error ?? 0}</Pill>{' '}
          <Pill>{imp.reviewPills.pending} {ready.pending}</Pill> <Pill tone="success">{imp.reviewPills.approved} {ready.approved}</Pill> <Pill tone="purple">{imp.reviewPills.rejected} {ready.rejected}</Pill>
          {s.windowStart ? <span className="small muted">{imp.window(s.windowStart, s.windowMonths ?? 18)}</span> : null}
        </div>
        {s.error ? (
          <div className="row-wrap">
            <Button size="sm" variant="secondary" icon="doc" onClick={() => void importApi.errorRows(id, 'xlsx').catch((x) => toast(errorMessage(x), 'danger'))}>{imp.downloadErrors}</Button>
            <span className="small muted">{imp.downloadErrorsHint}</span>
          </div>
        ) : null}
        <InlineError message={error} />

        {open && (dups.data?.total ?? 0) > 0 ? (
          <DuplicatePanel rows={dups.data!.items} total={dups.data!.total} busy={busy}
            onMergeExact={() => void run('dup-exact', () => importApi.duplicates(id, { mergeExact: true }), imp.dupMergeExactDone)}
            onDecide={(rowId, action, target) => void run(`dup-${rowId}`, () => importApi.duplicates(id, { decisions: [{ rowId, action, target }] }), imp.decisionSaved)} />
        ) : null}

        <div className="row-end import-filters">
          <Select label={imp.filterKind} value={filterEntity} onChange={(e) => { setFilterEntity(e.target.value as ImportEntityName | 'all'); setOffset(0); }}>
            <option value="all">{imp.all}</option>
            {ENTITY_ORDER.map((e) => <option key={e} value={e}>{ENTITY_LABEL[e]}</option>)}
          </Select>
          <Select label={imp.filterStatus} value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value as ImportRowStatusName | 'all'); setOffset(0); }}>
            <option value="all">{imp.all}</option>
            {(['ok', 'warning', 'error'] as const).map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
          </Select>
          {open ? (
            <>
              <Button variant="secondary" icon="check" busy={busy === 'bulk-ok'} onClick={() => void run('bulk-ok', () => importApi.review(id, { action: 'approve', statuses: ['ok'], entity: filterEntity === 'all' ? undefined : filterEntity }))}>{imp.approveOk}</Button>
              <Button variant="secondary" icon="check" busy={busy === 'bulk-warn'} onClick={() => void run('bulk-warn', () => importApi.review(id, { action: 'approve', statuses: ['warning'], entity: filterEntity === 'all' ? undefined : filterEntity }))}>{imp.approveWarn}</Button>
            </>
          ) : null}
        </div>

        <div className="table-wrap">
          <table className="table import-table" aria-label={imp.tableLabel}>
            <thead><tr><th>{imp.th.kind}</th><th className="num">{imp.th.row}</th><th>{imp.th.record}</th><th>{imp.th.status}</th><th>{imp.th.checks}</th><th>{imp.th.review}</th><th /></tr></thead>
            <tbody>
              {groupByStatus(items).map((g) => [
                <tr key={`g-${g.status}`} className="import-group"><th colSpan={7}><Pill tone={STATUS_TONE[g.status]}>{STATUS_LABEL[g.status]} · {g.rows.length}</Pill></th></tr>,
                ...g.rows.flatMap((r) => [
                  <tr key={r.id} data-row-id={r.id} className={`import-row import-row--${r.status}`}>
                    <td className="small">{ENTITY_LABEL[r.entity]}</td>
                    <td className="num">{r.rowNo}</td>
                    <td className="strong">{rowLabel(r)}</td>
                    <td><Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill></td>
                    <td className="small">
                      {r.issues.length ? (
                        <ul className="import-issues">
                          {r.issues.map((i, n) => <li key={n} className={`import-issue import-issue--${i.severity}`}>{importIssueText(i)}</li>)}
                        </ul>
                      ) : <span className="muted">—</span>}
                      {open && r.duplicate?.decision && !r.duplicate.defaulted ? (
                        <Button size="sm" variant="ghost" onClick={() => void run(`dup-${r.id}`, () => importApi.duplicates(id, { decisions: [{ rowId: r.id, action: 'reset' }] }))}>{imp.undoDecision}</Button>
                      ) : null}
                    </td>
                    <td>{r.committedEntityId
                      ? <Pill tone="success">{r.committedAction === 'linked' ? imp.linked : r.committedAction === 'merged' ? imp.merged : imp.imported}</Pill>
                      : <Pill tone={REVIEW_TONE[r.review]}>{imp.review[r.review]}</Pill>}</td>
                    <td className="num nowrap">
                      {open ? (
                        <>
                          {r.status !== 'error' && r.review !== 'approved' && !r.duplicate?.pending ? <Button size="sm" variant="ghost" icon="check" aria-label={imp.approveAria(r.rowNo)} onClick={() => void run(r.id, () => importApi.review(id, { action: 'approve', rowIds: [r.id] }))}>{imp.approve}</Button> : null}
                          {r.review !== 'rejected' ? <Button size="sm" variant="ghost" icon="x" aria-label={imp.rejectAria(r.rowNo)} onClick={() => void run(r.id, () => importApi.review(id, { action: 'reject', rowIds: [r.id] }))}>{imp.reject}</Button> : null}
                          <Button size="sm" variant="ghost" aria-label={imp.editAria(r.rowNo)} onClick={() => setEditing(editing === r.id ? null : r.id)}>{imp.edit}</Button>
                        </>
                      ) : null}
                    </td>
                  </tr>,
                  editing === r.id ? (
                    <tr key={`${r.id}-edit`} className="import-edit"><td colSpan={7}>
                      <RowEditor row={r} onCancel={() => setEditing(null)} onSave={(input) => void run(r.id, async () => { const next = await importApi.editRow(r.id, input); setEditing(null); return next; }, imp.rowSaved)} />
                    </td></tr>
                  ) : null,
                ]),
              ])}
              {!items.length && !rows.loading ? <tr><td colSpan={7} className="muted">{imp.noRows}</td></tr> : null}
            </tbody>
          </table>
        </div>
        {total > PAGE ? (
          <div className="row-end import-pager">
            <span className="small muted">{imp.pager(offset + 1, Math.min(offset + PAGE, total), total)}</span>
            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{imp.prev}</Button>
            <Button size="sm" variant="ghost" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>{imp.next}</Button>
          </div>
        ) : null}

        {d.batch.status === 'committed' && s.committed ? (
          <Callout tone="success" icon="check" title={imp.committedTitle}>
            {Object.entries(s.committed).map(([e, c]) => imp.committedLine(ENTITY_LABEL[e as ImportEntityName], c!)).join(' · ')}
          </Callout>
        ) : null}
        {open ? (
          <div className="import-commit">
            <p className="small">
              {imp.toCommit}: {Object.entries(approvedFromSummary(d.batch)).map(([e, n]) => `${ENTITY_LABEL[e as ImportEntityName]} ${n!.toLocaleString(getLocale())}`).join(', ') || '—'}.
              {' '}{imp.excluded(ready.excluded)}{ready.reason ? ` (${ready.reason})` : ''}
            </p>
            {busy === 'commit' ? <p className="small muted" role="status">{imp.committing}</p> : null}
            <div className="row-end">
              <Button variant="ghost" onClick={() => {
                const reason = window.prompt(imp.abandonPrompt) ?? undefined;
                void run('abandon', async () => { await importApi.abandon(id, reason); }, imp.abandoned);
              }}>{imp.abandon}</Button>
              <Button icon="check" disabled={!ready.canCommit} busy={busy === 'commit'}
                onClick={() => void run('commit', () => importApi.commit(id), imp.committedToast)}>
                {imp.commit(ready.approved)}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/** "Birleştir / Ayrı tut" — one card per undecided row, its best candidates side by side. */
function DuplicatePanel({ rows, total, busy, onMergeExact, onDecide }: {
  rows: ImportRow[]; total: number; busy: string | null;
  onMergeExact: () => void;
  onDecide: (rowId: string, action: 'merge' | 'separate', target?: ImportDuplicateCandidateView['target']) => void;
}) {
  const exact = rows.filter((r) => r.duplicate?.candidates[0]?.confidence === 'exact').length;
  return (
    <section className="import-dups stack" aria-label={imp.dupTitle(total)}>
      <Callout tone="warning" icon="info" title={imp.dupTitle(total)}>{imp.dupHint}</Callout>
      {exact ? (
        <div className="row-end">
          <Button variant="secondary" icon="check" busy={busy === 'dup-exact'} onClick={onMergeExact}>{imp.dupMergeExact(0)}</Button>
        </div>
      ) : null}
      <ul className="import-dup-list">
        {rows.map((r) => (
          <li key={r.id} className="import-dup" data-row-id={r.id}>
            <div className="small">
              <span className="strong">{ENTITY_LABEL[r.entity]} · {imp.dupRow(r.rowNo)}: {rowLabel(r)}</span>
              {' '}<span className="muted">{imp.dupLooksLike}</span>
            </div>
            {r.duplicate!.candidates.map((c, n) => (
              <div key={n} className="row-wrap import-dup__cand">
                <Pill tone={c.confidence === 'exact' ? 'accent' : 'warning'}>{c.confidence === 'exact' ? imp.dupExact : imp.dupProbable}</Pill>
                <span className="small">{candidateLabel(c)} <span className="muted">({duplicateReasonText(c)})</span></span>
                <Button size="sm" variant="secondary" busy={busy === `dup-${r.id}`} onClick={() => onDecide(r.id, 'merge', c.target)}>{imp.merge}</Button>
              </div>
            ))}
            <div className="row-end">
              <Button size="sm" variant="ghost" busy={busy === `dup-${r.id}`} onClick={() => onDecide(r.id, 'separate')}>{imp.separate}</Button>
            </div>
          </li>
        ))}
      </ul>
      {total > rows.length ? <p className="small muted">{imp.dupMore(rows.length, total)}</p> : null}
    </section>
  );
}

function FileUpload({ onFile, disabled }: { onFile: (f: File) => void; disabled?: boolean }) {
  return (
    <label className="btn btn--secondary file-upload">
      <input type="file" accept=".xlsx,.csv" aria-label={imp.uploadAria} disabled={disabled} className="sr-only"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      {imp.upload}
    </label>
  );
}

function RowEditor({ row, onSave, onCancel }: { row: ImportRow; onSave: (input: Record<string, string | number | boolean | null>) => void; onCancel: () => void }) {
  const cols = IMPORT_TEMPLATES[row.entity].columns;
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(cols.map((c) => [c.key, row.input[c.key] == null ? '' : String(row.input[c.key])])));
  const [accredit, setAccredit] = useState(row.data.accredit === true);
  return (
    <div className="stack">
      <div className="form-grid">
        {cols.map((c) => (
          <TextInput key={c.key} label={`${c.label}${c.required ? ' *' : ''}`} hint={c.hint} value={v[c.key] ?? ''} onChange={(e) => setV({ ...v, [c.key]: e.target.value })}
            warn={row.issues.some((i) => i.field === c.key && i.severity !== 'info')} />
        ))}
      </div>
      {row.entity === 'suppliers' ? (
        <Checkbox label={imp.accredit} checked={accredit} onChange={setAccredit} />
      ) : null}
      <div className="row-end">
        <Button variant="ghost" onClick={onCancel}>{imp.cancel}</Button>
        <Button onClick={() => onSave({ ...v, ...(row.entity === 'suppliers' ? { accredit } : {}) })}>{imp.saveAndValidate}</Button>
      </div>
    </div>
  );
}
