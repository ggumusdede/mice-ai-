// PRD v0.5 §20.9 prim paneli — yalnız acenta sahibi / yönetici (düzenler, onaylar) ve mali müşavir (salt okuma).
// Taban: tahsil edilmiş gerçekleşen kâr. Onaylanan prim kesinleşir (değiştirilemez, denetim kaydında).
import { useState } from 'react';
import type { BonusLine, BonusProjectRow } from '@mice/shared';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { v05bApi } from '../api/v05bClient';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../components/Toast';
import { Button, Callout, Card, EmptyState, ErrorBox, InlineError, Loading, Pill } from '../components/ui';
import { money } from '../lib/format';
import { biometricAssertion, webauthnSupported } from '../lib/webauthn';
import { hapticSuccess } from '../lib/platform';

const pct = (v: number) => `%${Math.round(v * 1000) / 10}`;

export function BonusPage() {
  const { user } = useAuth();
  const res = useApi(() => v05bApi.bonusPanel(), []);
  if (user && user.role !== 'admin' && user.role !== 'accountant') return <EmptyState icon="info" title="Bu sayfa yalnız yönetici ve mali müşavir içindir" />;
  if (res.loading && !res.data) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} onRetry={res.reload} />;
  const panel = res.data!;
  const open = panel.projects.filter((p) => p.outcome === 'open');
  const done = panel.projects.filter((p) => p.outcome !== 'open');
  return (
    <div className="page stack stack--lg">
      <header className="page__head">
        <h1>Prim</h1>
        <p className="muted">Taban: tahsil edilmiş gerçekleşen kâr. Bu sayfayı yalnız yönetici ve mali müşavir görür; primi alacak kişi dahil kimse göremez.</p>
      </header>
      {!panel.canEdit ? <Callout tone="neutral" icon="info">Salt okuma — mali müşavir görünümü. Her açılış denetim kaydına yazılır.</Callout> : null}
      <RuleCard panel={panel} onSaved={res.reload} />
      <Card title="Kesinleşmeyi bekleyen projeler">
        {done.length ? <div className="stack">{done.map((p) => <ProjectBonus key={p.projectId} row={p} canEdit={panel.canEdit} hasRule={!!panel.rule} onChange={res.reload} />)}</div>
          : <p className="muted">Kazanılmış / kapanmış proje yok.</p>}
      </Card>
      {panel.canEdit && open.length ? (
        <Card title="Açık projeler — payları proje açılışında girin">
          <div className="stack">{open.map((p) => <ProjectBonus key={p.projectId} row={p} canEdit hasRule={!!panel.rule} onChange={res.reload} />)}</div>
        </Card>
      ) : null}
    </div>
  );
}

function RuleCard({ panel, onSaved }: { panel: { rule: { name: string; rate: number; minProjectProfit: number } | null; canEdit: boolean }; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [open, setOpen] = useState(!panel.rule);
  const [name, setName] = useState(panel.rule?.name ?? 'Standart prim');
  const [rate, setRate] = useState(String(panel.rule ? panel.rule.rate * 100 : 10));
  const [min, setMin] = useState(String(panel.rule?.minProjectProfit ?? 0));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await v05bApi.createBonusRule({ name: name.trim(), rate: Number(rate) / 100, minProjectProfit: Number(min) || 0 });
      toast('Prim kuralı kaydedildi');
      setOpen(false);
      await onSaved();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Card title="Prim kuralı" actions={panel.canEdit && panel.rule ? <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>{open ? 'Kapat' : 'Değiştir'}</Button> : null}>
      {panel.rule ? <p><strong>{panel.rule.name}</strong>: tahsil edilmiş kârın {pct(panel.rule.rate)}'i, kişilerin pay oranına göre paylaştırılır{panel.rule.minProjectProfit ? ` (proje kârı en az ${money(panel.rule.minProjectProfit)})` : ''}.</p>
        : <p className="muted">Henüz kural yok.</p>}
      {panel.canEdit && open ? (
        <div className="stack">
          <label className="field"><span className="field__label">Kural adı</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span className="field__label">Prim oranı (%) — tahsil edilmiş kâr üzerinden</span><input className="input" type="number" min={0} max={100} step="0.5" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
          <details className="more"><summary>Gelişmiş: asgari proje kârı</summary>
            <label className="field"><span className="field__label">Asgari proje kârı (bunun altında prim yok)</span><input className="input" type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} /></label>
          </details>
          <InlineError message={err} />
          <Button busy={busy} disabled={!name.trim() || !(Number(rate) >= 0)} onClick={() => void save()}>Kuralı kaydet</Button>
          <p className="muted small">Eski kural silinmez; yeni sürüm olarak saklanır.</p>
        </div>
      ) : null}
    </Card>
  );
}

