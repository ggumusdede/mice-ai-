// Profile sheet: "E-posta hesabını bağla" (Google / Microsoft) — per-user OAuth mailbox for §3.3 sending from the user's own
// address — plus the user's own phone for the §15 critical-notification fallback (WhatsApp / SMS).
import { useEffect, useState } from 'react';
import { errorMessage, request } from '../api/client';
import { Button, Callout } from './ui';
import { useToast } from './Toast';
import { v6 } from '../i18n/v06ui';

interface MailAccount { id: string; provider: 'google' | 'microsoft'; emailAddress: string; status: 'active' | 'needs_reauth'; lastError: string | null }
interface MailAccountsResponse { items: MailAccount[]; providers: { google: boolean; microsoft: boolean }; emailProvider: string; fallback: string }

const PROVIDER_LABEL = { google: 'Google', microsoft: 'Microsoft' } as const;

export function MailAccountConnect() {
  const toast = useToast();
  const [data, setData] = useState<MailAccountsResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [phoneLive, setPhoneLive] = useState(false);
  const load = () => request<MailAccountsResponse>('GET', '/mail/accounts').then(setData).catch(() => setData(null));
  useEffect(() => {
    load();
    request<{ phone: string | null; channelLive: boolean }>('GET', '/me/notify-phone').then((r) => { setPhone(r.phone ?? ''); setPhoneLive(r.channelLive); }).catch(() => undefined);
    // result of the OAuth redirect (?mail_oauth=connected|error&reason=…)
    const q = new URLSearchParams(window.location.search);
    const r = q.get('mail_oauth');
    if (r) {
      toast(r === 'connected' ? v6.mail.connected(q.get('address') ?? '') : v6.mail.connectFailed(v6.mail.reasons[q.get('reason') ?? ''] ?? ''), r === 'connected' ? undefined : 'danger');
      ['mail_oauth', 'reason', 'provider', 'address'].forEach((k) => q.delete(k));
      window.history.replaceState(null, '', `${window.location.pathname}${q.toString() ? `?${q}` : ''}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const oauthOn = !!data && (data.providers.google || data.providers.microsoft);
  if (!data || (!oauthOn && !phoneLive)) return null;
  const acc = oauthOn ? data.items[0] : undefined;
  return (
    <div className="stack">
      {!oauthOn ? null : acc ? (
        <Callout tone={acc.status === 'active' ? 'neutral' : 'danger'} icon="link">
          {acc.status === 'active' ? v6.mail.active(acc.emailAddress, PROVIDER_LABEL[acc.provider]) : v6.mail.expired(acc.emailAddress)}
        </Callout>
      ) : (
        <p className="muted">{v6.mail.notConnected}{data.emailProvider === 'oauth' ? (data.fallback === 'hold' ? v6.mail.hold : v6.mail.viaAgency) : '.'}</p>
      )}
      {!oauthOn ? null : (['google', 'microsoft'] as const).filter((p) => data.providers[p]).map((p) => (
        <Button key={p} variant="secondary" icon="link" busy={busy === p} onClick={async () => {
          setBusy(p);
          try {
            const r = await request<{ url: string }>('GET', `/mail/oauth/${p}/start`);
            window.location.assign(r.url);
          } catch (e) {
            toast(errorMessage(e), 'danger');
            setBusy(null);
          }
        }}>
          {acc ? v6.mail.reconnect(PROVIDER_LABEL[p]) : v6.mail.connect(PROVIDER_LABEL[p])}
        </Button>
      ))}
      {acc ? (
        <Button variant="secondary" icon="x" busy={busy === 'off'} onClick={async () => {
          setBusy('off');
          try {
            await request('POST', `/mail/accounts/${acc.id}/disconnect`, {});
            toast(v6.mail.disconnected);
            await load();
          } catch (e) {
            toast(errorMessage(e), 'danger');
          } finally {
            setBusy(null);
          }
        }}>{v6.mail.disconnect}</Button>
      ) : null}
      {phoneLive ? <input className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder={v6.mail.phone} aria-label={v6.mail.phone}
        value={phone} onChange={(e) => setPhone(e.target.value)}
        onBlur={() => request<{ phone: string | null }>('POST', '/me/notify-phone', { phone: phone.trim() || null }).then((r) => setPhone(r.phone ?? '')).catch((e) => toast(errorMessage(e), 'danger'))} /> : null}
    </div>
  );
}
