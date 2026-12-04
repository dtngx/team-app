import type { InvitationInfoDto } from '@team-app/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { AuthLayout, MicrosoftLogo } from '../components/AuthLayout';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { authClient } from '../lib/auth-client';
import { useConfig } from '../lib/queries';

export function InvitationPage() {
  const { token } = useParams({ from: '/einladung/$token' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: config } = useConfig();
  const info = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api<InvitationInfoDto>(`/api/invitations/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (info.isPending) return <div className="center">{t.app.loading}</div>;
  if (info.isError) {
    return (
      <AuthLayout title={t.invite.title}>
        <p className="error">{t.invite.invalid}</p>
      </AuthLayout>
    );
  }
  const inv = info.data;

  const register = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/invitations/${encodeURIComponent(token)}/register`, {
        method: 'POST',
        body: { name, password },
      });
      queryClient.removeQueries({ queryKey: ['me'] });
      await navigate({ to: '/konto/2fa' });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const microsoft = () =>
    authClient.signIn.social({
      provider: 'microsoft',
      callbackURL: '/',
      errorCallbackURL: '/anmelden',
    });

  return (
    <AuthLayout
      title={t.invite.title}
      sub={inv.workspaces.length ? t.invite.sub(inv.workspaces.join(', ')) : t.invite.subNone}
    >
      {config?.microsoft && (
        <>
          <button className="btn wide" style={{ marginTop: 20 }} onClick={microsoft}>
            <MicrosoftLogo />
            {t.invite.microsoft}
          </button>
          <p className="note">{t.invite.microsoftHint(inv.email)}</p>
          <div className="or">{t.invite.orPassword}</div>
        </>
      )}
      <form onSubmit={register} style={config?.microsoft ? { marginTop: 0 } : undefined}>
        <div className="field">
          <label htmlFor="email">{t.auth.email}</label>
          <input id="email" className="input" value={inv.email} readOnly autoComplete="username" />
        </div>
        <div className="field">
          <label htmlFor="name">{t.invite.name}</label>
          <input
            id="name"
            className="input"
            required
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">{t.invite.password}</label>
          <input
            id="password"
            className="input"
            type="password"
            minLength={10}
            required
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button className="btn primary wide" disabled={busy}>
          {t.invite.create}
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
