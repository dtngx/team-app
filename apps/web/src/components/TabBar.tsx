import { Link } from '@tanstack/react-router';
import { Calendar, CheckSquare, Home, Inbox, LayoutGrid, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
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
 * Beim Scrollen nach unten wird die Leiste kleiner (nur Symbole), nach oben wieder voll,
 * wie die Tab Bar in iOS 26/27.
 */
function useMinimized(pathname: string) {
  const [min, setMin] = useState(false);
  useEffect(() => {
    setMin(false);
    const el = document.querySelector('.content');
    if (!el) return;
    let last = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      if (y < 24) setMin(false);
      else if (y > last + 6) setMin(true);
      else if (y < last - 6) setMin(false);
      last = y;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [pathname]);
  return min;
}

/**
 * Schwebende Reiterleiste auf dem Telefon (Stil iOS 27): Kapsel mit den vier häufigsten
 * Bereichen und „Mehr“ (Seitenbaum, Module, Workspace, Konto), daneben runder Suchknopf.
 */
export function TabBar(props: {
  workspaceId?: string;
  pathname: string;
  unread: number;
  moreOpen: boolean;
  onMore: () => void;
  onTab: () => void;
  onSearch: () => void;
}) {
  const min = useMinimized(props.pathname) && !props.moreOpen;
  const active: Tab = props.moreOpen ? 'more' : tabFor(props.pathname);
  const tap = (tab: Tab) => () => {
    if (active === tab) toTop();
    props.onTab();
  };
  const cls = (tab: Tab) => `tb-item${active === tab ? ' on' : ''}`;
  const ws = props.workspaceId;

  return (
    <div className={`tabbar${min ? ' min' : ''}`}>
      <nav className="tb-pill" aria-label={t.nav.tabs}>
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
      <button
        type="button"
        className="tb-search"
        aria-label={t.nav.search}
        onClick={props.onSearch}
      >
        <Search />
      </button>
    </div>
  );
}
