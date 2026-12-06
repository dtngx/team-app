import { Link } from '@tanstack/react-router';
import { Calendar, CheckSquare, Home, Inbox, LayoutGrid } from 'lucide-react';
import { t } from '../i18n';

type Tab = 'start' | 'tasks' | 'calendar' | 'inbox' | 'more';

/** Welcher Reiter zu einer Adresse gehört; alles ohne eigenen Reiter liegt unter „Mehr“. */
export function tabFor(pathname: string): Tab {
  if (pathname === '/') return 'start';
  if (pathname === '/eingang') return 'inbox';
  if (/^\/w\/[^/]+\/aufgaben$/.test(pathname)) return 'tasks';
  if (/^\/w\/[^/]+\/kalender$/.test(pathname)) return 'calendar';
  return 'more';
}

/** Ein erneuter Tipp auf den aktiven Reiter scrollt nach oben, wie in nativen Apps. */
function toTop() {
  document.querySelector('.content')?.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * Untere Reiterleiste auf dem Telefon: die vier häufigsten Bereiche und „Mehr“
 * (öffnet Seitenbaum, Module, Workspace und Konto als eigene Ansicht).
 */
export function TabBar(props: {
  workspaceId?: string;
  pathname: string;
  unread: number;
  moreOpen: boolean;
  onMore: () => void;
  onTab: () => void;
}) {
  const active: Tab = props.moreOpen ? 'more' : tabFor(props.pathname);
  const tap = (tab: Tab) => () => {
    if (active === tab) toTop();
    props.onTab();
  };
  const cls = (tab: Tab) => `tb-item${active === tab ? ' on' : ''}`;
  const ws = props.workspaceId;

  return (
    <nav className="tabbar" aria-label={t.nav.tabs}>
      <Link to="/" className={cls('start')} onClick={tap('start')}>
        <Home />
        <span>{t.nav.start}</span>
      </Link>
      {ws ? (
        <Link
          to="/w/$id/aufgaben"
          params={{ id: ws }}
          className={cls('tasks')}
          onClick={tap('tasks')}
        >
          <CheckSquare />
          <span>{t.nav.tasks}</span>
        </Link>
      ) : (
        <span className="tb-item" aria-disabled>
          <CheckSquare />
          <span>{t.nav.tasks}</span>
        </span>
      )}
      {ws ? (
        <Link
          to="/w/$id/kalender"
          params={{ id: ws }}
          className={cls('calendar')}
          onClick={tap('calendar')}
        >
          <Calendar />
          <span>{t.nav.calendar}</span>
        </Link>
      ) : (
        <span className="tb-item" aria-disabled>
          <Calendar />
          <span>{t.nav.calendar}</span>
        </span>
      )}
      <Link to="/eingang" className={cls('inbox')} onClick={tap('inbox')}>
        <span className="tb-icon">
          <Inbox />
          {props.unread > 0 && (
            <span className="tb-badge">{props.unread > 99 ? '99+' : props.unread}</span>
          )}
        </span>
        <span>{t.nav.inbox}</span>
      </Link>
      <button
        type="button"
        className={cls('more')}
        aria-expanded={props.moreOpen}
        onClick={props.onMore}
      >
        <LayoutGrid />
        <span>{t.nav.more}</span>
      </button>
    </nav>
  );
}
