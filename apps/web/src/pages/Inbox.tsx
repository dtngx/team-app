import { useNavigate } from '@tanstack/react-router';
import { AtSign, CheckSquare } from 'lucide-react';
import { useEffect } from 'react';
import { useWorkspace } from '../components/Shell';
import { openTaskFrom, taskTitle } from '../components/TaskFromMention';
import { t } from '../i18n';
import { useMarkRead, useNotifications } from '../lib/comments';
import { PageIcon } from '../lib/icons';
import { useMe } from '../lib/queries';
import { ago } from '../lib/time';
import { avatarColor, initials } from '../lib/workspace';

/** Eingang: Erwähnungen in Kommentaren, neueste zuerst. */
export function InboxPage() {
  const { data = [], isLoading } = useNotifications();
  const markRead = useMarkRead();
  const { data: me } = useMe();
  const { current } = useWorkspace();
  const navigate = useNavigate();
  const unread = data.filter((n) => !n.read);

  useEffect(() => {
    document.title = `${t.inbox.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, []);

  return (
    <div className="wrap inbox">
      <h1 className="page-title module-title">{t.inbox.title}</h1>
      <div className="inbox-sub">
        <p className="module-sub">{t.inbox.sub}</p>
        {unread.length > 0 && (
          <button className="btn ghost sm" onClick={() => markRead.mutate(undefined)}>
            {t.inbox.allRead}
          </button>
        )}
      </div>
      {!isLoading && !data.length && (
        <div className="empty" style={{ marginTop: 24 }}>
          <AtSign aria-hidden />
          <b>{t.inbox.emptyTitle}</b>
          <p>{t.inbox.empty}</p>
        </div>
      )}
      <ul className="inbox-list">
        {data.map((n) => {
          // Seiten anderer Büros im aktuellen Workspace öffnen.
          const own = me?.workspaces.some((w) => w.id === n.page.workspaceId);
          const ws = own ? n.page.workspaceId : (current?.id ?? n.page.workspaceId);
          return (
            <li key={n.id} className="inbox-row">
              <button
                className={`inbox-item${n.read ? '' : ' unread'}`}
                onClick={() => {
                  if (!n.read) markRead.mutate([n.id]);
                  void navigate({
                    to: '/w/$id/seite/$pageId',
                    params: { id: ws, pageId: n.page.id },
                    hash:
                      n.source === 'comment'
                        ? n.page.kind === 'canvas' && n.threadId
                          ? `c-${n.threadId}`
                          : 'kommentare'
                        : undefined,
                  });
                }}
              >
                {n.actor ? (
                  <span className="av" style={{ background: avatarColor(n.actor.id) }}>
                    {initials(n.actor.name)}
                  </span>
                ) : (
                  <span className="av" />
                )}
                <span className="inbox-main">
                  <span className="inbox-line">
                    {n.kind === 'task' ? (
                      <>
                        <b>{n.actor?.name ?? t.comments.unknown}</b> {t.taskComposer.assigned}{' '}
                      </>
                    ) : n.actor?.id === me?.user.id ? (
                      <>
                        <b>{t.inbox.self}</b> {t.inbox.selfMentioned}{' '}
                      </>
                    ) : (
                      <>
                        <b>{n.actor?.name ?? t.comments.unknown}</b> {t.inbox.mentioned}{' '}
                      </>
                    )}
                    <span className="inbox-page">
                      <PageIcon icon={n.page.icon} kind={n.page.kind} size={14} />
                      {n.page.title || t.db.untitled}
                    </span>
                  </span>
                  {n.excerpt && (
                    <span className="inbox-excerpt">
                      <span className="inbox-source">{t.inbox.sources[n.source]}</span>
                      {n.excerpt}
                    </span>
                  )}
                </span>
                <time dateTime={n.createdAt}>{ago(n.createdAt)}</time>
              </button>
              {n.kind !== 'task' && (
                <button
                  className="icon-btn inbox-task"
                  title={t.inbox.asTask}
                  aria-label={t.inbox.asTask}
                  onClick={() =>
                    me &&
                    openTaskFrom(
                      {
                        sourceId: n.page.id,
                        workspaceId: ws,
                        title: n.page.title,
                        icon: n.page.icon,
                        kind: n.page.kind,
                      },
                      // Feld: „Name: Text“ → nur der Text.
                      taskTitle(
                        n.source === 'cell' ? n.excerpt.replace(/^[^:]*:\s*/, '') : n.excerpt,
                        me.user.name,
                      ),
                      me.user,
                    )
                  }
                >
                  <CheckSquare />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
