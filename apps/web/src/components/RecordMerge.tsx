// v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı]) — shared UI for the Customers, Suppliers and Contacts admin
// pages: "Olası mükerrerler" card (pairs with plain reasons), a side-by-side compare sheet (pick the record that stays, then
// field by field), a confirmation step, recent merges with undo, the merged-record banner / pill and the "show merged" filter.
// Admin only (the server refuses everyone else with 403 ADMIN_ONLY). Sensitive fields (bank / tax / invoice) have no default
// when the values differ — the admin must choose.
import { useMemo, useState } from 'react';
import type { DuplicateSuggestion, MergeChoice, MergeComparison, MergeFieldView, MergeKind } from '@mice/shared';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { mergeApi } from '../api/mergeClient';
import { useT } from '../i18n';
import { mg } from '../i18n/v06merge';
import { date, dateTime } from '../lib/format';
import { BottomSheet } from './BottomSheet';
import { useToast } from './Toast';
import { Button, Callout, Card, Checkbox, ErrorBox, InlineError, Loading, Pill } from './ui';

type Side = 'a' | 'b';
type Pick = Side | 'both';
const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

function show(f: MergeFieldView, side: Side, kindLabel?: Record<string, string>): string {
  const v = f[side];
  const label = side === 'a' ? f.aLabel : f.bLabel;
  if (label) return label;
  if (isEmpty(v)) return mg.sheet.empty;
  if (f.key === 'contacts' && Array.isArray(v)) {
    return (v as { name?: string; email?: string; phone?: string }[]).map((c) => [c.name, c.email, c.phone].filter(Boolean).join(' · ')).join('; ');
  }
  if (f.key === 'kinds' && Array.isArray(v) && kindLabel) return (v as string[]).map((k) => kindLabel[k] ?? k).join(', ');
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

/** Default side of a field: same / survivor filled → survivor; survivor empty → the other one; sensitive + different → none. */
export function defaultPick(f: MergeFieldView, survivor: Side): Pick | null {
  if (f.same) return survivor;
  if (f.sensitive && !isEmpty(f[other(survivor)])) return null;
  if (isEmpty(f[survivor]) && !isEmpty(f[other(survivor)])) return other(survivor);
  return survivor;
}

function valueOf(f: MergeFieldView, p: Pick): unknown {
  if (p === 'both') return [...(Array.isArray(f.a) ? f.a : []), ...(Array.isArray(f.b) ? f.b : [])];
  return f[p];
}

// ------------------------------------------------------------------ "Olası mükerrerler" card
export function DuplicatesCard({ kind, onChanged }: { kind: MergeKind; onChanged?: () => void }) {
  const toast = useToast();
  const [n, setN] = useState(0);
  const [all, setAll] = useState(false);
  const sug = useApi(() => mergeApi.suggestions(kind), [kind, n]);
  const hist = useApi(() => mergeApi.history({ kind }), [kind, n]);
  const [pair, setPair] = useState<DuplicateSuggestion | null>(null);
  const refresh = () => { setN((x) => x + 1); onChanged?.(); };
  const items = sug.data ?? [];
  const shown = all ? items : items.slice(0, 8);
  return (
    <Card title={mg.card.title} actions={items.length ? <Pill tone="warning">{mg.card.count(items.length)}</Pill> : null}>
      <div className="stack" data-testid={`duplicates-${kind}`}>
        <p className="muted small">{mg.card.intro}</p>
        {sug.error && !sug.data ? <ErrorBox error={sug.error} onRetry={() => void sug.reload()} /> : null}
        {!sug.data && sug.loading ? <Loading /> : null}
        {sug.data && !items.length ? <p className="muted">{mg.card.empty}</p> : null}
        {shown.length ? (
          <ul className="merge-pairs">
            {shown.map((p) => (
              <li key={`${p.a.id}|${p.b.id}`} className="merge-pair" data-testid="merge-pair">
                <div className="merge-pair__names">
                  <span><strong>{p.a.name}</strong>{p.a.detail ? <span className="muted small"> · {p.a.detail}</span> : null}</span>
                  <span className="muted" aria-hidden>↔</span>
                  <span><strong>{p.b.name}</strong>{p.b.detail ? <span className="muted small"> · {p.b.detail}</span> : null}</span>
                </div>
                <div className="chips">
                  <Pill tone={p.confidence === 'exact' ? 'danger' : 'warning'}>{p.confidence === 'exact' ? mg.card.exact : mg.card.probable(Math.round(p.score * 100))}</Pill>
                  {p.reasons.map((r) => <span key={r} className="small muted">{mg.reasons[r] ?? r}</span>)}
                </div>
                <div className="row-end">
                  <Button size="sm" variant="ghost" onClick={async () => {
                    try {
                      await mergeApi.dismiss(kind, p.a.id, p.b.id);
                      toast(mg.card.separated, 'neutral');
                      refresh();
                    } catch (e) {
                      toast(errorMessage(e), 'danger');
                    }
                  }}>{mg.card.separate}</Button>
                  <Button size="sm" variant="secondary" icon="link" onClick={() => setPair(p)}>{mg.card.compare}</Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {!all && items.length > shown.length ? <div className="row-end"><Button variant="ghost" size="sm" onClick={() => setAll(true)}>{mg.card.count(items.length)}</Button></div> : null}
        <details className="merge-history">
          <summary>{mg.card.history}</summary>
          {hist.data && !hist.data.length ? <p className="muted small">{mg.card.historyEmpty}</p> : null}
          <ul className="merge-pairs">
            {(hist.data ?? []).slice(0, 20).map((h) => {
              const moved = Object.values(h.repointed).reduce((a, b) => a + b, 0);
              return (
                <li key={h.id} className="merge-pair" data-testid="merge-history-row">
                  <div className="merge-pair__names"><span>{mg.history.merged(h.mergedName, h.survivorName)}</span></div>
                  <div className="muted small">{mg.history.by(h.mergedByName ?? '—', dateTime(h.mergedAt))}{moved ? ` · ${mg.history.repointed(moved)}` : ''}</div>
                  <div className="row-end">
                    {h.undoAvailable ? (
                      <Button size="sm" variant="secondary" onClick={async () => {
                        try {
                          await mergeApi.undo(h.id);
                          toast(`${mg.history.undoDone} ${mg.history.undoKeepsValues}`);
                          refresh();
                        } catch (e) {
                          toast(errorMessage(e), 'danger');
                        }
                      }}>{mg.history.undo}</Button>
                    ) : <span className="muted small">{h.undoBlockedReason ? mg.history.blocked[h.undoBlockedReason] : ''}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </details>
      </div>
      {pair ? <CompareSheet kind={kind} aId={pair.a.id} bId={pair.b.id} onClose={() => setPair(null)} onMerged={() => { setPair(null); refresh(); }} /> : null}
    </Card>
  );
}

// ------------------------------------------------------------------ side-by-side compare sheet
export function CompareSheet({ kind, aId, bId, onClose, onMerged }: { kind: MergeKind; aId: string; bId: string; onClose: () => void; onMerged: () => void }) {
  const cmp = useApi(() => mergeApi.compare(kind, aId, bId), [kind, aId, bId]);
  return (
    <BottomSheet open onClose={onClose} title={mg.sheet.title} size="lg">
      {cmp.error && !cmp.data ? <ErrorBox error={cmp.error} onRetry={() => void cmp.reload()} /> : null}
      {!cmp.data ? <Loading /> : <CompareBody kind={kind} cmp={cmp.data} onMerged={onMerged} />}
    </BottomSheet>
  );
}

function CompareBody({ kind, cmp, onMerged }: { kind: MergeKind; cmp: MergeComparison; onMerged: () => void }) {
  const toast = useToast();
  const kl: Record<string, string> = useT().serviceKind;
  // the older record stays by default (fewer links to move)
  const [survivor, setSurvivor] = useState<Side>('a');
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveContacts, setMoveContacts] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const side = { a: cmp.a, b: cmp.b };
  const merged = other(survivor);
  const effective = (f: MergeFieldView): Pick | null => picks[f.key] ?? defaultPick(f, survivor);
  const missing = cmp.fields.filter((f) => effective(f) === null);
  const changes = useMemo(() => cmp.fields.filter((f) => {
    const p = picks[f.key] ?? defaultPick(f, survivor);
    return p !== null && JSON.stringify(valueOf(f, p) ?? null) !== JSON.stringify(f[survivor] ?? null) && !(isEmpty(valueOf(f, p)) && isEmpty(f[survivor]));
  }).length, [cmp.fields, picks, survivor]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const choices: Record<string, MergeChoice> = {};
      for (const f of cmp.fields) {
        const p = picks[f.key];
        if (!p) continue;
        choices[f.key] = p === 'both' ? 'both' : p === survivor ? 'survivor' : 'merged';
      }
      const r = await mergeApi.merge({ kind, survivorId: side[survivor].id, mergedId: side[merged].id, choices, moveOpenProjects: moveOpen, moveContacts });
      toast([r.undoAvailable ? mg.sheet.done : mg.sheet.doneNoUndo, r.staleDocuments ? mg.sheet.staleDocs(r.staleDocuments) : ''].filter(Boolean).join(' '));
      onMerged();
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const openCount = side[merged].openProjects;
  return (
    <div className="stack" data-testid="merge-sheet">
      <fieldset className="merge-sides">
        <legend className="field__label">{mg.sheet.survivor}</legend>
        {(['a', 'b'] as const).map((s) => (
          <label key={s} className={`merge-side ${survivor === s ? 'is-active' : ''}`}>
            <span className="check check--inline">
              <input type="radio" name="merge-survivor" checked={survivor === s} onChange={() => { setSurvivor(s); setConfirming(false); }} />
              <strong>{side[s].name}</strong>
            </span>
            <span className="muted small">{s === 'a' ? mg.sheet.recordA : mg.sheet.recordB}{side[s].createdAt ? ` · ${mg.sheet.created(date(side[s].createdAt))}` : ''}</span>
            {kind !== 'contact' ? <span className="small">{mg.sheet.openProjects(side[s].openProjects)} · {mg.sheet.closedProjects(side[s].closedProjects)}</span> : null}
            <span className="small">{mg.sheet.linkedContacts(side[s].linkedContacts)}</span>
            {survivor === s ? <span className="small strong">{mg.sheet.keep}</span> : null}
          </label>
        ))}
      </fieldset>
      <p className="muted small">{mg.sheet.survivorHint}</p>

      <div className="table-wrap">
        <table className="table merge-table">
          <thead>
            <tr>
              <th scope="col">{mg.sheet.field}</th>
              <th scope="col">{side.a.name}</th>
              <th scope="col">{side.b.name}</th>
            </tr>
          </thead>
          <tbody>
            {cmp.fields.map((f) => {
              if (f.same && isEmpty(f.a)) return null;
              const p = effective(f);
              const cell = (s: Side) => (f.same ? (
                <td className="small">{show(f, s, kl)} {s === 'b' ? <span className="muted">({mg.sheet.same})</span> : null}</td>
              ) : (
                <td className={`small ${p === s ? 'merge-cell--picked' : ''}`}>
                  <label className="check check--inline">
                    <input type="radio" name={`merge-f-${f.key}`} checked={p === s} onChange={() => setPicks((x) => ({ ...x, [f.key]: s }))} aria-label={`${mg.fields[f.key] ?? f.key}: ${show(f, s, kl)}`} />
                    <span>{show(f, s, kl)}</span>
                  </label>
                </td>
              ));
              return (
                <tr key={f.key} className={!f.same && p === null ? 'merge-row--missing' : undefined} data-testid={`merge-field-${f.key}`}>
                  <th scope="row" className="small">
                    {mg.fields[f.key] ?? f.key}
                    {f.sensitive ? <> <Pill tone="purple" icon="shield">{mg.sheet.sensitive}</Pill></> : null}
                    {f.list && !f.same && !isEmpty(f.a) && !isEmpty(f.b) ? (
                      <label className="check check--inline small">
                        <input type="radio" name={`merge-f-${f.key}`} checked={p === 'both'} onChange={() => setPicks((x) => ({ ...x, [f.key]: 'both' }))} />
                        <span>{mg.sheet.both}</span>
                      </label>
                    ) : null}
                  </th>
                  {cell('a')}
                  {cell('b')}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cmp.fields.some((f) => f.sensitive && !f.same) ? <p className="muted small">{mg.sheet.sensitiveHint}</p> : null}

      {kind !== 'contact' ? (
        <div className="stack stack--sm">
          <Checkbox label={mg.sheet.moveContacts} checked={moveContacts} onChange={setMoveContacts} />
          <Checkbox label={`${mg.sheet.moveOpen} (${mg.sheet.openProjects(openCount)})`} hint={mg.sheet.moveOpenHint[kind]} checked={moveOpen} onChange={setMoveOpen} />
        </div>
      ) : null}
      <Callout icon="info">
        <span className="small">{mg.sheet.history}</span>
        <span className="small">{mg.sheet.undoNote}</span>
      </Callout>
      <InlineError message={error} />
      {missing.length ? <p className="text-danger small" role="status">{mg.sheet.chooseRequired(missing.length)}</p> : null}
      {confirming ? (
        <Callout tone="warning" icon="alert" title={mg.sheet.confirmTitle}>
          <span>{mg.sheet.confirm(side[merged].name, side[survivor].name)}</span>
          <span className="small">{mg.sheet.confirmChanges(changes)}</span>
          <div className="row-end">
            <Button variant="ghost" onClick={() => setConfirming(false)}>{mg.sheet.back}</Button>
            <Button busy={busy} onClick={() => void submit()}>{mg.sheet.confirmYes}</Button>
          </div>
        </Callout>
      ) : (
        <div className="row-end">
          <Button disabled={missing.length > 0} onClick={() => setConfirming(true)}>{mg.sheet.merge}</Button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ merged-record marker
export function MergedBanner({ name, onOpen }: { name: string | null | undefined; onOpen?: () => void }) {
  return (
    <Callout tone="warning" icon="link">
      <span data-testid="merged-banner">{mg.banner.mergedInto(name ?? '—')}</span>
      {onOpen ? <button type="button" className="link-btn" onClick={onOpen}>{mg.banner.open}</button> : null}
    </Callout>
  );
}

export function MergedPill({ name }: { name?: string | null }) {
  return <Pill tone="neutral" icon="link" title={name ? mg.banner.mergedInto(name) : undefined}>{mg.banner.pill}{name ? ` → ${name}` : ''}</Pill>;
}

export function ShowMergedToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <Checkbox label={mg.showMerged} checked={value} onChange={onChange} />;
}
