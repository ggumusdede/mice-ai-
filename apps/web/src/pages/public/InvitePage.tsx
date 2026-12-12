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
import { getLocale, useT } from '../../i18n';
import { registerBiometric, webauthnSupported } from '../../lib/webauthn';
import { PublicLayout } from '../../components/PublicLayout';
import { Button, Callout, EmptyState, InlineError, Loading, TextInput } from '../../components/ui';
import { v6 } from '../../i18n/v06ui';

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
      <PublicLayout title={v6.invite.title}>
        <EmptyState icon="link" title={v6.invite.gone[code] ?? t.publicPages.invalidLink}>
          <Button onClick={() => nav('/giris')}>{v6.invite.toLogin}</Button>
        </EmptyState>
      </PublicLayout>
    );
  }
  if (!res.data) return <PublicLayout title={v6.invite.title}><Loading /></PublicLayout>;
  const v = res.data;

  if (accepted) {
    return (
      <PublicLayout agencyName={v.agencyName} title={v6.invite.created}>
        <div className="stack">
          <Callout tone="success" icon="check">{v6.invite.saved}</Callout>
          <p>
            {v6.invite.bioBefore}<strong>{v6.invite.bioIntro}</strong>{v6.invite.bioAfter}
          </p>
          {bioDone ? <Callout tone="success" icon="check">{v6.invite.bioAdded}</Callout> : null}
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
              }}>{v6.invite.bioAdd}</Button>
            ) : null}
            <Button variant={bioDone ? 'primary' : 'ghost'} onClick={() => nav('/', { replace: true })}>{bioDone ? v6.invite.goApp : v6.invite.skip}</Button>
          </div>
          {!webauthnSupported() ? <p className="muted small">{v6.invite.bioUnsupported}</p> : null}
        </div>
      </PublicLayout>
    );
  }

  const problem = password ? passwordProblem(password, v.email) : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return setError(problem);
    if (password !== password2) return setError(v6.invite.mismatch);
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
    <PublicLayout agencyName={v.agencyName} title={v.purpose === 'bootstrap' ? v6.invite.setupAdmin : v6.invite.joinTeam}
      subtitle={<>{v.fullName} · {v.email} · {t.role[v.role]}</>}>
      {v.passwordLoginEnabled ? (
        <form className="stack" onSubmit={submit} noValidate>
          <TextInput label={v6.invite.newPassword} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            hint={v6.invite.passwordHint(PASSWORD_MIN_LENGTH)} required />
          <TextInput label={v6.invite.newPassword2} type="password" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} required />
          {problem ? <p className="muted small">{problem}</p> : null}
          <InlineError message={error} />
          <Button type="submit" busy={busy} disabled={!password || !!problem || password !== password2}>{v6.invite.submit}</Button>
        </form>
      ) : <Callout>{v6.invite.ssoOnly}</Callout>}
      {v.ssoProviders.length ? (
        <div className="stack mt-xs">
          <p className="muted small">{v6.invite.orSso(v.email)}</p>
          {v.ssoProviders.includes('google') ? <Button variant="secondary" onClick={() => void startSso('google')}>{v6.invite.google}</Button> : null}
          {v.ssoProviders.includes('microsoft') ? <Button variant="secondary" onClick={() => void startSso('microsoft')}>{v6.invite.microsoft}</Button> : null}
        </div>
      ) : null}
      <p className="muted small">{v6.invite.singleUse(new Date(v.expiresAt).toLocaleString(getLocale()))}</p>
    </PublicLayout>
  );
}
