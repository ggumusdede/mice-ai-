// v0.5 S-10 / S-11 / S-12 / S-14 "Benim panom": own figures only (no names, no ranking), optional estimated bonus, the agency's
// promise-keeping score, handovers to me, my quiet hours. Plain, one card per topic.
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { teamApi } from '../api/teamClient';
import { useAuth } from '../auth/AuthContext';
import { PageHeader } from '../components/AppShell';
import { Card, ErrorBox, InlineError, Loading, Stat } from '../components/ui';
import { eur, pct } from '../lib/format';
import { v6 } from '../i18n/v06ui';

export function MyDashboardPage() {
  const { user } = useAuth();
  const perf = useApi(() => teamApi.myPerformance(), []);
  const promise = useApi(() => (user?.role === 'field' ? Promise.resolve(null) : teamApi.promiseKeeping()), [user?.role]);
  const handovers = useApi(() => teamApi.handovers(), []);
  const mineHandovers = (handovers.data ?? []).filter((h) => h.toUserId === user?.id && h.status !== 'cancelled');
  const r = perf.data?.row;
  return (
    <div className="page mobile-page">
      <PageHeader title={v6.my.title} subtitle={perf.data ? `${perf.data.from} – ${perf.data.to}${perf.data.teamName ? ` · ${perf.data.teamName}` : ''}` : undefined} />
      <div className="stack stack--lg">
        {mineHandovers.length ? (
          <Card title={v6.my.handedOver}>
            <ul className="simple-list">
              {mineHandovers.map((h) => (
                <li key={h.id} className="simple-item">
                  <span className="simple-item__main">{v6.my.handoverLine(h.fromName, h.package.projects.length, h.readPct)}</span>
                  <Link className="btn btn--primary btn--sm" to={`/devir/${h.id}`}>{v6.my.openPackage}</Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        {perf.error && !perf.data ? <ErrorBox error={perf.error} onRetry={() => void perf.reload()} /> : null}
        {!perf.data && perf.loading ? <Loading /> : null}
        {perf.data ? (
          <Card title={v6.my.ownFigures}>
            {r ? (
              <div className="rules-grid">
                <Stat label={v6.my.requests} value={r.requests} />
                <Stat label={v6.my.quotesSent} value={r.quotesSent} />
                <Stat label={v6.my.wonLost} value={`${r.won} / ${r.lost}`} />
                <Stat label={v6.my.winRate} value={r.winRate == null ? '—' : pct(r.winRate)} />
                <Stat label={v6.my.avgQuote} value={r.avgQuoteBusinessHours ?? '—'} sub={v6.my.target(r.quoteTargetBusinessHours)} />
                {r.realizedProfitEur != null ? <Stat label={v6.my.realized} value={eur(r.realizedProfitEur)} /> : null}
              </div>
            ) : <p className="muted small">{v6.my.noRecords}</p>}
            {perf.data.estimatedBonus ? (
              <div className="stack-sm">
                <Stat label={v6.my.estimatedBonus} value={eur(perf.data.estimatedBonus.amount)} tone="accent" />
                <p className="muted small">{perf.data.estimatedBonus.explanation}</p>
              </div>
            ) : null}
            <p className="muted small">{perf.data.note} {v6.my.noRanking}</p>
          </Card>
        ) : null}
        {promise.data ? (
          <Card title={v6.my.promiseTitle}>
            <p className="big-number">{promise.data.agency.score == null ? '—' : `${promise.data.agency.score}/100`}</p>
            <p className="muted small">{v6.my.promiseText(`${promise.data.agency.paymentsOnTime}/${promise.data.agency.paymentsDue}`, `${promise.data.agency.optionsHandled}/${promise.data.agency.optionsDue}`)} {promise.data.note}</p>
          </Card>
        ) : null}
        <QuietHoursCard />
        <p className="small"><Link to="/olcum">{v6.my.measures}</Link></p>
      </div>
    </div>
  );
}

function QuietHoursCard() {
  const pref = useApi(() => teamApi.myPreferences(), []);
  const [error, setError] = useState<string | null>(null);
  if (!pref.data) return null;
  const own = pref.data.quietHours;
  const eff = own ?? pref.data.agencyQuietHours;
  const save = async (q: typeof own) => {
    setError(null);
    try { pref.setData(await teamApi.setMyPreferences(q)); } catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Card title={v6.my.notifications}>
      <label className="row">
        <input type="checkbox" checked={eff.enabled} onChange={(e) => void save({ ...eff, enabled: e.target.checked })} />
        <span>{v6.my.quiet} {eff.enabled ? `(${eff.start}–${eff.end})` : ''}<br /><span className="muted small">{v6.my.quietHint}</span></span>
      </label>
      {eff.enabled ? (
        <span className="row">
          <input aria-label={v6.my.from} className="input" type="time" value={eff.start} onChange={(e) => void save({ ...eff, start: e.target.value })} />
          <input aria-label={v6.my.to} className="input" type="time" value={eff.end} onChange={(e) => void save({ ...eff, end: e.target.value })} />
        </span>
      ) : null}
      {own ? <button type="button" className="link-btn small" onClick={() => void save(null)}>{v6.my.backToAgency}</button> : null}
      <InlineError message={error} />
    </Card>
  );
}
