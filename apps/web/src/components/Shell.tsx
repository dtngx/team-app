import type { MembershipDto } from '@team-app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronsUpDown,
  Clock,
  DoorOpen,
  Briefcase,
  Home,
  Inbox,
  CircleHelp,
  ListPlus,
  LogOut,
  PenTool,
  TextQuote,
  Receipt,
  Search,
  Settings,
  Shield,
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
import { accentCss, usePersonColors, useWorkspaceAccent } from '../lib/colors';
import { applyTheme, isDark } from '../lib/theme';
import { typing } from '../lib/keys';
import { avatarColor, initials, pickWorkspace, rememberWorkspace } from '../lib/workspace';
import { useNotifications } from '../lib/comments';
import { searchPages, usePageActions } from '../lib/pages';
import { setSearchHit } from '../lib/searchHit';
import { openSnippetDialog } from '../lib/snippets';
import { AccountMenu } from './AccountMenu';
import { ConfirmHost } from './ConfirmHost';
import { KeysDialog } from './KeysDialog';
import { TaskComposerHost } from './tasks/TaskComposer';
import { openTaskComposer, type TaskSource } from '../lib/taskComposer';
import type { PageDto } from '@team-app/shared';
import { keys as pageKeys } from '../lib/pages';
import { PageTree } from './PageTree';
import { SideClock } from './SideClock';
import { ThemeSwitch } from './ThemeSwitch';
import { Palette, type PaletteItem } from './Palette';
import { SnippetAssist, SnippetDialogHost } from './Snippets';
import { LightboxHost } from './Lightbox';
import { TabBar } from './TabBar';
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
  const [keysOpen, setKeysOpen] = useState(false);
  const [meOpen, setMeOpen] = useState(false);
  const [meBtn, setMeBtn] = useState<HTMLButtonElement | null>(null);
  const [crumbEl, setCrumbEl] = useState<HTMLElement | null>(null);
  const [toolsEl, setToolsEl] = useState<HTMLElement | null>(null);

  const workspaces = me?.workspaces ?? [];
  const routeWs = pathname.match(/^\/w\/([^/]+)/)?.[1];
  const current =
    workspaces.find((w) => w.id === (routeWs ?? selected)) ?? pickWorkspace(workspaces);

  usePersonColors();
  useWorkspaceAccent(current?.accent);

  const select = (id: string) => {
    setSelected(id);
    rememberWorkspace(id);
    setWsMenu(false);
    if (pathname.includes('/seite/')) void navigate({ to: '/' });
    else if (routeWs) void navigate({ to: pathname.replace(routeWs, id) as '/' });
  };

  useEffect(() => (setSideOpen(false), setMeOpen(false)), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e)) {
        e.preventDefault();
        setKeysOpen((o) => !o);
      } else if (
        e.key.toLowerCase() === 'a' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        !typing(e) &&
        !document.querySelector('.floating, .scrim')
      ) {
        e.preventDefault();
        newTaskRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /** Neue Aufgabe; auf einer Seite mit ihr als Quelle (wie der Aufgaben-Knopf in Macro). */
  const newTask = () => {
    if (!current) return;
    const pageId = pathname.match(/\/seite\/([^/]+)/)?.[1];
    const page = pageId ? queryClient.getQueryData<PageDto>(pageKeys.page(pageId)) : undefined;
    const source: TaskSource | null =
      page && page.kind !== 'database' && page.kind !== 'folder'
        ? { id: page.id, title: page.title, icon: page.icon, kind: page.kind }
        : null;
    openTaskComposer(
      source
        ? {
            workspaceId: me?.workspaces.some((w) => w.id === page!.workspaceId)
              ? page!.workspaceId
              : current.id,
            source,
          }
        : { workspaceId: current.id },
    );
  };
  const newTaskRef = useRef(newTask);
  newTaskRef.current = newTask;

  const pageActions = usePageActions(current?.id);
  const newPage = async () => {
    if (!current) return;
    const node = await pageActions.create.mutateAsync({ draft: true });
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: current.id, pageId: node.id } });
  };

  const searchPalette = useCallback(
    async (q: string): Promise<PaletteItem[]> =>
      (await searchPages(q)).map((h) => ({
        kind: t.palette.kindPage,
        label: h.title || t.wiki.untitled,
        detail: h.workspaceName,
        snippet: h.snippet,
        run: () => {
          // Geöffnete Seite springt zur Fundstelle und hebt sie hervor.
          setSearchHit(h.id, q);
          return navigate({
            to: '/w/$id/seite/$pageId',
            params: { id: h.workspaceId, pageId: h.id },
          });
        },
      })),
    [navigate],
  );

  const signOut = async () => {
    setMeOpen(false);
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
        label: t.taskComposer.newTask,
        run: () => newTaskRef.current(),
      });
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
      { kind: t.palette.kindCommand, label: t.me.shortcuts, run: () => setKeysOpen(true) },
      { kind: t.palette.kindCommand, label: t.nav.signOut, run: signOut },
    );
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaces, current, me, dark]);

  const crumb = crumbFor(pathname);
  // Einzelne Seite oder Eintrag: auf dem Telefon mit Zurück-Pfeil statt Reiter.
  const detail = pathname.includes('/seite/');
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
              <WorkspaceLogo ws={current} />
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

          <Link to="/" className="nav tab-dup" activeOptions={{ exact: true }}>
            <Home />
            {t.nav.start}
          </Link>
          <Link to="/eingang" className="nav tab-dup" data-mod="eingang">
            <Inbox />
            {t.nav.inbox}
            {unread > 0 && <span className="nav-badge">{unread}</span>}
          </Link>

          {current && <PageTree workspaceId={current.id} />}

          <div className="grp">{t.nav.modules}</div>
          {current && (
            <>
              <Link
                to="/w/$id/projekte"
                params={{ id: current.id }}
                className="nav"
                data-mod="projekte"
              >
                <Briefcase />
                {t.nav.projects}
              </Link>
              <Link
                to="/w/$id/kontakte"
                params={{ id: current.id }}
                className="nav"
                data-mod="kontakte"
              >
                <User />
                {t.nav.contacts}
              </Link>
              <Link
                to="/w/$id/aufgaben"
                params={{ id: current.id }}
                className="nav"
                data-mod="aufgaben"
              >
                <CheckSquare />
                {t.nav.tasks}
              </Link>
              <Link
                to="/w/$id/kalender"
                params={{ id: current.id }}
                className="nav"
                data-mod="kalender"
              >
                <Calendar />
                {t.nav.calendar}
              </Link>
              <Link
                to="/w/$id/zeiten"
                params={{ id: current.id }}
                className="nav"
                data-mod="zeiten"
              >
                <Clock />
                {t.nav.times}
              </Link>
              <Link
                to="/w/$id/raeume"
                params={{ id: current.id }}
                className="nav"
                data-mod="raeume"
              >
                <DoorOpen />
                {t.nav.rooms}
              </Link>
              <Link
                to="/w/$id/kosten"
                params={{ id: current.id }}
                className="nav"
                data-mod="kosten"
              >
                <Receipt />
                {t.nav.costs}
              </Link>
            </>
          )}
          {current && (
            <Link to="/w/$id/canvas" params={{ id: current.id }} className="nav" data-mod="canvas">
              <PenTool />
              {t.nav.canvas}
            </Link>
          )}
          {current && (
            <Link
              to="/w/$id/snippets"
              params={{ id: current.id }}
              className="nav"
              data-mod="snippets"
            >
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
            {/* Telefon: Konto hier, am Rechner über das Profilbild oben rechts */}
            <div className="account-row">
              <Link to="/konto" className="nav" style={{ flex: 1 }} title={t.nav.account}>
                <span className="av" style={{ background: avatarColor(me.user.id) }}>
                  {initials(me.user.name)}
                </span>
                <span className="name">{me.user.name}</span>
              </Link>
              <button className="icon-btn" onClick={signOut} title={t.nav.signOut}>
                <LogOut />
              </button>
            </div>
            {/* Darstellung am Rechner im Kontomenü; am Telefon fehlt das Menü, daher hier */}
            <div className="side-theme">
              <ThemeSwitch />
            </div>
            <SideClock />
          </div>
        </aside>

        <main className="main" data-mod={moduleOf(pathname)}>
          <header className="top">
            {detail && (
              <button
                className="icon-btn back-btn"
                onClick={() =>
                  window.history.length > 1 ? window.history.back() : void navigate({ to: '/' })
                }
                aria-label={t.nav.back}
              >
                <ChevronLeft />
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
            <div className="global">
              <button
                className="icon-btn round"
                onClick={newTask}
                title={`${t.taskComposer.newTask} (A)`}
                aria-label={t.taskComposer.newTask}
              >
                <ListPlus />
              </button>
              <Link
                to="/eingang"
                className="icon-btn round"
                title={unread ? `${t.nav.inbox} · ${unread} ${t.start.kpiInboxUnit}` : t.nav.inbox}
                aria-label={t.nav.inbox}
              >
                <Inbox />
                {unread > 0 && <span className="ping" aria-hidden />}
              </Link>
              <button
                className="icon-btn round"
                onClick={() => setKeysOpen(true)}
                title={`${t.me.help} (?)`}
                aria-label={t.me.help}
              >
                <CircleHelp />
              </button>
              <button
                ref={setMeBtn}
                className="me-btn"
                onClick={() => setMeOpen((o) => !o)}
                aria-expanded={meOpen}
                aria-haspopup="menu"
                title={t.me.menu}
              >
                <span className="av" style={{ background: avatarColor(me.user.id) }}>
                  {initials(me.user.name)}
                </span>
              </button>
            </div>
          </header>
          <div className="content">
            <TopBarContext.Provider value={{ crumb: crumbEl, tools: toolsEl }}>
              <Outlet />
            </TopBarContext.Provider>
          </div>
        </main>
        <TabBar
          workspaceId={current?.id}
          pathname={pathname}
          unread={unread}
          moreOpen={sideOpen}
          onMore={() => setSideOpen((o) => !o)}
          onTab={() => setSideOpen(false)}
          onSearch={() => setPaletteOpen(true)}
        />
      </div>
      {paletteOpen && (
        <Palette
          items={paletteItems}
          search={searchPalette}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {meOpen && (
        <AccountMenu
          me={me}
          current={current}
          anchor={meBtn}
          onKeys={() => setKeysOpen(true)}
          onSignOut={() => void signOut()}
          onClose={() => setMeOpen(false)}
        />
      )}
      {keysOpen && <KeysDialog onClose={() => setKeysOpen(false)} />}
      <TaskComposerHost />
      <ConfirmHost />
      <SnippetAssist />
      <SnippetDialogHost />
      <LightboxHost />
      <Toasts />
    </WorkspaceContext.Provider>
  );
}

/** Modul der aktuellen Ansicht, für die Modulfarbe (Titel, Reiter). */
function moduleOf(pathname: string): string | undefined {
  if (pathname === '/eingang') return 'eingang';
  const m = pathname.match(
    /\/w\/[^/]+\/(projekte|kontakte|aufgaben|kalender|zeiten|raeume|kosten|canvas|snippets)$/,
  );
  return m?.[1];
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

/** Kürzel des Workspaces, in seiner Leitfarbe (sonst neutral). */
export function WorkspaceLogo({ ws }: { ws?: MembershipDto }) {
  const css = accentCss(ws?.accent);
  return (
    <span className="logo" style={css ? { background: css.solid, color: '#fff' } : undefined}>
      {ws ? initials(ws.name).slice(0, 1) : '–'}
    </span>
  );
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
          <WorkspaceLogo ws={w} />
          {w.name}
          <small>{t.kinds[w.kind]}</small>
        </button>
      ))}
    </div>
  );
}
