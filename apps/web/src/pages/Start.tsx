import { Link, useNavigate } from '@tanstack/react-router';
import { Info, Plus } from 'lucide-react';
import { PageIcon } from '../components/PageTree';
import { MyWeek } from '../components/tasks/MyWeek';
import { useWorkspace, WorkspaceLogo } from '../components/Shell';
import { t } from '../i18n';
import { usePageActions, useRecent } from '../lib/pages';
import { useMe } from '../lib/queries';
import { ago } from '../lib/time';

export function StartPage() {
  const { data: me } = useMe();
  const { current, select } = useWorkspace();
  const navigate = useNavigate();
  const { data: recent } = useRecent(current?.id);
  const { create } = usePageActions(current?.id);
  if (!me) return null;

  const newPage = async () => {
    if (!current) return;
    const node = await create.mutateAsync({ draft: true });
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: current.id, pageId: node.id } });
  };

  return (
    <div className="wrap">
      <h1 className="h1">{t.start.hello(me.user.name)}</h1>
      <p className="sub">{t.start.today(current?.name ?? t.nav.noWorkspace)}</p>

      {current && <MyWeek wsId={current.id} userId={me.user.id} />}

      {current && (
        <>
          <div className="h2-row">
            <h2 className="h2">{t.start.recent}</h2>
            <button className="btn sm" onClick={() => void newPage()}>
              <Plus size={14} />
              {t.wiki.newPage}
            </button>
          </div>
          {recent && recent.length === 0 && <p className="muted">{t.start.noRecent}</p>}
          <div className="recent">
            {recent?.map((p) => (
              <Link
                key={p.id}
                to="/w/$id/seite/$pageId"
                params={{ id: p.workspaceId, pageId: p.id }}
                className="recent-card"
              >
                <PageIcon icon={p.icon} size={20} />
                <span className="recent-title">{p.title || t.wiki.untitled}</span>
                <small>{t.wiki.edited(ago(p.updatedAt), p.updatedBy)}</small>
              </Link>
            ))}
          </div>
        </>
      )}

      <h2 className="h2">{t.start.yourWorkspaces}</h2>
      {me.workspaces.length === 0 ? (
        <p className="muted">{t.start.none}</p>
      ) : (
        <div className="ws-list">
          {me.workspaces.map((w) => (
            <button
              key={w.id}
              className="ws-card"
              onClick={() => select(w.id)}
              style={w.id === current?.id ? { borderColor: 'var(--accent)' } : undefined}
            >
              <WorkspaceLogo ws={w} />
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
