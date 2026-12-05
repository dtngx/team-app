import { atLeast, type ModuleKey } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { Lock, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatabaseView } from '../components/database/DatabaseView';
import { ShareDialog } from '../components/ShareDialog';
import { useTopBar } from '../components/Shell';
import { t } from '../i18n';
import { api, errorText } from '../lib/api';
import { usePage } from '../lib/pages';

const TEXT: Record<ModuleKey, { title: string; sub: (ws: string) => string }> = {
  projekte: { title: t.nav.projects, sub: t.modules.projectsSub },
  kontakte: { title: t.nav.contacts, sub: t.modules.contactsSub },
};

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
        <DatabaseView id={id} wsId={wsId} editable={atLeast(page.level, 'edit')} />
      </article>
      {share && <ShareDialog page={page} onClose={() => setShare(false)} />}
    </>
  );
}
