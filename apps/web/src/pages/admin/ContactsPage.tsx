// v0.6 K-1 (docs/12 K-1) — Kişiler: firma ve tesis yetkilileri (iş kişileri; misafir değil).
// Customer contacts are encrypted at rest, supplier contacts plain. Non-admins see e-mail / phone masked (except their own projects'
// records) and reveal ONE record at a time ("Göster", audited, daily limit). No bulk select / copy-all; export only for admin or an
// active "toplu veri erişimi" grant. Admins also see the access log.
import { useState } from 'react';
import type { BusinessContact } from '@mice/shared';
import { useApi } from '../../api/hooks';
import { privacyApi } from '../../api/privacyClient';
import { ExportButtons, MaskedPill, RevealButton, usePrivacyStatus } from '../../components/ContactPrivacy';
import { Button, Card, ErrorBox, Loading, Pill } from '../../components/ui';
import { pv } from '../../i18n/v06privacy';
import { dateTime } from '../../lib/format';
import { mergeApi } from '../../api/mergeClient';
import { DuplicatesCard, MergedPill, ShowMergedToggle } from '../../components/RecordMerge';

const PAGE = 100;

export function ContactsPage() {
  const privacy = usePrivacyStatus();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  // v0.6 kayıt birleştirme: merged contacts are hidden unless "birleştirilmiş kayıtları göster"
  const [showMerged, setShowMerged] = useState(false);
  const res = useApi(() => mergeApi.contacts({ q: query || undefined, limit, includeMerged: showMerged }), [query, limit, showMerged]);
  const masking = !!privacy.data && !privacy.data.isAdmin;
  const kind = (c: BusinessContact) => (c.supplierId ? pv.contacts.kind.supplier : c.customerId ? pv.contacts.kind.customer : pv.contacts.kind.none);

  return (
    <div className="stack stack--lg">
      <Card title={pv.contacts.title}>
        <p className="muted small">{pv.contacts.intro}</p>
        {masking ? <p className="muted small">{pv.maskedHint} {pv.copyNote}</p> : null}
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setLimit(PAGE); setQuery(q.trim()); }}>
          <label className="search">
            <span className="sr-only">{pv.contacts.searchAria}</span>
            <input className="search__input" placeholder={pv.contacts.search} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <Button type="submit" variant="secondary" icon="search">{pv.contacts.searchAria}</Button>
          <ExportButtons list="contacts" status={privacy.data} />
          <ShowMergedToggle value={showMerged} onChange={setShowMerged} />
          {masking && privacy.data ? <span className="muted small">{pv.remaining(Math.max(0, privacy.data.revealDailyLimit - privacy.data.revealsUsedToday))}</span> : null}
        </form>
      </Card>
      {privacy.data?.isAdmin ? <DuplicatesCard kind="contact" onChanged={() => void res.reload()} /> : null}
      {res.error && !res.data ? <ErrorBox error={res.error} onRetry={() => void res.reload()} /> : null}
      {!res.data && res.loading ? <Loading /> : null}
      {res.data ? (
        <Card title={pv.contacts.total(res.data.total)} padded={false}>
          <div className={`table-wrap ${masking ? 'pii-list' : ''}`}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{pv.contacts.col.name}</th>
                  <th scope="col">{pv.contacts.col.org}</th>
                  <th scope="col">{pv.contacts.col.email}</th>
                  <th scope="col">{pv.contacts.col.phone}</th>
                  <th scope="col">{pv.contacts.col.kind}</th>
                  <th scope="col"><span className="sr-only">{pv.contacts.col.action}</span></th>
                </tr>
              </thead>
              <tbody>
                {res.data.items.length === 0 ? (
                  <tr><td colSpan={6} className="muted">{pv.contacts.empty}</td></tr>
                ) : res.data.items.map((c) => (
                  <tr key={c.id} data-testid="contact-row">
                    <td><strong>{c.fullName}</strong>{c.mergedInto ? <> <MergedPill name={c.mergedIntoName} /></> : null}{c.jobTitle ? <div className="muted small">{c.jobTitle}</div> : null}</td>
                    <td>{c.organizationName ?? '—'}</td>
                    <td className="small">{c.email ?? '—'}</td>
                    <td className="small">{[c.phone, c.mobile].filter(Boolean).join(' · ') || '—'}</td>
                    <td>{kind(c)} {c.encrypted ? <Pill tone="purple" icon="shield">{pv.contacts.encrypted}</Pill> : null}</td>
                    <td className="num nowrap">{c.piiMasked ? <><MaskedPill /> <RevealButton kind="contact" id={c.id} name={c.fullName} onRevealed={() => void privacy.reload()} /></> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {res.data.total > res.data.items.length ? (
            <div className="row-end"><Button variant="ghost" onClick={() => setLimit((l) => Math.min(l + PAGE, 500))}>{pv.contacts.more}</Button></div>
          ) : null}
        </Card>
      ) : null}
      {privacy.data?.isAdmin ? <AccessLog /> : null}
    </div>
  );
}

function AccessLog() {
  const res = useApi(() => privacyApi.accessLog(200), []);
  if (res.error && !res.data) return <ErrorBox error={res.error} onRetry={() => void res.reload()} />;
  if (!res.data) return <Loading />;
  return (
    <Card title={pv.log.title} padded={false}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{pv.log.col.at}</th>
              <th scope="col">{pv.log.col.user}</th>
              <th scope="col">{pv.log.col.action}</th>
              <th scope="col">{pv.log.col.record}</th>
              <th scope="col" className="num">{pv.log.col.rows}</th>
            </tr>
          </thead>
          <tbody>
            {res.data.length === 0 ? <tr><td colSpan={5} className="muted">{pv.log.empty}</td></tr> : res.data.map((l) => (
              <tr key={l.id}>
                <td className="nowrap">{dateTime(l.at)}</td>
                <td>{l.userName ?? '—'}</td>
                <td>{pv.log.action[l.action]}</td>
                <td className="small">{l.recordKind ? pv.log.kind[l.recordKind] : '—'}</td>
                <td className="num">{l.rowCount ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
