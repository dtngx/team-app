import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthLayout, MicrosoftLogo } from '../components/AuthLayout';
import { t } from '../i18n';
import { authClient } from '../lib/auth-client';
import { useConfig } from '../lib/queries';

export function SignInPage() {
  const { error: urlError } = useSearch({ from: '/anmelden' });
  const { data: config } = useConfig();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(urlError === 'not_invited' ? t.auth.notInvited : '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (config?.setupNeeded) void navigate({ to: '/einrichtung' });
  }, [config?.setupNeeded, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await authClient.signIn.email({ email, password });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? 'Anmeldung fehlgeschlagen.');
    if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
      return navigate({ to: '/anmelden/code' });
    }
    queryClient.removeQueries({ queryKey: ['me'] });
    await navigate({ to: '/' });
  };

  const microsoft = () =>
    authClient.signIn.social({
      provider: 'microsoft',
      callbackURL: '/',
      errorCallbackURL: '/anmelden',
    });

  return (
    <AuthLayout title={t.auth.signInTitle} sub={t.auth.signInSub}>
      {config?.microsoft && (
        <>
          <button className="btn wide" style={{ marginTop: 20 }} onClick={microsoft}>
            <MicrosoftLogo />
            {t.auth.microsoft}
          </button>
          <div className="or">{t.auth.or}</div>
        </>
      )}
      <form onSubmit={submit} style={config?.microsoft ? { marginTop: 0 } : undefined}>
        <div className="field">
          <label htmlFor="email">{t.auth.email}</label>
          <input
            id="email"
            className="input"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">{t.auth.password}</label>
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button className="btn primary wide" disabled={busy}>
          {t.auth.signIn}
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
    </AuthLayout>
  );
}
