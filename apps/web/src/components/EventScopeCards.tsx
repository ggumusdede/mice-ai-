// PRD v0.5 §20.10 / §20.11 — proje Operasyon sekmesinde: saat saat program + konuşmacılar, etkinlik sonrası (check-in, fotoğraf,
// özet rapor, harcama özeti, tekrar eden etkinlik) ve kapsam (yurt dışı, bilet akışı). Sade: her kartta tek birincil eylem,
// gelişmiş alanlar katlanmış.
import { useState } from 'react';
import { L } from '../i18n';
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
      {!rule.verified ? <div className="small" data-testid="tax-rule-unverified"><strong>{L('Kural doğrulanmadı', 'Rule not verified')}</strong>{L(' — mali müşavir onaylayana kadar yalnız bilgi notudur; teklif, fatura ve ödeme engellenmez.', ' — until the accountant confirms it is an information note only; quotes, invoices and payments are not blocked.')}</div> : null}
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

const roleTr = (): Record<string, string> => ({ speaker: L('Konuşmacı', 'Speaker'), moderator: L('Moderatör', 'Moderator'), host: L('Sunucu', 'Host'), other: L('Diğer', 'Other') });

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
  if (!res.data) return <Card title={L('Program', 'Programme')}><Loading /></Card>;
  const v = res.data;
  const active = v.sessions.filter((s) => s.status === 'active');
  const people = v.people.filter((p) => p.status === 'active');
  const nameOf = (id: string) => v.people.find((p) => p.id === id)?.fullName ?? '';
  const days = [...new Set(active.map((s) => s.day))].sort();
  const items = detail.items.filter((i) => ['accommodation', 'transfer', 'ticket'].includes(i.kind));
  return (
    <Card title={L('Program (saat saat)', 'Programme (hour by hour)')}>
      {v.timeDifference && v.eventTimezone ? (
        <p className="muted small">{L('Saatler etkinlik yerel saatidir (', 'Times are the event’s local time (')}{tzLabel(v.eventTimezone)}, {L('ofis saatine göre ', 'relative to office time, ')}{v.timeDifference}{L('); yanında ofis saati yazar.', '); office time is shown next to them.')}</p>
      ) : null}
      {days.length ? days.map((d) => (
        <div key={d} className="stack" style={{ gap: 4 }}>
          <strong className="small">{date(d)}</strong>
          <ul className="plain-list">
            {active.filter((s) => s.day === d).map((s) => (
              <li key={s.id} className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <span>{s.start}–{s.end}{s.agencyTime ? <span className="muted small">{L(' (ofis ', ' (office ')}{s.agencyTime.start}–{s.agencyTime.end}{s.agencyTime.dayShift ? `, ${s.agencyTime.dayShift > 0 ? L('ertesi gün', 'next day') : L('önceki gün', 'previous day')}` : ''})</span> : null} · {s.title}{s.room ? ` · ${s.room}` : ''}{s.personIds.length ? <span className="muted"> · {s.personIds.map(nameOf).join(', ')}</span> : null}</span>
                {canEdit && confirmCancel !== s.id ? <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(s.id)}>{L('Oturumu iptal et', 'Cancel session')}</Button> : null}
                {canEdit && confirmCancel === s.id ? (
                  <span className="row-wrap" role="group" aria-label={L('İptal onayı', 'Cancellation confirmation')}>
                    <span className="small">“{s.title}{L('” iptal edilsin mi?', '” — cancel it?')}</span>
                    <Button variant="danger" size="sm" onClick={() => { setConfirmCancel(null); void run(() => v05bApi.patchSession(s.id, { status: 'cancelled' }), L('Oturum iptal edildi', 'Session cancelled')); }}>{L('Evet, iptal et', 'Yes, cancel')}</Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(null)}>{L('Vazgeç', 'Cancel')}</Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )) : <p className="muted small">{L('Henüz oturum yok. Program belgesi bu listeden üretilir.', 'No sessions yet. The programme document is generated from this list.')}</p>}
      {v.warnings.length ? <Callout tone="warning" icon="alert">{v.warnings.map((w) => <div key={w.code + (w.sessionId ?? w.personId ?? '')}>{w.message}</div>)}</Callout> : null}
      {canEdit ? (
        <>
          {!adding ? <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>{L('Oturum ekle', 'Add session')}</Button> : null}
          {adding ? <div className="stack" style={{ gap: 8 }}>
            <div className="row-wrap">
              <label className="field"><span className="field__label">{L('Gün', 'Day')}</span><input className="input" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></label>
              <label className="field"><span className="field__label">{L('Başlangıç', 'Start')}</span><input className="input" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
              <label className="field"><span className="field__label">{L('Bitiş', 'End')}</span><input className="input" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
            </div>
            <label className="field"><span className="field__label">{L('Oturum başlığı', 'Session title')}</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={L('ör. Açılış konuşması', 'e.g. Opening keynote')} /></label>
            <details>
              <summary className="small">{L('Salon ve konuşmacı', 'Room and speaker')}</summary>
              <label className="field"><span className="field__label">{L('Salon', 'Room')}</span><input className="input" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></label>
              <label className="field"><span className="field__label">{L('Konuşmacı / moderatör', 'Speaker / moderator')}</span>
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
            }, L('Oturum eklendi', 'Session added'))}>{L('Oturumu kaydet', 'Save session')}</Button>
            <Button variant="ghost" onClick={() => setAdding(false)}>{L('Vazgeç', 'Cancel')}</Button>
          </div> : null}
          <details>
            <summary className="small">{L('Konuşmacılar (', 'Speakers (')}{people.length})</summary>
            <ul className="plain-list">
              {people.map((p) => <li key={p.id}>{p.fullName} · {roleTr()[p.role]}{p.organisation ? ` · ${p.organisation}` : ''}{!p.travelItemId && !p.accommodationItemId ? <Pill tone="warning">{L('Ulaşım / konaklama bağlı değil', 'Travel / accommodation not linked')}</Pill> : <Pill tone="success">{L('Kaleme bağlı', 'Linked to an item')}</Pill>}</li>)}
            </ul>
            <label className="field"><span className="field__label">{L('Ad soyad', 'Full name')}</span><input className="input" value={person.fullName} onChange={(e) => setPerson({ ...person, fullName: e.target.value })} /></label>
            <label className="field"><span className="field__label">{L('Rol', 'Role')}</span>
              <select className="input select" value={person.role} onChange={(e) => setPerson({ ...person, role: e.target.value })}>
                {Object.entries(roleTr()).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span className="field__label">{L('Konaklama / ulaşım kalemi', 'Accommodation / travel item')}</span>
              <select className="input select" value={person.itemId} onChange={(e) => setPerson({ ...person, itemId: e.target.value })}>
                <option value="">—</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.description}</option>)}
              </select>
            </label>
            <Button variant="secondary" busy={busy} disabled={!person.fullName.trim()} onClick={() => void run(async () => {
              const it = items.find((i) => i.id === person.itemId);
              await v05bApi.addPerson(pid, { fullName: person.fullName.trim(), role: person.role, accommodationItemId: it?.kind === 'accommodation' ? it.id : null, travelItemId: it && it.kind !== 'accommodation' ? it.id : null });
              setPerson({ fullName: '', role: 'speaker', itemId: '' });
            }, L('Konuşmacı eklendi', 'Speaker added'))}>{L('Konuşmacı ekle', 'Add speaker')}</Button>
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
  if (!res.data) return <Card title={L('Etkinlik sonrası', 'Post-event')}><Loading /></Card>;
  const s = res.data;
  const report = s.report;
  return (
    <Card title={L('Etkinlik sonrası', 'Post-event')}>
      <ul className="plain-list small">
        <li>Check-in: <strong>{s.checkIns.checkedIn} / {s.checkIns.expected}</strong> · {L('Fotoğraf: ', 'Photos: ')}<strong>{s.photos}</strong></li>
        <li>{L('Teşekkür + 3 soruluk anket: ', 'Thank-you + 3-question survey: ')}{s.thanksCardCreatedAt ? <Pill tone="success">{L('Onay kartı hazır', 'Approval card ready')}</Pill> : s.thanksDueOn ? L(`${date(s.thanksDueOn)} tarihinde onay kartı açılır`, `The approval card opens on ${date(s.thanksDueOn)}`) : L('etkinlik tarihi yok', 'no event date')}</li>
      </ul>
      {fieldStaff ? <FilePicker label={L('Fotoğraf yükle', 'Upload photo')} accept="image/jpeg,image/png,image/webp" disabled={busy} onFile={(file) => void run(() => v05bApi.uploadPhoto(pid, file), L('Fotoğraf yüklendi', 'Photo uploaded'))} /> : null}
      {report ? (
        <div className="stack" style={{ gap: 4 }}>
          <strong className="small">{L('Özet rapor (sürüm ', 'Summary report (version ')}{report.version}) {report.status === 'approved' ? <Pill tone="success">{L('Onaylandı', 'Approved')}</Pill> : <Pill>{L('Taslak', 'Draft')}</Pill>}</strong>
          <p className="small" style={{ whiteSpace: 'pre-line' }}>{report.summary}</p>
          {report.status === 'draft' && role === 'admin' ? <Button busy={busy} onClick={() => void run(() => v05bApi.approveReport(report.id), L('Rapor onaylandı', 'Report approved'))}>{L('Raporu onayla', 'Approve report')}</Button> : null}
        </div>
      ) : null}
      {office ? (
        <>
          <Button variant={report ? 'secondary' : 'primary'} busy={busy} onClick={() => void run(() => v05bApi.generateReport(pid), L('Rapor taslağı hazır', 'Report draft ready'))}>{report ? L('Raporu yeniden derle', 'Rebuild report') : L('Özet rapor taslağı hazırla', 'Prepare summary report draft')}</Button>
          <details onToggle={(e) => setShowSpend((e.target as HTMLDetailsElement).open)}>
            <summary className="small">{L('Müşteriye harcama özeti', 'Spend summary for the customer')}</summary>
            {showSpend ? <SpendSummary projectId={pid} /> : null}
          </details>
          <details>
            <summary className="small">{L('Tekrar eden etkinlik', 'Recurring event')}</summary>
            <label className="checkbox"><input type="checkbox" checked={s.recurring} onChange={(e) => void run(() => v05bApi.setRecurring(pid, e.target.checked, s.recurrenceMonths ?? 12), L('Kaydedildi', 'Saved'))} />{L(' Her yıl / dönem tekrar ediyor', ' Repeats every year / period')}</label>
            {s.recurring ? <p className="muted small">{L('Sonraki dönem ', 'Next period ')}{date(s.nextPeriodStart)}{L(' · hatırlatma ', ' · reminder ')}{date(s.reminderDueOn)}{L(' (ekibe görev + müşteriye taslak, onayınızla gider)', ' (a task for the team + a draft for the customer, sent with your approval)')}</p> : null}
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
        <li>{L('Bütçe: ', 'Budget: ')}{x.budget == null ? '—' : money(x.budget, x.budgetCurrency ?? x.currency)}</li>
        <li>{L('Kabul edilen teklif:', 'Accepted quote:')} {money(x.plannedSale, x.currency)}</li>
        <li>{L('Gerçekleşen: ', 'Realised: ')}{money(x.realizedSale, x.currency)}</li>
      </ul>
      <p className="muted small">{L('Yalnız satış tutarları — alış ve kâr bilgisi bu özete hiç girmez.', 'Sale amounts only — cost and profit never appear in this summary.')}</p>
      <Button size="sm" busy={busy} onClick={async () => {
        setBusy(true);
        try { await v05bApi.spendSummaryDraft(projectId); toast(L('Onay kartı hazır — karar kutusundan gönderin', 'Approval card ready — send it from the decision inbox')); } catch (e) { toast(errorMessage(e), 'danger'); } finally { setBusy(false); }
      }}>{L('Müşteriye gönderim kartı hazırla', 'Prepare the send-to-customer card')}</Button>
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
      <summary className="small">Check-in ({guests.length}{L(' kişi)', ' guests)')}</summary>
      <ul className="plain-list">
        {guests.filter((g) => !g.anonymizedAt).map((g) => (
          <li key={g.id} className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>{g.fullName}</span>
            {done[g.id] ? <Pill tone="success" icon="check">{L('Geldi', 'Arrived')}</Pill> : <Button size="sm" variant="secondary" onClick={async () => { await v05bApi.checkIn(g.id, true); setDone({ ...done, [g.id]: true }); await onChange(); }}>{L('Geldi', 'Arrived')}</Button>}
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
      <p className="small">{L('Etkinlik ülkesi: ', 'Event country: ')}<strong>{s.eventCountry}</strong> {s.outbound ? <Pill tone="accent">{L('Yurt dışı', 'Abroad')}</Pill> : null}</p>
      {s.eventTimezone ? (
        <p className="small" data-testid="event-timezone">{L('Etkinlik saati:', 'Event time:')} <strong>{tzLabel(s.eventTimezone)}</strong>
          {s.timeDifference ? <span className="muted"> · {L('ofis saatine göre ', 'relative to office time, ')}{s.timeDifference}{L(' (program ve saha "bugün" bu saate göre; iş süreleri ofis saatiyle)', ' (programme and field "today" follow this time; business durations use office time)')}</span> : null}</p>
      ) : null}
      {s.taxNotes.map((n) => <TaxRuleNote key={`${n.supplierId}-${n.kind}`} supplierName={n.supplierName} rule={n.rule} />)}
      {detail.items.some((i) => i.kind === 'ticket') || s.iataStatus === 'unknown' ? <p className="muted small">{L('Uçak bileti — ', 'Air ticket — ')}{s.ticketFlow.title}: {s.ticketFlow.note}</p> : null}
      {canEdit ? (
        <details>
          <summary className="small">{L('Etkinlik ülkesini değiştir', 'Change event country')}</summary>
          <div className="row-wrap">
            <input className="input" aria-label={L('Ülke kodu (ör. DE)', 'Country code (e.g. DE)')} maxLength={2} value={country} placeholder="TR" onChange={(e) => setCountry(e.target.value.toUpperCase())} />
            <Button size="sm" disabled={country.length !== 2} onClick={async () => { await v05bApi.setEventCountry(pid, country); await res.reload(); }}>{L('Kaydet', 'Save')}</Button>
          </div>
          <label className="field">
            <span className="field__label">{L('Etkinlik saat dilimi (boş = ülkeye göre)', 'Event time zone (empty = by country)')}</span>
            <input className="input" list="tz-options" value={tz} placeholder={s.eventTimezone ?? 'Europe/Istanbul'} onChange={(e) => setTz(e.target.value.trim())} />
            <datalist id="tz-options">{COMMON_TZ.map((z) => <option key={z} value={z} />)}</datalist>
          </label>
          <Button size="sm" variant="secondary" onClick={async () => {
            setTzErr(null);
            try { await v05cApi.setEventTimezone(pid, tz || null); setTz(''); await res.reload(); } catch (e) { setTzErr(errorMessage(e)); }
          }}>{tz ? L('Saat dilimini kaydet', 'Save time zone') : L('Ülkeye göre kullan', 'Use the country’s default')}</Button>
          <InlineError message={tzErr} />
        </details>
      ) : null}
    </Card>
  );
}
