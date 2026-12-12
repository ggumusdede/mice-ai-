// v0.6 K-1 (docs/12 K-1) — iş kişisi iletişim verisinin gizliliği, shared UI pieces:
//   * masked values are plain text (no copy button); "Göster" reveals ONE record (server-audited, daily limit);
//   * revealed values appear in a single-record box — lists never offer bulk select / "copy all";
//   * export buttons appear only when the server says canExport (admin or an active "toplu veri erişimi" grant).
// A browser cannot truly prevent copying (docs/09 K-1) — the real controls are server-side.
import { useState } from 'react';
import type { ContactPrivacyStatus, ContactRecordKind, ContactRevealResult, User } from '@mice/shared';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { privacyApi, type ExportList } from '../api/privacyClient';
import { pv } from '../i18n/v06privacy';
import { dateTime } from '../lib/format';
import { useToast } from './Toast';
import { Button, Pill } from './ui';

export function usePrivacyStatus() {
  return useApi(() => privacyApi.me(), []);
}

function revealedLines(r: ContactRevealResult): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(r.values)) {
    if (k === 'contacts' && Array.isArray(v)) {
      for (const c of v as { name?: string; email?: string; phone?: string }[]) out.push([c.name, c.email, c.phone].filter(Boolean).join(' · '));
    } else if (typeof v === 'string' && v) out.push(`${pv.fields[k] ?? k}: ${v}`);
  }
  return out;
}

/** "Göster" for one masked record; shows the clear values in place until "Gizle". */
export function RevealButton({ kind, id, name, onRevealed }: { kind: ContactRecordKind; id: string; name: string; onRevealed?: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<ContactRevealResult | null>(null);
  if (shown) {
    return (
      <span className="pii-revealed" data-testid="pii-revealed">
        {revealedLines(shown).map((l, i) => <span key={i} className="small pii-revealed__line">{l}</span>)}
        {shown.remainingToday !== null ? <span className="muted small">{pv.remaining(shown.remainingToday)}</span> : null}
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setShown(null); }}>{pv.hide}</Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="ghost" icon="shield" busy={busy} aria-label={pv.revealAria(name)} onClick={async (e) => {
      e.stopPropagation();
      setBusy(true);
      try {
        setShown(await privacyApi.reveal(kind, id));
        onRevealed?.();
      } catch (err) {
        toast(errorMessage(err), 'danger');
      } finally {
        setBusy(false);
      }
    }}>{pv.reveal}</Button>
  );
}

/** Masked marker next to a masked value (no copy affordance). */
export function MaskedPill() {
  return <Pill tone="neutral" title={pv.maskedHint}>{pv.masked}</Pill>;
}

/** List export (XLSX / CSV) — rendered only when the server allows it. */
export function ExportButtons({ list, status }: { list: ExportList; status: ContactPrivacyStatus | undefined }) {
  const toast = useToast();
  if (!status?.canExport) return null;
  const run = (format: 'xlsx' | 'csv') => privacyApi.exportList(list, format).catch((e) => toast(errorMessage(e), 'danger'));
  return (
    <span className="row-inline" title={!status.isAdmin && status.bulkDataAccessUntil ? pv.exportViaGrant(dateTime(status.bulkDataAccessUntil)) : undefined}>
      <Button size="sm" variant="secondary" icon="upload" onClick={() => void run('xlsx')}>{pv.exportXlsx}</Button>
      <Button size="sm" variant="ghost" onClick={() => void run('csv')}>{pv.exportCsv}</Button>
    </span>
  );
}

/** Admin: give / revoke a time-limited "toplu veri erişimi" (P-2 pattern; audited server-side). */
export function BulkAccessControl({ user, maxDays, onSaved }: { user: User; maxDays: number; onSaved: (u: User) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const active = !!user.bulkDataAccessUntil && Date.parse(user.bulkDataAccessUntil) > Date.now();
  const defaultUntil = () => {
    const d = new Date(Date.now() + 86_400_000); // one day by default (max: the bulkDataAccessMaxDays rule)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const [until, setUntil] = useState(defaultUntil);
  const save = async (v: string | null) => {
    setBusy(true);
    try {
      const u = await privacyApi.grant(user.id, v ? new Date(v).toISOString() : null);
      toast(pv.grant.saved);
      onSaved(u);
    } catch (e) {
      toast(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="row-inline" title={pv.grant.hint(maxDays)}>
      {active ? <Pill tone="warning" icon="shield">{pv.grant.active(dateTime(user.bulkDataAccessUntil!))}</Pill> : <span className="muted small">{pv.grant.none}</span>}
      {active ? (
        <Button size="sm" variant="ghost" busy={busy} onClick={() => void save(null)}>{pv.grant.revoke}</Button>
      ) : (
        <>
          <label className="sr-only" htmlFor={`bulk-${user.id}`}>{pv.grant.until}</label>
          <input id={`bulk-${user.id}`} className="input input--sm" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
          <Button size="sm" variant="secondary" busy={busy} disabled={!until} onClick={() => void save(until)}>{pv.grant.give}</Button>
        </>
      )}
    </span>
  );
}
