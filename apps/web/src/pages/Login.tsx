import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { setToken } from '../api/client';
import { startSso, takeSsoVerifier, v05bApi } from '../api/v05bClient';
import { useApi } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { Button, InlineError, TextInput } from '../components/ui';
import { errorMessage } from '../api/client';
import { v6 } from '../i18n/v06ui';

export function LoginPage() {
  const t = useT();
  const { login, status } = useAuth();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [params] = useSearchParams();

  if (status === 'authenticated') return <Navigate to={loc.state?.from ?? '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err) || t.login.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login__card" onSubmit={submit} noValidate>
        <img src="/icon.svg" alt="" width={64} height={64} className="login__logo" />
        <h1 className="login__title">{t.app.short}</h1>
        <p className="login__sub">{t.login.subtitle}</p>
        <TextInput label={t.login.email} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        <TextInput label={t.login.password} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <InlineError message={error ?? ssoErrorText(params.get('error'))} />
        <Button type="submit" size="lg" busy={busy} className="btn--block">
          {t.login.submit}
        </Button>
        <SsoButtons />
        <button
          type="button"
          className="login__hint"
          onClick={() => {
            setEmail('admin@demo.test');
            setPassword('demo1234');
          }}
        >
          {t.login.demoHint}
        </button>
        <LanguageSwitch className="login__lang" />
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- v0.5 §20.13 SSO (Google / Microsoft)
function ssoErrorText(code: string | null): string | null {
  if (!code) return null;
  return v6.login.sso[code] ?? v6.login.ssoGeneric;
}

function SsoButtons() {
  const res = useApi(() => v05bApi.ssoProviders(), []);
  const enabled = (res.data ?? []).filter((p) => p.enabled);
  if (!enabled.length) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="muted small" style={{ textAlign: 'center', margin: '4px 0 0' }}>{v6.login.or}</p>
      {enabled.map((p) => (
        <Button key={p.provider} variant="secondary" className="btn--block" onClick={() => void startSso(p.provider)}>
          {p.provider === 'google' ? v6.login.google : v6.login.microsoft}
        </Button>
      ))}
    </div>
  );
}

/** /giris/sso?code=… — the IdP round trip ends here; the one-time code + our PKCE verifier become the session. */
export function SsoReturnPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { refresh, status } = useAuth();
  const [error, setError] = useState<string | null>(ssoErrorText(params.get('error')));
  const started = useRef(false);
  useEffect(() => {
    const code = params.get('code');
    if (!code || started.current) return;
    started.current = true;
    const verifier = takeSsoVerifier();
    if (!verifier) { setError(v6.login.noSession); return; }
    v05bApi.ssoExchange(code, verifier)
      .then(async (r) => { setToken(r.token); await refresh(); nav('/', { replace: true }); })
      .catch((e) => setError(errorMessage(e)));
  }, [params, nav, refresh]);
  if (status === 'authenticated' && !params.get('code')) return <Navigate to="/" replace />;
  return (
    <div className="login">
      <div className="login__card">
        <h1 className="login__title">{v6.login.title}</h1>
        {error ? (<><InlineError message={error} /><Button className="btn--block" onClick={() => nav('/giris', { replace: true })}>{v6.login.backToLogin}</Button></>) : <p className="muted">{v6.login.signingIn}</p>}
      </div>
    </div>
  );
}
