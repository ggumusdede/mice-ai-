// docs/12 plan 5 — haftalık "Kapora önce istisnaları": müşteri kaporası gelmeden tedarikçiye ödeme talebi (gerekçe + Face ID onayı).
// Yönetici (ve salt okuma mali müşavir) haftayı seçer; her satırda proje, tedarikçi, tutar, eksik kapora, gerekçe, isteyen ve onaylayan.
// Sade: tek liste, hafta okları, 390 px'te kart görünümü.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DepositFirstException } from '@mice/shared';
import { useApi } from '../api/hooks';
import { v05cApi } from '../api/v05cClient';
import { PageHeader } from '../components/AppShell';
import { Icon } from '../components/Icon';
import { Card, EmptyState, ErrorBox, Loading, Pill, Stat, type Tone } from '../components/ui';
import { date, dateTime, money, moneyDetail, todayISO, weekStartISO } from '../lib/format';

function addDays(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  return todayISO(new Date(y, m - 1, d + days));
}
const shiftWeek = (iso: string, weeks: number) => weekStartISO(new Date(`${addDays(iso, weeks * 7)}T12:00:00`));

const STATUS: Record<DepositFirstException['decisionStatus'], { label: string; tone: Tone }> = {
  open: { label: 'Onay bekliyor', tone: 'warning' },
  approved: { label: 'Onaylandı', tone: 'success' },
  rejected: { label: 'Reddedildi', tone: 'danger' },
  other: { label: 'Kapandı', tone: 'neutral' },
};

export function DepositExceptionsPage() {
  const [week, setWeek] = useState(() => weekStartISO());
  const res = useApi(() => v05cApi.depositExceptions(week), [week]);
  const r = res.data;
  const thisWeek = weekStartISO();
  return (
    <div className="page">
      <PageHeader
        title="Kapora önce istisnaları"
        actions={
          <div className="weekpicker" role="group" aria-label="Hafta">
            <button type="button" className="icon-btn" aria-label="Önceki hafta" onClick={() => setWeek((w) => shiftWeek(w, -1))}><Icon name="chevronLeft" /></button>
            <span className="weekpicker__label">{date(week, { day: 'numeric', month: 'short' })} – {date(addDays(week, 6), { day: 'numeric', month: 'short', year: 'numeric' })}</span>
            <button type="button" className="icon-btn" aria-label="Sonraki hafta" disabled={week >= thisWeek} onClick={() => setWeek((w) => shiftWeek(w, 1))}><Icon name="chevronRight" /></button>
          </div>
        }
      />
      <p className="muted small">Müşterinin kaporası gelmeden tedarikçiye yapılan ödeme talepleri. Her biri gerekçeyle istendi ve yönetici Face ID ile onayladı (ya da bekliyor).</p>
      {res.error ? <ErrorBox error={res.error} onRetry={() => void res.reload()} /> : null}
      {res.loading && !r ? <Loading /> : null}
      {r ? (
        <div className="stack stack--lg" data-testid="deposit-exceptions">
          <Card>
            <div className="stats">
              <Stat label="İstisna" value={r.summary.count} tone={r.summary.count ? 'warning' : undefined} />
              <Stat label="Onaylanan" value={r.summary.approved} />
              <Stat label="Bekleyen" value={r.summary.pending} tone={r.summary.pending ? 'warning' : undefined} />
              <Stat label="Toplam" value={money(r.summary.totalBase, r.summary.baseCurrency)} />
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
                        <Pill tone={STATUS[x.decisionStatus].tone}>{STATUS[x.decisionStatus].label}</Pill>
                      </div>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <span>{x.supplierName ?? '—'}</span>
                        <strong className="num">{moneyDetail(x.amount, x.currency)}</strong>
                      </div>
                      {x.missingDeposit != null ? <span className="small muted">Gelmeyen kapora: {moneyDetail(x.missingDeposit, x.baseCurrency)}</span> : null}
                      <p className="small"><strong>Gerekçe:</strong> {x.reason}</p>
                      <span className="small muted">
                        İsteyen: {x.requestedBy ?? '—'} · {dateTime(x.requestedAt)}
                        {x.approvedBy ? ` · ${x.decisionStatus === 'rejected' ? 'Reddeden' : 'Onaylayan'}: ${x.approvedBy}${x.approvedAt ? ` (${dateTime(x.approvedAt)})` : ''}` : ''}
                      </span>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon="check" title="Bu hafta kapora önce istisnası yok" />}
        </div>
      ) : null}
    </div>
  );
}
