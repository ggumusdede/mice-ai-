// PRD v0.5 §20.10 / §20.11 — proje Operasyon sekmesinde: saat saat program + konuşmacılar, etkinlik sonrası (check-in, fotoğraf,
// özet rapor, harcama özeti, tekrar eden etkinlik) ve kapsam (yurt dışı, bilet akışı). Sade: her kartta tek birincil eylem,
// gelişmiş alanlar katlanmış.
import { useState } from 'react';
import type { ForeignServiceTaxRule, Guest } from '@mice/shared';
import { api, errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { v05bApi } from '../api/v05bClient';
import { v05cApi } from '../api/v05cClient';
import { useAuth } from '../auth/AuthContext';
import { useProject } from '../pages/project/ProjectContext';
import { useToast } from './Toast';
import { Button, Callout, Card, FilePicker, InlineError, Loading, Pill } from './ui';
import { date, money } from '../lib/format';

/** "Europe/Berlin" → "Berlin (Europe/Berlin)" — plain for the team, exact for the record. */
export function tzLabel(tz: string): string {
  const city = tz.split('/').pop()!.replace(/_/g, ' ');
  return `${city} (${tz})`;
}
const COMMON_TZ = ['Europe/Istanbul', 'Europe/Berlin', 'Europe/Paris', 'Europe/London', 'Europe/Madrid', 'Europe/Rome', 'Europe/Athens', 'Europe/Amsterdam',
  'Europe/Vienna', 'Europe/Prague', 'Asia/Dubai', 'Asia/Qatar', 'Asia/Riyadh', 'Africa/Cairo', 'Asia/Baku', 'Asia/Tbilisi', 'America/New_York', 'Asia/Tokyo'];

/** §20.11 yurt dışı vergi kuralı — taslak ([Doğrulanmalı — mali müşavir]); bilgi notu, işlemi asla engellemez. */
export function TaxRuleNote({ supplierName, rule }: { supplierName?: string | null; rule: ForeignServiceTaxRule }) {
  return (
    <Callout tone="warning" icon="info" title={rule.label}>
      {supplierName ? `${supplierName}: ` : ''}{rule.note}
      {!rule.verified ? <div className="small" data-testid="tax-rule-unverified"><strong>Kural doğrulanmadı</strong> — mali müşavir onaylayana kadar yalnız bilgi notudur; teklif, fatura ve ödeme engellenmez.</div> : null}
    </Callout>
  );
}

/** Quote / finance tab: the project's foreign-tax notes (outbound event or foreign supplier); hidden when none apply. */
export function TaxRuleNotes({ projectId }: { projectId: string }) {
  const res = useApi(() => v05bApi.scope(projectId).catch(() => null), [projectId]);
  const notes = res.data?.taxNotes ?? [];
  if (!notes.length) return null;
  return <div className="stack stack--sm">{notes.map((n) => <TaxRuleNote key={`${n.supplierId}-${n.kind}`} supplierName={n.supplierName} rule={n.rule} />)}</div>;
}

const ROLE_TR: Record<string, string> = { speaker: 'Konuşmacı', moderator: 'Moderatör', host: 'Sunucu', other: 'Diğer' };

export function ProgramCard() {
  const { detail } = useProject();
  const { user } = useAuth();
  const toast = useToast();
  const pid = detail.project.id;
  const res = useApi(() => v05bApi.program(pid), [pid]);
  const canEdit = !!user && ['admin', 'clerk_sales', 'clerk_ops'].includes(user.role);
  const [f, setF] = useState({ day: detail.project.startDate ?? '', start: '09:00', end: '10:00', title: '', room: '', personId: '' });
  const [adding, setAdding] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [person, setPerson] = useState({ fullName: '', role: 'speaker', itemId: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setErr(null);
    try { await fn(); toast(ok); await res.reload(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  if (!res.data) return <Card title="Program"><Loading /></Card>;
  const v = res.data;
  const active = v.sessions.filter((s) => s.status === 'active');
  const people = v.people.filter((p) => p.status === 'active');
  const nameOf = (id: string) => v.people.find((p) => p.id === id)?.fullName ?? '';
  const days = [...new Set(active.map((s) => s.day))].sort();
  const items = detail.items.filter((i) => ['accommodation', 'transfer', 'ticket'].includes(i.kind));
  return (
    <Card title="Program (saat saat)">
      {v.timeDifference && v.eventTimezone ? (
        <p className="muted small">Saatler etkinlik yerel saatidir ({tzLabel(v.eventTimezone)}, ofis saatine göre {v.timeDifference}); yanında ofis saati yazar.</p>
      ) : null}
      {days.length ? days.map((d) => (
        <div key={d} className="stack" style={{ gap: 4 }}>
          <strong className="small">{date(d)}</strong>
          <ul className="plain-list">
            {active.filter((s) => s.day === d).map((s) => (
              <li key={s.id} className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <span>{s.start}–{s.end}{s.agencyTime ? <span className="muted small"> (ofis {s.agencyTime.start}–{s.agencyTime.end}{s.agencyTime.dayShift ? `, ${s.agencyTime.dayShift > 0 ? 'ertesi gün' : 'önceki gün'}` : ''})</span> : null} · {s.title}{s.room ? ` · ${s.room}` : ''}{s.personIds.length ? <span className="muted"> · {s.personIds.map(nameOf).join(', ')}</span> : null}</span>
                {canEdit && confirmCancel !== s.id ? <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(s.id)}>Oturumu iptal et</Button> : null}
                {canEdit && confirmCancel === s.id ? (
                  <span className="row-wrap" role="group" aria-label="İptal onayı">
                    <span className="small">“{s.title}” iptal edilsin mi?</span>
                    <Button variant="danger" size="sm" onClick={() => { setConfirmCancel(null); void run(() => v05bApi.patchSession(s.id, { status: 'cancelled' }), 'Oturum iptal edildi'); }}>Evet, iptal et</Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(null)}>Vazgeç</Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )) : <p className="muted small">Henüz oturum yok. Program belgesi bu listeden üretilir.</p>}
      {v.warnings.length ? <Callout tone="warning" icon="alert">{v.warnings.map((w) => <div key={w.code + (w.sessionId ?? w.personId ?? '')}>{w.message}</div>)}</Callout> : null}
      {canEdit ? (
        <>
          {!adding ? <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>Oturum ekle</Button> : null}
          {adding ? <div className="stack" style={{ gap: 8 }}>
            <div className="row-wrap">
              <label className="field"><span className="field__label">Gün</span><input className="input" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></label>
              <label className="field"><span className="field__label">Başlangıç</span><input className="input" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
              <label className="field"><span className="field__label">Bitiş</span><input className="input" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
            </div>
            <label className="field"><span className="field__label">Oturum başlığı</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="ör. Açılış konuşması" /></label>
            <details>
              <summary className="small">Salon ve konuşmacı</summary>
              <label className="field"><span className="field__label">Salon</span><input className="input" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></label>
              <label className="field"><span className="field__label">Konuşmacı / moderatör</span>
                <select className="input select" value={f.personId} onChange={(e) => setF({ ...f, personId: e.target.value })}>
                  <option value="">—</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                </select>
              </label>
            </details>
            <Button busy={busy} disabled={!f.day || !f.title.trim()} onClick={() => void run(async () => {
              await v05bApi.addSession(pid, { day: f.day, start: f.start, end: f.end, title: f.title.trim(), room: f.room.trim() || undefined, personIds: f.personId ? [f.personId] : [] });
              setF({ ...f, title: '' });
              setAdding(false);
            }, 'Oturum eklendi')}>Oturumu kaydet</Button>
            <Button variant="ghost" onClick={() => setAdding(false)}>Vazgeç</Button>
          </div> : null}
          <details>
            <summary className="small">Konuşmacılar ({people.length})</summary>
            <ul className="plain-list">
              {people.map((p) => <li key={p.id}>{p.fullName} · {ROLE_TR[p.role]}{p.organisation ? ` · ${p.organisation}` : ''}{!p.travelItemId && !p.accommodationItemId ? <Pill tone="warning">Ulaşım / konaklama bağlı değil</Pill> : <Pill tone="success">Kaleme bağlı</Pill>}</li>)}
            </ul>
            <label className="field"><span className="field__label">Ad soyad</span><input className="input" value={person.fullName} onChange={(e) => setPerson({ ...person, fullName: e.target.value })} /></label>
            <label className="field"><span className="field__label">Rol</span>
              <select className="input select" value={person.role} onChange={(e) => setPerson({ ...person, role: e.target.value })}>
                {Object.entries(ROLE_TR).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span className="field__label">Konaklama / ulaşım kalemi</span>
              <select className="input select" value={person.itemId} onChange={(e) => setPerson({ ...person, itemId: e.target.value })}>
                <option value="">—</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.description}</option>)}
              </select>
            </label>
            <Button variant="secondary" busy={busy} disabled={!person.fullName.trim()} onClick={() => void run(async () => {
              const it = items.find((i) => i.id === person.itemId);
              await v05bApi.addPerson(pid, { fullName: person.fullName.trim(), role: person.role, accommodationItemId: it?.kind === 'accommodation' ? it.id : null, travelItemId: it && it.kind !== 'accommodation' ? it.id : null });
              setPerson({ fullName: '', role: 'speaker', itemId: '' });
            }, 'Konuşmacı eklendi')}>Konuşmacı ekle</Button>
          </details>
        </>
      ) : null}
      <InlineError message={err} />
    </Card>
  );
}

export function PostEventCard() {
  const { detail } = useProject();
  const { user } = useAuth();
  const toast = useToast();
  const pid = detail.project.id;
  const res = useApi(() => v05bApi.postEvent(pid), [pid]);
  const role = user?.role ?? '';
  const fieldStaff = ['admin', 'clerk_ops', 'field'].includes(role);
  const office = ['admin', 'clerk_sales', 'clerk_ops'].includes(role);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSpend, setShowSpend] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setErr(null);
    try { await fn(); toast(ok); await res.reload(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  if (!res.data) return <Card title="Etkinlik sonrası"><Loading /></Card>;
  const s = res.data;
  const report = s.report;
  return (
    <Card title="Etkinlik sonrası">
      <ul className="plain-list small">
        <li>Check-in: <strong>{s.checkIns.checkedIn} / {s.checkIns.expected}</strong> · Fotoğraf: <strong>{s.photos}</strong></li>
        <li>Teşekkür + 3 soruluk anket: {s.thanksCardCreatedAt ? <Pill tone="success">Onay kartı hazır</Pill> : s.thanksDueOn ? `${date(s.thanksDueOn)} tarihinde onay kartı açılır` : 'etkinlik tarihi yok'}</li>
      </ul>
      {fieldStaff ? <FilePicker label="Fotoğraf yükle" accept="image/jpeg,image/png,image/webp" disabled={busy} onFile={(file) => void run(() => v05bApi.uploadPhoto(pid, file), 'Fotoğraf yüklendi')} /> : null}
      {report ? (
        <div className="stack" style={{ gap: 4 }}>
          <strong className="small">Özet rapor (sürüm {report.version}) {report.status === 'approved' ? <Pill tone="success">Onaylandı</Pill> : <Pill>Taslak</Pill>}</strong>
          <p className="small" style={{ whiteSpace: 'pre-line' }}>{report.summary}</p>
          {report.status === 'draft' && role === 'admin' ? <Button busy={busy} onClick={() => void run(() => v05bApi.approveReport(report.id), 'Rapor onaylandı')}>Raporu onayla</Button> : null}
        </div>
      ) : null}
      {office ? (
        <>
          <Button variant={report ? 'secondary' : 'primary'} busy={busy} onClick={() => void run(() => v05bApi.generateReport(pid), 'Rapor taslağı hazır')}>{report ? 'Raporu yeniden derle' : 'Özet rapor taslağı hazırla'}</Button>
          <details onToggle={(e) => setShowSpend((e.target as HTMLDetailsElement).open)}>
            <summary className="small">Müşteriye harcama özeti</summary>
            {showSpend ? <SpendSummary projectId={pid} /> : null}
          </details>
          <details>
            <summary className="small">Tekrar eden etkinlik</summary>
            <label className="checkbox"><input type="checkbox" checked={s.recurring} onChange={(e) => void run(() => v05bApi.setRecurring(pid, e.target.checked, s.recurrenceMonths ?? 12), 'Kaydedildi')} /> Her yıl / dönem tekrar ediyor</label>
            {s.recurring ? <p className="muted small">Sonraki dönem {date(s.nextPeriodStart)} · hatırlatma {date(s.reminderDueOn)} (ekibe görev + müşteriye taslak, onayınızla gider)</p> : null}
          </details>
        </>
      ) : null}
      {fieldStaff ? <CheckInList projectId={pid} onChange={res.reload} /> : null}
      <InlineError message={err} />
    </Card>
  );
}

function SpendSummary({ projectId }: { projectId: string }) {
  const toast = useToast();
  const res = useApi(() => v05bApi.spendSummary(projectId), [projectId]);
  const [busy, setBusy] = useState(false);
  if (res.error) return <InlineError message={errorMessage(res.error)} />;
  if (!res.data) return <Loading />;
  const x = res.data;
  return (
    <div className="stack" style={{ gap: 4 }}>
      <ul className="plain-list small">
        <li>Bütçe: {x.budget == null ? '—' : money(x.budget, x.budgetCurrency ?? x.currency)}</li>
        <li>Kabul edilen teklif: {money(x.plannedSale, x.currency)}</li>
        <li>Gerçekleşen: {money(x.realizedSale, x.currency)}</li>
      </ul>
      <p className="muted small">Yalnız satış tutarları — alış ve kâr bilgisi bu özete hiç girmez.</p>
      <Button size="sm" busy={busy} onClick={async () => {
        setBusy(true);
        try { await v05bApi.spendSummaryDraft(projectId); toast('Onay kartı hazır — karar kutusundan gönderin'); } catch (e) { toast(errorMessage(e), 'danger'); } finally { setBusy(false); }
      }}>Müşteriye gönderim kartı hazırla</Button>
    </div>
  );
}

function CheckInList({ projectId, onChange }: { projectId: string; onChange: () => Promise<void> }) {
  const res = useApi(() => api.projects.guests(projectId), [projectId]);
  const guests = (res.data ?? []) as (Guest & { checkedInAt?: string | null })[];
  const [done, setDone] = useState<Record<string, boolean>>({});
  if (!guests.length) return null;
  return (
    <details>
      <summary className="small">Check-in ({guests.length} kişi)</summary>
      <ul className="plain-list">
        {guests.filter((g) => !g.anonymizedAt).map((g) => (
          <li key={g.id} className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>{g.fullName}</span>
            {done[g.id] ? <Pill tone="success" icon="check">Geldi</Pill> : <Button size="sm" variant="secondary" onClick={async () => { await v05bApi.checkIn(g.id, true); setDone({ ...done, [g.id]: true }); await onChange(); }}>Geldi</Button>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ScopeCard() {
  const { detail } = useProject();
  const { user } = useAuth();
  const pid = detail.project.id;
  const res = useApi(() => v05bApi.scope(pid), [pid]);
  const [country, setCountry] = useState('');
  const [tz, setTz] = useState('');
  const [tzErr, setTzErr] = useState<string | null>(null);
  const canEdit = !!user && ['admin', 'clerk_sales', 'clerk_ops'].includes(user.role);
  if (!res.data) return null;
  const s = res.data;
  return (
    <Card title="Kapsam">
      <p className="small">Etkinlik ülkesi: <strong>{s.eventCountry}</strong> {s.outbound ? <Pill tone="accent">Yurt dışı</Pill> : null}</p>
      {s.eventTimezone ? (
        <p className="small" data-testid="event-timezone">Etkinlik saati: <strong>{tzLabel(s.eventTimezone)}</strong>
          {s.timeDifference ? <span className="muted"> · ofis saatine göre {s.timeDifference} (program ve saha "bugün" bu saate göre; iş süreleri ofis saatiyle)</span> : null}</p>
      ) : null}
      {s.taxNotes.map((n) => <TaxRuleNote key={`${n.supplierId}-${n.kind}`} supplierName={n.supplierName} rule={n.rule} />)}
      {detail.items.some((i) => i.kind === 'ticket') || s.iataStatus === 'unknown' ? <p className="muted small">Uçak bileti — {s.ticketFlow.title}: {s.ticketFlow.note}</p> : null}
      {canEdit ? (
        <details>
          <summary className="small">Etkinlik ülkesini değiştir</summary>
          <div className="row-wrap">
            <input className="input" aria-label="Ülke kodu (ör. DE)" maxLength={2} value={country} placeholder="TR" onChange={(e) => setCountry(e.target.value.toUpperCase())} />
            <Button size="sm" disabled={country.length !== 2} onClick={async () => { await v05bApi.setEventCountry(pid, country); await res.reload(); }}>Kaydet</Button>
          </div>
          <label className="field">
            <span className="field__label">Etkinlik saat dilimi (boş = ülkeye göre)</span>
            <input className="input" list="tz-options" value={tz} placeholder={s.eventTimezone ?? 'Europe/Istanbul'} onChange={(e) => setTz(e.target.value.trim())} />
            <datalist id="tz-options">{COMMON_TZ.map((z) => <option key={z} value={z} />)}</datalist>
          </label>
          <Button size="sm" variant="secondary" onClick={async () => {
            setTzErr(null);
            try { await v05cApi.setEventTimezone(pid, tz || null); setTz(''); await res.reload(); } catch (e) { setTzErr(errorMessage(e)); }
          }}>{tz ? 'Saat dilimini kaydet' : 'Ülkeye göre kullan'}</Button>
          <InlineError message={tzErr} />
        </details>
      ) : null}
    </Card>
  );
}
