import { atLeast, type PageDto } from '@team-app/shared';
import { Link, useNavigate } from '@tanstack/react-router';
import { FileText, FolderPlus, Lock, PenTool, Table2, Users } from 'lucide-react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { childrenOf, usePageActions, usePageTree } from '../lib/pages';
import { ago } from '../lib/time';

/** Inhalt eines Ordners: Seiten, Datenbanken, Canvas und Unterordner. */
export function FolderContents({ page }: { page: PageDto }) {
  const { data } = usePageTree(page.workspaceId);
  const actions = usePageActions(page.workspaceId);
  const navigate = useNavigate();
  const all = [...(data?.pages ?? []), ...(data?.shared ?? [])];
  const kids = childrenOf(all, page.id);
  const canAdd = atLeast(page.level, 'edit');

  const add = async (kind: 'page' | 'database' | 'canvas' | 'folder') => {
    // Neuer Ordner öffnet sich mit leerem Titel zum Benennen.
    const node = await actions.create.mutateAsync({ parentId: page.id, kind, draft: true });
    await navigate({
      to: '/w/$id/seite/$pageId',
      params: { id: node.workspaceId, pageId: node.id },
    });
  };

  return (
    <div className="folder">
      {canAdd && (
        <div className="folder-add">
          <span className="muted">{t.folders.add}</span>
          <button className="btn ghost sm" onClick={() => void add('page')}>
            <FileText />
            {t.folders.addPage}
          </button>
          <button className="btn ghost sm" onClick={() => void add('database')}>
            <Table2 />
            {t.folders.addDatabase}
          </button>
          <button className="btn ghost sm" onClick={() => void add('canvas')}>
            <PenTool />
            {t.folders.addCanvas}
          </button>
          <button className="btn ghost sm" onClick={() => void add('folder')}>
            <FolderPlus />
            {t.folders.addFolder}
          </button>
        </div>
      )}
      {data && kids.length === 0 ? (
        <p className="folder-empty muted">{t.folders.empty}</p>
      ) : (
        <div className="folder-list">
          {kids.map((k) => {
            const n = childrenOf(all, k.id).length;
            return (
              <Link
                key={k.id}
                to="/w/$id/seite/$pageId"
                params={{ id: k.workspaceId, pageId: k.id }}
                className="folder-item"
              >
                <PageIcon icon={k.icon} kind={k.kind} />
                <span className="tree-title">{k.title || t.wiki.untitled}</span>
                {k.restricted && <Lock size={12} className="tree-flag" />}
                {k.shared && <Users size={12} className="tree-flag" />}
                <span className="folder-meta">
                  {k.kind === 'folder' ? t.folders.items(n) : ago(k.updatedAt)}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
