import type { MembershipDto } from '@team-app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  ArrowLeft,
  Calendar,
  CheckSquare,
  ChevronsUpDown,
  Clock,
  DoorOpen,
  Folder,
  Home,
  Inbox,
  LogOut,
  Menu,
  MoreHorizontal,
  Moon,
  PenTool,
  TextQuote,
  Receipt,
  Search,
  Settings,
  Shield,
  Sun,
  User,
  Users,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { t } from '../i18n';
import { authClient } from '../lib/auth-client';
import { useMe } from '../lib/queries';
import { applyTheme, isDark } from '../lib/theme';
import { avatarColor, initials, pickWorkspace, rememberWorkspace } from '../lib/workspace';
import { useNotifications } from '../lib/comments';
import { searchPages, usePageActions } from '../lib/pages';
import { openSnippetDialog } from '../lib/snippets';
import { PageTree } from './PageTree';
import { Palette, type PaletteItem } from './Palette';
import { SnippetAssist, SnippetDialogHost } from './Snippets';
import { Toasts } from './Toasts';

type WorkspaceCtx = { current?: MembershipDto; select: (id: string) => void };
const WorkspaceContext = createContext<WorkspaceCtx>({ select: () => {} });
export const useWorkspace = () => useContext(WorkspaceContext);

/** Stellen in der Kopfzeile, die eine Seite füllen kann (Brotkrumen, Werkzeuge). */
type TopBarCtx = { crumb: HTMLElement | null; tools: HTMLElement | null };
const TopBarContext = createContext<TopBarCtx>({ crumb: null, tools: null });
export const useTopBar = () => useContext(TopBarContext);