function ProjectBonus({ row, canEdit, hasRule, onChange }: { row: BonusProjectRow; canEdit: boolean; hasRule: boolean; onChange: () => Promise<void> }) {
  const [editShares, setEditShares] = useState(false);
  return (
    <div className="simple-item" data-project={row.code}>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <span className="simple-item__main"><strong>{row.title || row.code}</strong>{row.title ? <><br /><span className="mono muted small">{row.code}</span></> : null}</span>
        {row.outcome !== 'open' ? <span className="muted small">Tahsil edilmiş kâr: <strong>{money(row.base, row.currency)}</strong> · tahsilat {pct(row.collectedRatio)}</span> : null}
      </div>
      {row.lines.length ? (
        <ul className="plain-list">
          {row.lines.map((l) => <PersonLine key={l.userId} row={row} line={l} canEdit={canEdit && row.outcome !== 'open' && hasRule} onChange={onChange} />)}
        </ul>
      ) : <p className="muted small">Pay oranı girilmemiş.</p>}
      {row.outcome !== 'open' && row.blockers.length && row.lines.length ? <p className="muted small">Henüz onaylanamaz: {row.blockers.join(' · ')}</p> : null}
      {canEdit ? (
        editShares ? <SharesEditor row={row} onDone={async () => { setEditShares(false); await onChange(); }} />
          : <Button variant="ghost" size="sm" onClick={() => setEditShares(true)}>Payları düzenle</Button>
      ) : null}
    </div>
  );
}

function PersonLine({ row, line, canEdit, onChange }: { row: BonusProjectRow; line: BonusLine; canEdit: boolean; onChange: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const final = line.award?.decision === 'approved';
  const decide = async (decision: 'approved' | 'declined') => {
    setBusy(true);
    setErr(null);
    try {
      const biometric = decision === 'approved' ? (webauthnSupported() && !import.meta.env.DEV ? await biometricAssertion() : { method: 'dev' }) : undefined;
      await v05bApi.decideBonus({ projectId: row.projectId, userId: line.userId, decision, note: note.trim() || undefined, biometric });
      if (decision === 'approved') void hapticSuccess(); // store app: short confirmation tap (no-op on web)
      toast(decision === 'approved' ? 'Prim onaylandı ve kesinleşti' : 'Karar kaydedildi');
      await onChange();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <li className="stack" style={{ gap: 4 }} data-person={line.fullName}>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <span>{line.fullName} · pay %{line.sharePct}</span>
        {final ? <Pill tone="success" icon="check">Kesinleşti · {money(line.award!.amount, line.award!.currency)}</Pill>
          : line.award?.decision === 'declined' ? <Pill tone="warning">Verilmedi</Pill>
          : row.outcome !== 'open' ? <span>{money(line.amount, row.currency)}</span> : null}
      </div>
      {canEdit && !final && line.amount > 0 && !row.blockers.length ? (
        declining ? (
          <div className="row-wrap">
            <input className="input" aria-label="Gerekçe" placeholder="Gerekçe" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button variant="secondary" size="sm" busy={busy} disabled={!note.trim()} onClick={() => void decide('declined')}>Kaydet</Button>
          </div>
        ) : (
          <div className="row-wrap">
            <Button size="sm" icon="faceid" busy={busy} onClick={() => void decide('approved')}>Face ID ile onayla</Button>
            <Button size="sm" variant="ghost" onClick={() => setDeclining(true)}>Prim verme</Button>
          </div>
        )
      ) : null}
      <InlineError message={err} />
    </li>
  );
}

function SharesEditor({ row, onDone }: { row: BonusProjectRow; onDone: () => Promise<void> }) {
  const people = useApi(() => v05bApi.bonusPeople(), []);
  const [shares, setShares] = useState<Record<string, string>>(Object.fromEntries(row.lines.filter((l) => l.sharePct > 0).map((l) => [l.userId, String(l.sharePct)])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = Object.values(shares).reduce((s, v) => s + (Number(v) || 0), 0);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await v05bApi.setShares(row.projectId, Object.entries(shares).filter(([, v]) => Number(v) > 0).map(([userId, v]) => ({ userId, sharePct: Number(v) })));
      await onDone();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  if (!people.data) return <Loading />;
  return (
    <div className="stack">
      {people.data.map((p) => (
        <label key={p.id} className="field field--inline">
          <span className="field__label">{p.fullName} (%)</span>
          <input className="input" type="number" min={0} max={100} value={shares[p.id] ?? ''} placeholder="0" onChange={(e) => setShares({ ...shares, [p.id]: e.target.value })} />
        </label>
      ))}
      <p className={`small ${total > 100 ? 'text-danger' : 'muted'}`}>Toplam %{total} (en fazla %100)</p>
      <InlineError message={err} />
      <Button busy={busy} disabled={total > 100} onClick={() => void save()}>Payları kaydet</Button>
    </div>
  );
}
