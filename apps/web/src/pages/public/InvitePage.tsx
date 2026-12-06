// /davet/:token — staff invite / first-admin setup link (single use). Step 1: set a password (or sign in with the same Google /
// Microsoft address). Step 2: register Face ID / the device key for approvals (can be done later from the menu).
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { passwordProblem, PASSWORD_MIN_LENGTH } from '@mice/shared';
import { ApiClientError, errorMessage, setToken } from '../../api/client';
import { useApi } from '../../api/hooks';
import { pilotApi } from '../../api/pilotClient';
import { startSso } from '../../api/v05bClient';
import { useAuth } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import { registerBiometric, webauthnSupported } from '../../lib/webauthn';
import { PublicLayout } from '../../components/PublicLayout';
import { Button, Callout, EmptyState, InlineError, Loading, TextInput } from '../../components/ui';

const GONE: Record<string, string> = {
  INVITE_USED: 'Bu davet bağlantısı zaten kullanıldı. Şifrenizle giriş yapabilirsiniz.',
  INVITE_EXPIRED: 'Davet bağlantısının süresi doldu. Yöneticinizden yeni bir davet isteyin.',
  INVITE_REVOKED: 'Bu davet bağlantısı geçersiz (yenisi gönderilmiş olabilir).',
};

export function InvitePage() {
  const t = useT();
  const { token = '' } = useParams();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const res = useApi(() => pilotApi.inviteView(token), [token]);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [bioDone, setBioDone] = useState(false);

  if (res.error && !res.data && !accepted) {
    const code = res.error instanceof ApiClientError ? res.error.code : '';
    return (
      <PublicLayout title="Davet">
        <EmptyState icon="link" title={GONE[code] ?? t.publicPages.invalidLink}>
          <Button onClick={() => nav('/giris')}>Girişe git</Button>
        </EmptyState>
      </PublicLayout>
    );
  }
  if (!res.data) return <PublicLayout title="Davet"><Loading /></PublicLayout>;
  const v = res.data;

  if (accepted) {
    return (
      <PublicLayout agencyName={v.agencyName} title="Hesabınız açıldı">
        <div className="stack">
          <Callout tone="success" icon="check">Şifreniz kaydedildi, giriş yaptınız.</Callout>
          <p>
            Para, sözleşme ve müşteri teklifi onayları <strong>Face ID / cihaz anahtarı</strong> ister. Bu cihazı şimdi ekleyin
            (telefonda ve bilgisayarda ayrı ayrı).
          </p>
          {bioDone ? <Callout tone="success" icon="check">Face ID / cihaz anahtarı eklendi.</Callout> : null}
          <InlineError message={error} />
          <div className="row">
            {!bioDone && webauthnSupported() ? (
              <Button busy={busy} icon="faceid" onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  if (await registerBiometric(password)) setBioDone(true);
                } catch (e) {
                  setError(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}>Face ID / cihaz anahtarı ekle</Button>
            ) : null}
            <Button variant={bioDone ? 'primary' : 'ghost'} onClick={() => nav('/', { replace: true })}>{bioDone ? 'Uygulamaya geç' : 'Şimdilik geç'}</Button>
          </div>
          {!webauthnSupported() ? <p className="muted small">Bu tarayıcı Face ID / cihaz anahtarını desteklemiyor; uygulamayı telefonunuzda HTTPS adresinden açıp menüden ekleyin.</p> : null}
        </div>
      </PublicLayout>
    );
  }

  const problem = password ? passwordProblem(password, v.email) : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return setError(problem);
    if (password !== password2) return setError('Şifreler aynı değil');
    setBusy(true);
    setError(null);
    try {
      const r = await pilotApi.acceptInvite(token, password);
      setToken(r.token);
      await refresh();
      setAccepted(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout agencyName={v.agencyName} title={v.purpose === 'bootstrap' ? 'Yönetici hesabını kurun' : 'Ekibe katılın'}
      subtitle={<>{v.fullName} · {v.email} · {t.role[v.role]}</>}>
      {v.passwordLoginEnabled ? (
        <form className="stack" onSubmit={submit} noValidate>
          <TextInput label="Yeni şifre" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            hint={`En az ${PASSWORD_MIN_LENGTH} karakter, harf ve rakam; e-posta adınızı içermesin.`} required />
          <TextInput label="Yeni şifre (tekrar)" type="password" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} required />
          {problem ? <p className="muted small">{problem}</p> : null}
          <InlineError message={error} />
          <Button type="submit" busy={busy} disabled={!password || !!problem || password !== password2}>Şifreyi kaydet ve giriş yap</Button>
        </form>
      ) : <Callout>Bu acentada giriş Google / Microsoft hesabıyla yapılır.</Callout>}
      {v.ssoProviders.length ? (
        <div className="stack mt-xs">
          <p className="muted small">veya aynı e-posta adresiyle ({v.email}) şirket hesabınızla girin — davet otomatik kabul edilir:</p>
          {v.ssoProviders.includes('google') ? <Button variant="secondary" onClick={() => void startSso('google')}>Google ile devam et</Button> : null}
          {v.ssoProviders.includes('microsoft') ? <Button variant="secondary" onClick={() => void startSso('microsoft')}>Microsoft ile devam et</Button> : null}
        </div>
      ) : null}
      <p className="muted small">Bağlantı tek kullanımlıktır; {new Date(v.expiresAt).toLocaleString('tr-TR')} tarihine kadar geçerlidir.</p>
    </PublicLayout>
  );
}