export function Shell() {
  const { data: me } = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [selected, setSelected] = useState<string | undefined>();
  const [sideOpen, setSideOpen] = useState(false);
  const [wsMenu, setWsMenu] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dark, setDark] = useState(isDark);
  const [crumbEl, setCrumbEl] = useState<HTMLElement | null>(null);
  const [toolsEl, setToolsEl] = useState<HTMLElement | null>(null);

  const workspaces = me?.workspaces ?? [];
  const routeWs = pathname.match(/^\/w\/([^/]+)/)?.[1];
  const current =
    workspaces.find((w) => w.id === (routeWs ?? selected)) ?? pickWorkspace(workspaces);

  const select = (id: string) => {
    setSelected(id);
    rememberWorkspace(id);
    setWsMenu(false);
    if (pathname.includes('/seite/')) void navigate({ to: '/' });
    else if (routeWs) void navigate({ to: pathname.replace(routeWs, id) as '/' });
  };

  useEffect(() => setSideOpen(false), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const pageActions = usePageActions(current?.id);
  const newPage = async () => {
    if (!current) return;
    const node = await pageActions.create.mutateAsync({});
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: current.id, pageId: node.id } });
  };

  const searchPalette = useCallback(
    async (q: string): Promise<PaletteItem[]> =>
      (await searchPages(q)).map((h) => ({
        kind: t.palette.kindPage,
        label: h.title || t.wiki.untitled,
        detail: h.workspaceName,
        snippet: h.snippet,
        run: () =>
          navigate({ to: '/w/$id/seite/$pageId', params: { id: h.workspaceId, pageId: h.id } }),
      })),
    [navigate],
  );

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: '/anmelden' });
  };

  const toggleTheme = () => {
    applyTheme(dark ? 'light' : 'dark');
    setDark(!dark);
  };

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { kind: t.palette.kindArea, label: t.nav.start, run: () => navigate({ to: '/' }) },
      { kind: t.palette.kindArea, label: t.nav.account, run: () => navigate({ to: '/konto' }) },
    ];
    if (current) {
      items.push({ kind: t.palette.kindCommand, label: t.palette.newPage, run: newPage });
      items.push({
        kind: t.palette.kindCommand,
        label: t.snippets.new,
        run: () => openSnippetDialog({ workspaceId: current.id }),
      });
      items.push({
        kind: t.palette.kindArea,
        label: `${t.nav.snippets} · ${current.name}`,
        run: () => navigate({ to: '/w/$id/snippets', params: { id: current.id } }),
      });
      items.push({
        kind: t.palette.kindArea,
        label: `${t.nav.members} · ${current.name}`,
        run: () => navigate({ to: '/w/$id/mitglieder', params: { id: current.id } }),
      });
    }
    for (const w of workspaces) {
      items.push({ kind: t.palette.kindWorkspace, label: w.name, run: () => select(w.id) });
    }
    if (me?.instanceRole === 'admin') {
      items.push({
        kind: t.palette.kindArea,
        label: t.nav.admin,
        run: () => navigate({ to: '/verwaltung' }),
      });
    }
    items.push(
      {
        kind: t.palette.kindCommand,
        label: dark ? t.nav.themeLight : t.nav.themeDark,
        run: toggleTheme,
      },
      { kind: t.palette.kindCommand, label: t.nav.signOut, run: signOut },
    );
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaces, current, me, dark]);

  const crumb = crumbFor(pathname);
  const { data: notes } = useNotifications();
  const unread = notes?.filter((n) => !n.read).length ?? 0;

  if (!me) return null;
  return (
    <WorkspaceContext.Provider value={{ current, select }}>
      <div className="app">
        <aside className={`side${sideOpen ? ' open' : ''}`} aria-label={t.nav.menu}>
          <div style={{ position: 'relative' }}>
            <button
              className="ws-switch"
              onClick={() => setWsMenu((o) => !o)}
              aria-expanded={wsMenu}
            >
              <span className="logo">{current ? initials(current.name).slice(0, 1) : '–'}</span>
              <span className="crumb" style={{ color: 'var(--c0)' }}>
                {current?.name ?? t.nav.noWorkspace}
              </span>
              <ChevronsUpDown className="chev" size={14} />
            </button>
            {wsMenu && (
              <WorkspaceMenu
                list={workspaces}
                currentId={current?.id}
                onSelect={select}
                onClose={() => setWsMenu(false)}
              />
            )}
          </div>
          <button className="search" onClick={() => setPaletteOpen(true)}>
            <Search size={14} />
            {t.nav.search}
            <kbd>Strg K</kbd>
          </button>

          <Link to="/" className="nav" activeOptions={{ exact: true }}>
            <Home />
            {t.nav.start}
          </Link>
          <Link to="/eingang" className="nav">
            <Inbox />
            {t.nav.inbox}
            {unread > 0 && <span className="nav-badge">{unread}</span>}
          </Link>

          {current && <PageTree workspaceId={current.id} />}

          <div className="grp">{t.nav.modules}</div>
          {current && (
            <>
              <Link to="/w/$id/projekte" params={{ id: current.id }} className="nav">
                <Folder />
                {t.nav.projects}
              </Link>
              <Link to="/w/$id/kontakte" params={{ id: current.id }} className="nav">
                <User />
                {t.nav.contacts}
              </Link>
              <Link to="/w/$id/aufgaben" params={{ id: current.id }} className="nav">
                <CheckSquare />
                {t.nav.tasks}
              </Link>
              <Link to="/w/$id/kalender" params={{ id: current.id }} className="nav">
                <Calendar />
                {t.nav.calendar}
              </Link>
              <Link to="/w/$id/zeiten" params={{ id: current.id }} className="nav">
                <Clock />
                {t.nav.times}
              </Link>
              <Link to="/w/$id/raeume" params={{ id: current.id }} className="nav">
                <DoorOpen />
                {t.nav.rooms}
              </Link>
              <Link to="/w/$id/kosten" params={{ id: current.id }} className="nav">
                <Receipt />
                {t.nav.costs}
              </Link>
            </>
          )}
          {current && (
            <Link to="/w/$id/canvas" params={{ id: current.id }} className="nav">
              <PenTool />
              {t.nav.canvas}
            </Link>
          )}
          {current && (
            <Link to="/w/$id/snippets" params={{ id: current.id }} className="nav">
              <TextQuote />
              {t.nav.snippets}
            </Link>
          )}

          {current && (
            <>
              <div className="grp">{t.nav.workspace}</div>
              <Link to="/w/$id/mitglieder" params={{ id: current.id }} className="nav">
                <Users />
                {t.nav.members}
              </Link>
              {current.role === 'admin' && (
                <Link to="/w/$id/einstellungen" params={{ id: current.id }} className="nav">
                  <Settings />
                  {t.nav.settings}
                </Link>
              )}
            </>
          )}

          {me.instanceRole === 'admin' && (
            <>
              <div className="grp">{t.nav.system}</div>
              <Link to="/verwaltung" className="nav">
                <Shield />
                {t.nav.admin}
              </Link>
            </>
          )}

          <div className="side-foot">
            <Link to="/konto" className="nav" style={{ padding: 0, flex: 1 }} title={t.nav.account}>
              <span className="av" style={{ background: avatarColor(me.user.id) }}>
                {initials(me.user.name)}
              </span>
              <span className="name">{me.user.name}</span>
            </Link>
            <button
              className="icon-btn"
              onClick={toggleTheme}
              title={dark ? t.nav.themeLight : t.nav.themeDark}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <button className="icon-btn" onClick={signOut} title={t.nav.signOut}>
              <LogOut />
            </button>
          </div>
        </aside>

        <main className="main">
          <header className="top">
            <button
              className="icon-btn menu-btn"
              onClick={() => setSideOpen((o) => !o)}
              aria-label={t.nav.menu}
            >
              <Menu />
            </button>
            {!isTabRoot(pathname) && (
              <button
                className="icon-btn back-btn"
                onClick={() => history.back()}
                aria-label={t.nav.back}
                title={t.nav.back}
              >
                <ArrowLeft />
              </button>
            )}
            {crumb ? (
              <div className="crumb">
                {current && crumb.inWorkspace ? `${current.name} / ` : ''}
                <b>{crumb.title}</b>
              </div>
            ) : (
              <div className="crumb" ref={setCrumbEl} />
            )}
            <div className="tools" ref={setToolsEl} />
            <button
              className="icon-btn m-search"
              onClick={() => setPaletteOpen(true)}
              aria-label={t.nav.search}
              title={t.nav.search}
            >
              <Search />
            </button>
          </header>
          <div className="content">
            <TopBarContext.Provider value={{ crumb: crumbEl, tools: toolsEl }}>
              <Outlet />
            </TopBarContext.Provider>
          </div>
        </main>
        <TabBar
          workspaceId={current?.id}
          unread={unread}
          moreOpen={sideOpen}
          onMore={() => setSideOpen((o) => !o)}
        />
      </div>
      {sideOpen && <div className="side-scrim" onClick={() => setSideOpen(false)} />}
      {paletteOpen && (
        <Palette
          items={paletteItems}
          search={searchPalette}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      <SnippetAssist />
      <SnippetDialogHost />
      <Toasts />
    </WorkspaceContext.Provider>
  );
}

/** Seiten, die direkt über die Tableiste erreichbar sind (dort kein Zurück-Knopf). */
function isTabRoot(pathname: string) {
  return (
    pathname === '/' ||
    pathname === '/eingang' ||
    /^\/w\/[^/]+\/(aufgaben|kalender)$/.test(pathname)
  );
}

/** Tableiste unten auf dem Telefon: die wichtigsten Bereiche, „Mehr“ öffnet die Seitenleiste. */
function TabBar(props: {
  workspaceId?: string;
  unread: number;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const { workspaceId: id } = props;
  return (
    <nav className="tabbar" aria-label={t.nav.menu}>
      <Link to="/" className="tab" activeOptions={{ exact: true }}>
        <Home />
        <span>{t.nav.start}</span>
      </Link>
      {id ? (
        <Link to="/w/$id/aufgaben" params={{ id }} className="tab">
          <CheckSquare />
          <span>{t.nav.tasks}</span>
        </Link>
      ) : null}
      {id ? (
        <Link to="/w/$id/kalender" params={{ id }} className="tab">
          <Calendar />
          <span>{t.nav.calendar}</span>
        </Link>
      ) : null}
      <Link to="/eingang" className="tab">
        <span className="tab-ic">
          <Inbox />
          {props.unread > 0 && <span className="tab-badge">{props.unread}</span>}
        </span>
        <span>{t.nav.inbox}</span>
      </Link>
      <button
        type="button"
        className={`tab${props.moreOpen ? ' active' : ''}`}
        onClick={props.onMore}
        aria-expanded={props.moreOpen}
      >
        <MoreHorizontal />
        <span>{t.nav.more}</span>
      </button>
    </nav>
  );
}

function crumbFor(pathname: string): { title: string; inWorkspace: boolean } | null {
  if (/\/seite\/|\/(projekte|kontakte|aufgaben)$/.test(pathname)) return null;
  if (pathname === '/eingang') return { title: t.nav.inbox, inWorkspace: false };
  if (pathname.endsWith('/zeiten')) return { title: t.nav.times, inWorkspace: true };
  if (pathname.endsWith('/kalender')) return { title: t.nav.calendar, inWorkspace: true };
  if (pathname.endsWith('/raeume')) return { title: t.nav.rooms, inWorkspace: true };
  if (pathname.endsWith('/kosten')) return { title: t.nav.costs, inWorkspace: true };
  if (pathname.endsWith('/canvas')) return { title: t.nav.canvas, inWorkspace: true };
  if (pathname.endsWith('/snippets')) return { title: t.nav.snippets, inWorkspace: true };
  if (pathname.endsWith('/papierkorb')) return { title: t.nav.trash, inWorkspace: true };
  if (pathname.endsWith('/mitglieder')) return { title: t.nav.members, inWorkspace: true };
  if (pathname.endsWith('/einstellungen')) return { title: t.nav.settings, inWorkspace: true };
  if (pathname.startsWith('/verwaltung')) return { title: t.nav.admin, inWorkspace: false };
  if (pathname.startsWith('/konto')) return { title: t.nav.account, inWorkspace: false };
  return { title: t.nav.start, inWorkspace: true };
}

function WorkspaceMenu(props: {
  list: MembershipDto[];
  currentId?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) props.onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [props]);
  return (
    <div className="popover" ref={ref} style={{ top: 36, left: 0 }} role="menu">
      {props.list.map((w) => (
        <button
          key={w.id}
          className="item"
          role="menuitem"
          onClick={() => props.onSelect(w.id)}
          style={w.id === props.currentId ? { fontWeight: 600 } : undefined}
        >
          <span className="logo">{initials(w.name).slice(0, 1)}</span>
          {w.name}
          <small>{t.kinds[w.kind]}</small>
        </button>
      ))}
    </div>
  );
}
