// v0.5 S-15 "Günün paketi": one button downloads today's pack (name + room + transfer group + phone), the device keeps it
// encrypted; offline the list still opens until it expires. Revoked / expired packs are wiped as soon as the device is online.
// Read-only: nothing that needs an approval can be done from here.
import { useCallback, useEffect, useState } from 'react';
import { L } from '../i18n';
import type { FieldPackData } from '@mice/shared';
import { errorMessage } from '../api/client';
import { useOnline } from '../api/hooks';
import { teamApi } from '../api/teamClient';
import { BrowserPackStore, decryptPack, encryptPack, importPackKey, NativePackStore, packExpired, searchPack, type PackStore } from '../lib/fieldPack';
import { secureStore } from '../lib/platform';
import { dateTime } from '../lib/format';
import { Button, Callout, InlineError } from './ui';

const secure = secureStore(); // M-1: Keychain / Keystore in the store app, null in the browser
const store: PackStore = secure ? new NativePackStore(secure) : new BrowserPackStore();

export function FieldPackCard() {
  const online = useOnline();
  const [data, setData] = useState<FieldPackData | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);

  const loadLocal = useCallback(async () => {
    const s = await store.load().catch(() => null);
    if (!s) { setData(null); return; }
    if (packExpired(s.pack)) { await store.wipe(); setData(null); setInfo(L('Paketin süresi doldu ve cihazdan silindi.', 'The pack has expired and was deleted from the device.')); return; }
    try {
      setData(await decryptPack(s.pack, s.key));
    } catch {
      await store.wipe();
      setData(null);
    }
  }, []);

  // remote revoke: online → ask the server; invalid → wipe
  useEffect(() => {
    void (async () => {
      await loadLocal();
      if (!online) return;
      const s = await store.load().catch(() => null);
      if (!s) return;
      try {
        const st = await teamApi.packStatus(s.pack.packId);
        if (!st.valid) {
          await store.wipe();
          setData(null);
          setInfo(st.reason === 'revoked' ? L('Paket yönetici tarafından iptal edildi ve cihazdan silindi.', 'The pack was revoked by an admin and deleted from the device.') : L('Paketin süresi doldu ve cihazdan silindi.', 'The pack has expired and was deleted from the device.'));
        }
      } catch { /* offline / transient: keep the encrypted pack */ }
    })();
  }, [online, loadLocal]);

  const download = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await teamApi.issuePack();
      const key = await importPackKey(r.key);
      await store.save(await encryptPack(r.pack, key), key, r.key);
      setData(r.pack);
      setInfo(L('Paket bu cihaza şifreli kaydedildi. İnternet olmasa da açılır.', 'The pack was saved encrypted on this device. It opens even without internet.'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const guests = data ? searchPack(data, q) : [];
  const total = data ? data.projects.reduce((s, p) => s + p.guests.length, 0) : 0;
  return (
    <section className="field-section" aria-label={L('Günün paketi', 'Today’s pack')}>
      <h2 className="section-title">{L('Günün paketi (çevrimdışı)', 'Today’s pack (offline)')}</h2>
      {data ? (
        <div className="stack-sm">
          <p className="muted small">{data.projects.length}{L(' proje · ', ' projects · ')}{total}{L(' kişi · ', ' people · ')}{L(`${dateTime(data.expiresAt)} tarihine kadar geçerli`, `valid until ${dateTime(data.expiresAt)}`)}</p>
          <Button variant="secondary" onClick={() => setOpen((x) => !x)} aria-expanded={open}>{open ? L('Listeyi gizle', 'Hide the list') : L('Kişi listesini aç', 'Open the people list')}</Button>
          {open ? (
            <>
              <input className="input" placeholder={L('Ad, oda veya grup ara', 'Search name, room or group')} aria-label={L('Pakette ara', 'Search the pack')} value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="simple-list" aria-label={L('Paket kişileri', 'Pack people')}>
                {guests.slice(0, 300).map((g, i) => (
                  <li key={`${g.project}-${i}`} className="pack-guest">
                    <strong>{g.name}</strong>
                    <span className="mono">{g.room ? L(`Oda ${g.room}`, `Room ${g.room}`) : ''}</span>
                    <span className="muted small">{g.group ?? '—'} · {g.project}</span>
                    {g.phone ? <a className="small" href={`tel:${g.phone}`}>{g.phone}</a> : <span />}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {online ? <Button variant="ghost" size="sm" busy={busy} onClick={() => void download()}>{L('Paketi yenile', 'Refresh pack')}</Button> : null}
        </div>
      ) : (
        <div className="stack-sm">
          <p className="muted small">{L('İnternet kesilirse kişi listesi (ad, oda, transfer grubu, telefon) telefonunuzda şifreli kalır.', 'If the internet drops, the people list (name, room, transfer group, phone) stays encrypted on your phone.')}</p>
          <Button icon="cloud" busy={busy} disabled={!online} onClick={() => void download()}>{L('Çevrimdışı için indir', 'Download for offline')}</Button>
        </div>
      )}
      {info ? <Callout tone="accent" icon="shield">{info}</Callout> : null}
      <p className="muted small">{L('Onay gerektiren işler çevrimdışı yapılmaz.', 'Actions that need approval are not done offline.')}</p>
      <InlineError message={error} />
    </section>
  );
}
