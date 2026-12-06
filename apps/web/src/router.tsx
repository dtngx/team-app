import { QueryClient } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { Shell } from './components/Shell';
import { ApiError } from './lib/api';
import { configQuery, meQuery } from './lib/queries';
import { SETUP_STEPS, SetupPage, type SetupSearch, type SetupStep } from './pages/Setup';
import { AccountPage } from './pages/Account';
import { AdminPage } from './pages/Admin';
import { InboxPage } from './pages/Inbox';
import { InvitationPage } from './pages/Invitation';
import { MembersPage } from './pages/Members';
import { ModulePage } from './pages/Module';
import { SignInPage } from './pages/SignIn';
import { StartPage } from './pages/Start';
import { TwoFactorSetupPage } from './pages/TwoFactorSetup';
import { TimesPage } from './pages/Times';
import { CalendarPage } from './pages/Calendar';
import { RoomsPage } from './pages/Rooms';
import { CostsPage } from './pages/Costs';
import { TrashPage } from './pages/Trash';
import { TwoFactorVerifyPage } from './pages/TwoFactorVerify';
import { WorkspaceSettingsPage } from './pages/WorkspaceSettings';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
});

/** Angemeldete Person laden; ohne Sitzung zur Anmeldung. */
async function loadMe() {
  try {
    return await queryClient.ensureQueryData(meQuery);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      // Noch kein Konto: zur Ersteinrichtung.
      const config = await queryClient.ensureQueryData(configQuery).catch(() => null);
      if (config?.setupNeeded) throw redirect({ to: '/einrichtung' });
      throw redirect({ to: '/anmelden' });
    }
    throw e;
  }
}

const rootRoute = createRootRoute({ component: Outlet });

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/anmelden',
  validateSearch: (s: Record<string, unknown>): { error?: string } =>
    typeof s.error === 'string' ? { error: s.error } : {},
  component: SignInPage,
});
const verifyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/anmelden/code',
  component: TwoFactorVerifyPage,
});
const invitationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/einladung/$token',
  component: InvitationPage,
});
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/einrichtung',
  validateSearch: (s: Record<string, unknown>): SetupSearch => ({
    code: typeof s.code === 'string' ? s.code : undefined,
    schritt: SETUP_STEPS.includes(s.schritt as SetupStep) ? (s.schritt as SetupStep) : undefined,
    outlook: typeof s.outlook === 'string' ? s.outlook : undefined,
  }),
  component: SetupPage,
});
const twoFactorSetupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/konto/2fa',
  beforeLoad: loadMe,
  component: TwoFactorSetupPage,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async () => {
    const me = await loadMe();
    if (me.setupPending) throw redirect({ to: '/einrichtung' });
    if (me.needsTwoFactorSetup) throw redirect({ to: '/konto/2fa' });
    return { me };
  },
  component: Shell,
});

const timesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/zeiten',
  component: TimesPage,
});
const calendarRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/kalender',
  component: CalendarPage,
});
const roomsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/raeume',
  component: RoomsPage,
});
const costsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/kosten',
  component: CostsPage,
});
const canvasListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/canvas',
  component: lazyRouteComponent(() => import('./pages/CanvasList'), 'CanvasListPage'),
});
const snippetsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/snippets',
  component: lazyRouteComponent(() => import('./pages/Snippets'), 'SnippetsPage'),
});
const inboxRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/eingang',
  component: InboxPage,
});
const startRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: StartPage });
const membersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/mitglieder',
  component: MembersPage,
});
const wsSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/einstellungen',
  component: WorkspaceSettingsPage,
});
const pageRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/seite/$pageId',
  // Editor erst laden, wenn eine Seite geöffnet wird.
  component: lazyRouteComponent(() => import('./pages/PageView'), 'PageViewPage'),
});
const projectsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/projekte',
  component: () => <ModulePage module="projekte" />,
});
const contactsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/kontakte',
  component: () => <ModulePage module="kontakte" />,
});
const tasksRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/aufgaben',
  component: () => <ModulePage module="aufgaben" />,
});
const trashRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/w/$id/papierkorb',
  component: TrashPage,
});
const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/verwaltung',
  beforeLoad: ({ context }) => {
    if ((context as { me?: { instanceRole: string } }).me?.instanceRole !== 'admin') {
      throw redirect({ to: '/' });
    }
  },
  component: AdminPage,
});
const accountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/konto',
  component: AccountPage,
});

const routeTree = rootRoute.addChildren([
  signInRoute,
  verifyRoute,
  invitationRoute,
  setupRoute,
  twoFactorSetupRoute,
  appRoute.addChildren([
    startRoute,
    pageRoute,
    projectsRoute,
    contactsRoute,
    tasksRoute,
    inboxRoute,
    timesRoute,
    calendarRoute,
    roomsRoute,
    costsRoute,
    canvasListRoute,
    snippetsRoute,
    trashRoute,
    membersRoute,
    wsSettingsRoute,
    adminRoute,
    accountRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
