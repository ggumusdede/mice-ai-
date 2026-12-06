// v0.5 K-05 devir-teslim (admin): planned (access closes at the chosen time) or urgent (now; Face ID + reason). The package is
// built from data; the recipient marks every project "okudum". One primary action; history collapsed.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { HandoverInput } from '@mice/shared';
import { api, errorMessage } from '../../api/client';
import { useApi } from '../../api/hooks';
import { teamApi } from '../../api/teamClient';
import { biometricAssertion, webauthnSupported } from '../../lib/webauthn';
import { dateTime } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Button, Card, Callout, InlineError, Loading, Pill, Segmented } from '../../components/ui';
import { v6 } from '../../i18n/v06ui';


export function HandoverPage() {
  const toast = useToast();
  const users = useApi(() => api.users.list(), []);
  const list = useApi(() => teamApi.handovers(), []);
  const [mode, setMode] = useState<'planned' | 'urgent'>('planned');
  const [f, setF] = useState({ fromUserId: '', toUserId: '', reason: '', effectiveAt: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!users.data) return <Loading />;
  const active = users.data.filter((u) => u.active);
  const sel = (k: 'fromUserId' | 'toUserId', label: string) => (
    <label className="field">
      <span className="field__label">{label}</span>
      <select className="input select" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">{v6.handX.pick}</option>
        {active.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
      </select>
    </label>
  );
  const start = async (bio: 'webauthn' | 'dev' | null) => {
    setBusy(true);
    setError(null);
    try {
      const b: HandoverInput = { fromUserId: f.fromUserId, toUserId: f.toUserId, mode, reason: f.reason };
      if (mode === 'planned' && f.effectiveAt) b.effectiveAt = new Date(f.effectiveAt).toISOString();
      if (mode === 'urgent') b.biometric = bio === 'webauthn' ? await biometricAssertion() : { method: 'dev' };
      await teamApi.startHandover(b);
      toast(mode === 'urgent' ? v6.handX.urgentDone : v6.handX.plannedDone);
      setF({ fromUserId: '', toUserId: '', reason: '', effectiveAt: '' });
      await list.reload();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const ready = f.fromUserId && f.toUserId && f.fromUserId !== f.toUserId && f.reason.trim();
  return (
    <div className="stack stack--lg">
      <Card title={v6.handX.start}>
        <p className="muted small">{v6.handX.intro}</p>
        <div className="row-wrap">{sel('fromUserId', v6.handX.from)}{sel('toUserId', v6.handX.to)}</div>
        <Segmented label={v6.handX.kind} value={mode} onChange={setMode} options={[{ value: 'planned', label: v6.handX.planned }, { value: 'urgent', label: v6.handX.urgent }]} />
        {mode === 'planned' ? (
          <label className="field"><span className="field__label">{v6.handX.when}</span><input className="input" type="datetime-local" value={f.effectiveAt} onChange={(e) => setF({ ...f, effectiveAt: e.target.value })} /></label>
        ) : <Callout tone="warning" icon="faceid">{v6.handX.urgentHint}</Callout>}
        <label className="field"><span className="field__label">{v6.handX.reason}</span><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder={v6.handX.reasonPlaceholder} /></label>
        <Button icon={mode === 'urgent' ? 'faceid' : 'check'} busy={busy} disabled={!ready} onClick={() => void start(mode === 'urgent' && webauthnSupported() && !import.meta.env.DEV ? 'webauthn' : 'dev')}>
          {mode === 'urgent' ? v6.handX.closeFaceId : v6.handX.plan}
        </Button>
        <InlineError message={error} />
      </Card>
      <Card title={v6.handX.list}>
        {list.data?.length ? (
          <ul className="simple-list">
            {list.data.map((h) => (
              <li key={h.id} className="simple-item">
                <span className="simple-item__main">
                  <span className="simple-item__title">{h.fromName} → {h.toName}</span> <Pill tone={h.status === 'completed' ? 'success' : h.status === 'cancelled' ? 'neutral' : 'accent'}>{v6.handX.status[h.status]}</Pill>
                  <br /><span className="muted small">{h.mode === 'urgent' ? v6.handX.urgent : v6.handX.planned} · {dateTime(h.effectiveAt)} · {v6.handover.readPct(h.readPct)}</span>
                  <div className="progress" aria-label={v6.handover.readPct(h.readPct)}><span style={{ width: `${h.readPct}%` }} /></div>
                </span>
                <Link className="btn btn--secondary btn--sm" to={`/devir/${h.id}`}>{v6.handX.openPackage}</Link>
                {h.status === 'scheduled' ? <Button size="sm" variant="ghost" onClick={async () => { await teamApi.cancelHandover(h.id); await list.reload(); }}>{v6.handX.cancel}</Button> : null}
              </li>
            ))}
          </ul>
        ) : <p className="muted small">{v6.handX.none}</p>}
      </Card>
    </div>
  );
}
