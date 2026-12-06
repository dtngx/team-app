import { contrast, personColor, personColorSuggestions, type MeDto } from '@team-app/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { ColorPicker } from '../components/ColorPicker';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { authClient } from '../lib/auth-client';
import { automaticColor } from '../lib/colors';
import { useMe } from '../lib/queries';
import { toast } from '../lib/toast';
import { initials } from '../lib/workspace';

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
      <PersonColorSection me={me} />
    </div>
  );
}

/** Eigene Personenfarbe: Avatar, Erwähnungen, Kalender, Cursor. */
function PersonColorSection({ me }: { me: MeDto }) {
  const qc = useQueryClient();
  const auto = automaticColor(me.user.id);
  const save = useMutation({
    mutationFn: (color: string | null) =>
      api<{ color: string | null }>('/api/me', { method: 'PATCH', body: { color } }),
    onSuccess: async () => {
      toast(t.colors.saved);
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => toast(errorText(e)),
  });
  const onChange = useCallback((c: string | null) => save.mutate(c), [save.mutate]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="set-sec">
      <h2>{t.colors.personTitle}</h2>
      <p>{t.colors.personIntro}</p>
      <ColorPicker
        value={me.user.color}
        suggestions={personColorSuggestions}
        defaultColor={auto}
        defaultLabel={t.colors.personAuto}
        adjust={personColor}
        onChange={onChange}
        preview={(draft) => {
          const c = draft ? personColor(draft) : auto;
          return (
            <>
              <div className="cp-line">
                <span className="av" style={{ background: c }}>
                  {initials(me.user.name)}
                </span>
                <span>{me.user.name}</span>
              </div>
              <div className="cp-line">
                <span>{t.colors.mention}</span>
                <span className="mention m-person">
                  <span className="av xs" style={{ background: c }} aria-hidden>
                    {initials(me.user.name)}
                  </span>
                  @{me.user.name}
                </span>
              </div>
              <div className="cp-line">
                <span className="cp-cursor" aria-hidden>
                  <i style={{ background: c }} />
                  <b style={{ background: c }}>{me.user.name.split(/\s+/)[0]}</b>
                </span>
              </div>
              <span className="cp-ratio">{t.colors.initialsRatio(contrast(c, '#ffffff'))}</span>
            </>
          );
        }}
      />
    </section>
  );
}
