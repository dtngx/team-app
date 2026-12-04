import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { t } from '../i18n';
import { authClient } from '../lib/auth-client';
import { useMe } from '../lib/queries';

export function AccountPage() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [msg, setMsg] = useState('');
  if (!me) return null;

  const signOut = async () => {
    await authClient.signOut();
    qc.clear();
    await navigate({ to: '/anmelden' });
  };
  const signOutOthers = async () => {
    await authClient.revokeOtherSessions();
    setMsg(t.account.signedOutAll);
  };

  const rows: [string, string][] = [
    [t.auth.email, me.user.email],
    [t.account.method, me.hasPassword ? t.account.methodPassword : t.account.methodMicrosoft],
    [
      t.account.twoFactor,
      me.hasPassword ? (me.twoFactorEnabled ? t.account.active : '–') : t.account.viaMicrosoft,
    ],
  ];

  return (
    <div className="wrap" style={{ maxWidth: 620 }}>
      <h1 className="h1">{me.user.name}</h1>
      <p className="sub">{t.account.title}</p>
      <div className="card" style={{ marginTop: 20, padding: '4px 16px' }}>
        {rows.map(([k, v]) => (
          <div
            key={k}
            style={{
              display: 'grid',
              gridTemplateColumns: '180px minmax(0,1fr)',
              padding: '10px 0',
              borderBottom: '1px solid var(--edge2)',
            }}
          >
            <span className="muted">{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
      <div className="row-actions" style={{ marginTop: 20 }}>
        <button className="btn" onClick={signOut}>
          {t.account.signOut}
        </button>
        <button className="btn" onClick={signOutOthers}>
          {t.account.signOutAll}
        </button>
      </div>
      {msg && (
        <p className="note" style={{ marginTop: 8 }}>
          {msg}
        </p>
      )}
    </div>
  );
}
