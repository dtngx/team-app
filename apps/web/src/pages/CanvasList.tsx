import { atLeast } from '@team-app/shared';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { PenTool, Plus } from 'lucide-react';
import '../canvas/canvas.css';
import { t } from '../i18n';
import { usePageActions, usePageTree } from '../lib/pages';
import { useMe } from '../lib/queries';
import { ago } from '../lib/time';

/** Übersicht der Canvas-Flächen eines Workspaces (auch geteilte). */
export function CanvasListPage() {
  const { id } = useParams({ from: '/app/w/$id/canvas' });
  const { data: me } = useMe();
  const { data } = usePageTree(id);
  const { create } = usePageActions(id);
  const navigate = useNavigate();
  const ws = me?.workspaces.find((w) => w.id === id);
  const all = [...(data?.pages ?? []), ...(data?.shared ?? [])]
    .filter((p) => p.kind === 'canvas')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const add = async () => {
    const node = await create.mutateAsync({ parentId: null, kind: 'canvas', draft: true });
    await navigate({ to: '/w/$id/seite/$pageId', params: { id, pageId: node.id } });
  };

  return (
    <div className="wrap">
      <div className="h2-row" style={{ alignItems: 'flex-start' }}>
        <div>
          <h1 className="h1">{t.canvas.title}</h1>
          <p className="sub">{t.canvas.sub}</p>
        </div>
        {ws && (
          <button className="btn primary sm" onClick={() => void add()} disabled={create.isPending}>
            <Plus size={14} />
            {t.canvas.new}
          </button>
        )}
      </div>
      {data && all.length === 0 && <div className="canvas-empty">{t.canvas.empty}</div>}
      <div className="canvas-grid">
        {all.map((p) => (
          <Link
            key={p.id}
            to="/w/$id/seite/$pageId"
            params={{ id: p.workspaceId, pageId: p.id }}
            className="canvas-card"
          >
            <span className="canvas-thumb">
              <PenTool size={22} aria-hidden />
              <img
                src={`/api/pages/${p.id}/preview`}
                alt=""
                loading="lazy"
                onError={(e) => e.currentTarget.remove()}
              />
            </span>
            <span className="canvas-meta">
              <b>{p.title || t.canvas.untitled}</b>
              <small>
                {ago(p.updatedAt)}
                {!atLeast(p.level, 'edit') && ` · ${t.canvas.readOnly}`}
                {'workspaceName' in p && ` · ${p.workspaceName as string}`}
              </small>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
