import { atLeast, type ModuleKey, type SharedModuleDto } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { Lock, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatabaseView } from '../components/database/DatabaseView';
import { TaskTabs } from '../components/tasks/TaskTabs';
import { ShareDialog } from '../components/ShareDialog';
import { useTopBar } from '../components/Shell';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { usePage } from '../lib/pages';
import { initials } from '../lib/workspace';

const TEXT: Record<ModuleKey, { title: string; sub: (ws: string) => string }> = {
  projekte: { title: t.nav.projects, sub: t.modules.projectsSub },
  kontakte: { title: t.nav.contacts, sub: t.modules.contactsSub },
  aufgaben: { title: t.nav.tasks, sub: t.modules.tasksSub },
};

const sharedQuery = (ws: string, module: ModuleKey) => ({
  queryKey: ['module', ws, module, 'shared'],
  queryFn: () => api<SharedModuleDto[]>(`/api/workspaces/${ws}/modules/${module}/shared`),
});

export const moduleQuery = (ws: string, module: ModuleKey) => ({
  queryKey: ['module', ws, module],
  queryFn: () => api<{ id: string }>(`/api/workspaces/${ws}/modules/${module}`),
  staleTime: Infinity,
});

/** Festes Modul (Projekte, Kontakte): Datenbank des Workspaces mit festen Feldern. */
export function ModulePage({ module }: { module: ModuleKey }) {
  const { id: wsId } = useParams({ strict: false }) as { id: string };
  const { data: mod, error } = useQuery(moduleQuery(wsId, module));
  if (error) return <p className="wrap muted">{errorText(error)}</p>;
  if (!mod) return null;
  return <ModuleBody key={mod.id} id={mod.id} wsId={wsId} module={module} />;
}

function ModuleBody({ id, wsId, module }: { id: string; wsId: string; module: ModuleKey }) {
  const { data: page } = usePage(id);
  const top = useTopBar();
  const [share, setShare] = useState(false);
  const text = TEXT[module];
  useEffect(() => {
    document.title = `${text.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, [text.title]);
  if (!page) return null;
  return (
    <>
      {top.crumb &&
        createPortal(
          <>
            <span className="crumb-ws">{page.workspaceName}</span>
            {' / '}
            <b>{text.title}</b>
          </>,
          top.crumb,
        )}
      {top.tools &&
        createPortal(
          <button className="btn ghost sm" onClick={() => setShare(true)}>
            {page.restricted ? <Lock size={14} /> : page.shared ? <Users size={14} /> : null}
            {t.wiki.share}
          </button>,
          top.tools,
        )}
      <article className="page page-db">
        <div className="page-head module-head">
          <h1 className="page-title module-title">{text.title}</h1>
          <p className="module-sub">{text.sub(page.workspaceName)}</p>
        </div>
        {module === 'aufgaben' ? (
          <TaskTabs id={id} wsId={wsId} editable={atLeast(page.level, 'edit')}>
            <DatabaseView id={id} wsId={wsId} editable={atLeast(page.level, 'edit')} />
            <SharedModules wsId={wsId} module={module} />
          </TaskTabs>
        ) : (
          <>
            <DatabaseView id={id} wsId={wsId} editable={atLeast(page.level, 'edit')} />
            <SharedModules wsId={wsId} module={module} />
          </>
        )}
      </article>
      {share && <ShareDialog page={page} onClose={() => setShare(false)} />}
    </>
  );
}

/** Module anderer Büros, die hierher geteilt sind: je Büro ein eigener, gekennzeichneter Block. */
function SharedModules({ wsId, module }: { wsId: string; module: ModuleKey }) {
  const { data } = useQuery(sharedQuery(wsId, module));
  if (!data?.length) return null;
  const count = {
    projekte: t.modules.sharedProjects,
    kontakte: t.modules.sharedContacts,
    aufgaben: t.modules.sharedTasks,
  }[module];
  return (
    <section className="shared-mods" aria-label={t.modules.sharedTitle}>
      <h2 className="shared-mods-title">{t.modules.sharedTitle}</h2>
      {data.map((s) => (
        <div className="shared-mod" key={s.databaseId}>
          <div className="shared-mod-head">
            <span className="logo shared-logo">{initials(s.workspaceName).slice(0, 1)}</span>
            <span className="shared-mod-name">{s.workspaceName}</span>
            <span className="shared-mod-meta">
              {count(s.count)}
              {' · '}
              {atLeast(s.level, 'edit')
                ? t.modules.sharedEdit
                : atLeast(s.level, 'read')
                  ? t.modules.sharedRead
                  : t.modules.sharedSingle}
            </span>
          </div>
          <DatabaseView id={s.databaseId} wsId={wsId} editable={atLeast(s.level, 'edit')} />
        </div>
      ))}
    </section>
  );
}
