// docs/12 plan 5 — haftalık "Kapora önce istisnaları": müşteri kaporası gelmeden tedarikçiye ödeme talebi (gerekçe + Face ID onayı).
// Yönetici (ve salt okuma mali müşavir) haftayı seçer; her satırda proje, tedarikçi, tutar, eksik kapora, gerekçe, isteyen ve onaylayan.
// Sade: tek liste, hafta okları, 390 px'te kart görünümü.
import { L } from '../i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DepositFirstException } from '@mice/shared';
import { useApi } from '../api/hooks';
import { v05cApi } from '../api/v05cClient';
import { PageHeader } from '../components/AppShell';
import { Icon } from '../components/Icon';
import { Card, EmptyState, ErrorBox, Loading, Pill, Stat, type Tone } from '../components/ui';
import { date, dateTime, money, moneyDetail, todayISO, weekStartISO } from '../lib/format';
import { v6 } from '../i18n/v06ui';

function addDays(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  return todayISO(new Date(y, m - 1, d + days));
}
const shiftWeek = (iso: string, weeks: number) => weekStartISO(new Date(`${addDays(iso, weeks * 7)}T12:00:00`));

const STATUS_TONE: Record<DepositFirstException['decisionStatus'], Tone> = { open: 'warning', approved: 'success', rejected: 'danger', other: 'neutral' };

export function DepositExceptionsPage() {
  const [week, setWeek] = useState(() => weekStartISO());
  const res = useApi(() => v05cApi.depositExceptions(week), [week]);
  const r = res.data;
  const thisWeek = weekStartISO();
  return (
    <div className="page">
      <PageHeader
        title={v6.finPage.depositExceptions}
        actions={
          <div className="weekpicker" role="group" aria-label="Hafta">
            <button type="button" className="icon-btn" aria-label={v6.weekly.prevWeek} onClick={() => setWeek((w) => shiftWeek(w, -1))}><Icon name="chevronLeft" /></button>
            <span className="weekpicker__label">{date(week, { day: 'numeric', month: 'short' })} – {date(addDays(week, 6), { day: 'numeric', month: 'short', year: 'numeric' })}</span>
            <button type="button" className="icon-btn" aria-label={L('Sonraki hafta', 'Next week')} disabled={week >= thisWeek} onClick={() => setWeek((w) => shiftWeek(w, 1))}><Icon name="chevronRight" /></button>
          </div>
        }
      />
      <p className="muted small">{v6.dep.intro}</p>
      {res.error ? <ErrorBox error={res.error} onRetry={() => void res.reload()} /> : null}
      {res.loading && !r ? <Loading /> : null}
      {r ? (
        <div className="stack stack--lg" data-testid="deposit-exceptions">
          <Card>
            <div className="stats">
              <Stat label={v6.dep.count} value={r.summary.count} tone={r.summary.count ? 'warning' : undefined} />
              <Stat label={v6.dep.approved} value={r.summary.approved} />
              <Stat label={v6.dep.pending} value={r.summary.pending} tone={r.summary.pending ? 'warning' : undefined} />
              <Stat label={v6.dep.total} value={money(r.summary.totalBase, r.summary.baseCurrency)} />
            </div>
          </Card>
          {r.items.length ? (
            <ul className="stack stack--sm plain-list">
              {r.items.map((x) => (
                <li key={x.entryId}>
                  <Card>
                    <div className="stack stack--sm">
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <strong>
                          {x.projectId ? <Link to={`/projeler/${x.projectId}/finance`} className="mono">{x.projectCode}</Link> : '—'}
                          {x.customerName ? <span className="muted"> · {x.customerName}</span> : null}
                        </strong>
                        <Pill tone={STATUS_TONE[x.decisionStatus]}>{v6.dep.status[x.decisionStatus]}</Pill>
                      </div>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <span>{x.supplierName ?? '—'}</span>
                        <strong className="num">{moneyDetail(x.amount, x.currency)}</strong>
                      </div>
                      {x.missingDeposit != null ? <span className="small muted">{v6.dep.missing}: {moneyDetail(x.missingDeposit, x.baseCurrency)}</span> : null}
                      <p className="small"><strong>{v6.dep.reasonLabel}:</strong> {x.reason}</p>
                      <span className="small muted">
                        {v6.dep.requestedBy}: {x.requestedBy ?? '—'} · {dateTime(x.requestedAt)}
                        {x.approvedBy ? ` · ${x.decisionStatus === 'rejected' ? v6.dep.rejectedBy : v6.dep.approvedBy}: ${x.approvedBy}${x.approvedAt ? ` (${dateTime(x.approvedAt)})` : ''}` : ''}
                      </span>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon="check" title={v6.dep.none} />}
        </div>
      ) : null}
    </div>
  );
}
