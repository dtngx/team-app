import { useNavigate } from '@tanstack/react-router';
import { Info } from 'lucide-react';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import { useMe } from '../lib/queries';
import { initials } from '../lib/workspace';

export function StartPage() {
  const { data: me } = useMe();
  const { current, select } = useWorkspace();
  const navigate = useNavigate();
  if (!me) return null;

  return (
    <div className="wrap">
      <h1 className="h1">{t.start.hello(me.user.name)}</h1>
      <p className="sub">{t.start.today(current?.name ?? t.nav.noWorkspace)}</p>

      <h2 className="h2">{t.start.yourWorkspaces}</h2>
      {me.workspaces.length === 0 ? (
        <p className="muted">{t.start.none}</p>
      ) : (
        <div className="ws-list">
          {me.workspaces.map((w) => (
            <button
              key={w.id}
              className="ws-card"
              onClick={() => {
                select(w.id);
                void navigate({ to: '/w/$id/mitglieder', params: { id: w.id } });
              }}
              style={w.id === current?.id ? { borderColor: 'var(--accent)' } : undefined}
            >
              <span className="logo">{initials(w.name).slice(0, 1)}</span>
              <span>
                {w.name}
                <small>
                  {t.kinds[w.kind]} · {t.roles[w.role]}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="callout" style={{ marginTop: 28 }}>
        <Info size={16} style={{ flex: 'none', marginTop: 2, color: 'var(--c3)' }} />
        <span>{t.start.next}</span>
      </div>
    </div>
  );
}
