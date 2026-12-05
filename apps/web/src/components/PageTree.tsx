import { atLeast, type PageNodeDto } from '@team-app/shared';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  PenTool,
  ChevronRight,
  FileText,
  Lock,
  MoreHorizontal,
  Plus,
  Table2,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { childrenOf, usePageActions, usePageTree } from '../lib/pages';
import { toast } from '../lib/toast';

const OPEN_KEY = 'tree-open';

function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

type Drop = { id: string; zone: 'before' | 'inside' | 'after' };

/** Seitenbaum in der Leiste: Workspace-Seiten, „Meine Seiten“ und geteilte Seiten. */
export function PageTree({ workspaceId }: { workspaceId: string }) {
  const { data } = usePageTree(workspaceId);
  const actions = usePageActions(workspaceId);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeId = pathname.match(/\/seite\/([^/]+)/)?.[1];
  const [open, setOpen] = useState(loadOpen);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  const pages = useMemo(() => data?.pages ?? [], [data]);
  const byId = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  const setOpenPersist = (fn: (s: Set<string>) => Set<string>) =>
    setOpen((prev) => {
      const next = fn(new Set(prev));
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify([...next].slice(-500)));
      } catch {
        /* ignorieren */
      }
      return next;
    });

  // Vorfahren der geöffneten Seite aufklappen.
  useEffect(() => {
    if (!activeId) return;
    const chain: string[] = [];
    let p = byId.get(activeId);
    while (p?.parentId && byId.has(p.parentId)) {
      chain.push(p.parentId);
      p = byId.get(p.parentId);
    }
    if (chain.some((id) => !open.has(id)))
      setOpenPersist((s) => (chain.forEach((id) => s.add(id)), s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, byId]);

  const add = async (
    parentId: string | null,
    priv = false,
    kind: 'page' | 'database' | 'canvas' = 'page',
  ) => {
    const node = await actions.create.mutateAsync({ parentId, private: priv, kind });
    if (parentId) setOpenPersist((s) => s.add(parentId));
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: workspaceId, pageId: node.id } });
  };

  const trash = async (page: PageNodeDto) => {
    await actions.remove.mutateAsync(page.id);
    toast(t.wiki.trashed, { label: t.wiki.undo, run: () => actions.restore.mutateAsync(page.id) });
    if (activeId === page.id || isAncestor(byId, page.id, activeId)) {
      await navigate({ to: '/' });
    }
  };

  const onDrop = (target: Drop) => {
    const source = drag ? byId.get(drag) : undefined;
    const dest = byId.get(target.id);
    setDrag(null);
    setDrop(null);
    if (!source || !dest || source.id === dest.id || isAncestor(byId, source.id, dest.id)) return;
    // In Datenbanken liegen nur Einträge.
    if (target.zone === 'inside' && dest.kind === 'database') target = { ...target, zone: 'after' };
    if (target.zone === 'inside') {
      const kids = childrenOf(pages, dest.id);
      setOpenPersist((s) => s.add(dest.id));
      actions.move.mutate({
        id: source.id,
        parentId: dest.id,
        private: dest.private,
        position: (kids.at(-1)?.position ?? 0) + 1,
      });
      return;
    }
    const parentId = dest.parentId && byId.has(dest.parentId) ? dest.parentId : null;
    const siblings = childrenOf(pages, parentId, parentId ? undefined : dest.private).filter(
      (p) => p.id !== source.id,
    );
    const i = siblings.findIndex((p) => p.id === dest.id);
    const before = target.zone === 'before' ? siblings[i - 1] : dest;
    const after = target.zone === 'before' ? dest : siblings[i + 1];
    const position =
      before && after
        ? (before.position + after.position) / 2
        : before
          ? before.position + 1
          : (after?.position ?? 1) - 1;
    actions.move.mutate({ id: source.id, parentId, private: dest.private, position });
  };

  const renderItems = (list: PageNodeDto[], depth: number, draggable: boolean): React.ReactNode =>
    list.map((p) => (
      <TreeItem
        key={p.id}
        page={p}
        depth={depth}
        active={p.id === activeId}
        open={open.has(p.id)}
        kids={childrenOf(pages, p.id)}
        workspaceId={p.workspaceId}
        draggable={draggable && atLeast(p.level, 'edit')}
        drop={drop?.id === p.id ? drop.zone : null}
        onToggle={() => setOpenPersist((s) => (s.has(p.id) ? s.delete(p.id) : s.add(p.id), s))}
        onAdd={() => void add(p.id)}
        onAddDatabase={() => void add(p.id, false, 'database')}
        onAddCanvas={() => void add(p.id, false, 'canvas')}
        onTrash={() => void trash(p)}
        onDragStart={() => setDrag(p.id)}
        onDragEnd={() => (setDrag(null), setDrop(null))}
        onDragOver={(zone) => drag && drag !== p.id && setDrop({ id: p.id, zone })}
        onDrop={(zone) => onDrop({ id: p.id, zone })}
        renderKids={(kids) => renderItems(kids, depth + 1, draggable)}
      />
    ));

  const shared = data?.shared ?? [];
  const sharedRoots = childrenOf(shared, null) as typeof shared;

  return (
    <>
      <div className="grp grp-row">
        {t.wiki.pages}
        <span className="grp-actions">
          <button
            className="icon-btn sm"
            title={t.canvas.new}
            onClick={() => void add(null, false, 'canvas')}
          >
            <PenTool />
          </button>
          <button
            className="icon-btn sm"
            title={t.db.newDatabase}
            onClick={() => void add(null, false, 'database')}
          >
            <Table2 />
          </button>
          <button className="icon-btn sm" title={t.wiki.newPage} onClick={() => void add(null)}>
            <Plus />
          </button>
        </span>
      </div>
      {data && childrenOf(pages, null, false).length === 0 && (
        <button className="nav muted-nav" onClick={() => void add(null)}>
          <Plus />
          {t.wiki.newPage}
        </button>
      )}
      {renderItems(childrenOf(pages, null, false), 0, true)}

      <div className="grp grp-row">
        {t.wiki.myPages}
        <button
          className="icon-btn sm"
          title={t.wiki.newPrivate}
          onClick={() => void add(null, true)}
        >
          <Plus />
        </button>
      </div>
      {renderItems(childrenOf(pages, null, true), 0, true)}

      {sharedRoots.length > 0 && (
        <>
          <div className="grp">{t.wiki.shared}</div>
          {sharedRoots.map((p) => (
            <SharedItem key={p.id} page={p} all={shared} activeId={activeId} depth={0} />
          ))}
        </>
      )}

      <Link to="/w/$id/papierkorb" params={{ id: workspaceId }} className="nav muted-nav">
        <Trash2 />
        {t.nav.trash}
      </Link>
    </>
  );
}

function isAncestor(byId: Map<string, PageNodeDto>, ancestor: string, id?: string) {
  let p = id ? byId.get(id) : undefined;
  for (let i = 0; p?.parentId && i < 200; i++) {
    if (p.parentId === ancestor) return true;
    p = byId.get(p.parentId);
  }
  return false;
}

export { PageIcon } from '../lib/icons';

function TreeItem(props: {
  page: PageNodeDto;
  depth: number;
  active: boolean;
  open: boolean;
  kids: PageNodeDto[];
  workspaceId: string;
  draggable: boolean;
  drop: Drop['zone'] | null;
  onToggle: () => void;
  onAdd: () => void;
  onAddDatabase: () => void;
  onAddCanvas: () => void;
  onTrash: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (zone: Drop['zone']) => void;
  onDrop: (zone: Drop['zone']) => void;
  renderKids: (kids: PageNodeDto[]) => React.ReactNode;
}) {
  const { page, kids } = props;
  const [menu, setMenu] = useState(false);
  const zoneOf = (e: DragEvent<HTMLElement>): Drop['zone'] => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
  };
  const canEdit = atLeast(page.level, 'edit') && page.kind !== 'database' && page.kind !== 'canvas';

  return (
    <>
      <div
        className={`tree-row${props.active ? ' on' : ''}${props.drop ? ` drop-${props.drop}` : ''}`}
        style={{ paddingLeft: 4 + props.depth * 14 }}
        draggable={props.draggable}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', page.id);
          props.onDragStart();
        }}
        onDragEnd={props.onDragEnd}
        onDragOver={(e) => {
          e.preventDefault();
          props.onDragOver(zoneOf(e));
        }}
        onDrop={(e) => {
          e.preventDefault();
          props.onDrop(zoneOf(e));
        }}
      >
        <button
          className="twisty"
          onClick={props.onToggle}
          aria-label={t.wiki.subpages}
          aria-expanded={props.open}
          style={{ visibility: kids.length ? 'visible' : 'hidden' }}
        >
          <ChevronRight size={14} style={{ transform: props.open ? 'rotate(90deg)' : undefined }} />
        </button>
        <Link
          to="/w/$id/seite/$pageId"
          params={{ id: props.workspaceId, pageId: page.id }}
          className="tree-link"
          draggable={false}
        >
          <PageIcon icon={page.icon} kind={page.kind} />
          <span className="tree-title">{page.title || t.wiki.untitled}</span>
          {page.restricted && (
            <Lock size={12} className="tree-flag" aria-label={t.wiki.restrictedHint} />
          )}
          {page.shared && <Users size={12} className="tree-flag" aria-label={t.wiki.sharedHint} />}
        </Link>
        <span className="tree-actions">
          {atLeast(page.level, 'full') && (
            <button className="icon-btn sm" title={t.wiki.more} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal />
            </button>
          )}
          {canEdit && (
            <button className="icon-btn sm" title={t.wiki.addSub} onClick={props.onAdd}>
              <Plus />
            </button>
          )}
        </span>
        {menu && (
          <Menu onClose={() => setMenu(false)}>
            {page.kind !== 'database' && page.kind !== 'canvas' && (
              <>
                <button className="item" onClick={() => (setMenu(false), props.onAdd())}>
                  <Plus size={14} />
                  {t.wiki.addSub}
                </button>
                <button className="item" onClick={() => (setMenu(false), props.onAddDatabase())}>
                  <Table2 size={14} />
                  {t.db.addDatabase}
                </button>
                <button className="item" onClick={() => (setMenu(false), props.onAddCanvas())}>
                  <PenTool size={14} />
                  {t.canvas.add}
                </button>
              </>
            )}
            <button className="item danger" onClick={() => (setMenu(false), props.onTrash())}>
              <Trash2 size={14} />
              {t.wiki.toTrash}
            </button>
          </Menu>
        )}
      </div>
      {props.open && props.renderKids(kids)}
    </>
  );
}

function SharedItem(props: {
  page: PageNodeDto & { workspaceName: string };
  all: (PageNodeDto & { workspaceName: string })[];
  activeId?: string;
  depth: number;
}) {
  const [open, setOpen] = useState(false);
  const kids = childrenOf(props.all, props.page.id) as typeof props.all;
  return (
    <>
      <div
        className={`tree-row${props.activeId === props.page.id ? ' on' : ''}`}
        style={{ paddingLeft: 4 + props.depth * 14 }}
      >
        <button
          className="twisty"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={t.wiki.subpages}
          style={{ visibility: kids.length ? 'visible' : 'hidden' }}
        >
          <ChevronRight size={14} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        </button>
        <Link
          to="/w/$id/seite/$pageId"
          params={{ id: props.page.workspaceId, pageId: props.page.id }}
          className="tree-link"
          title={props.page.workspaceName}
        >
          <PageIcon icon={props.page.icon} kind={props.page.kind} />
          <span className="tree-title">{props.page.title || t.wiki.untitled}</span>
          {props.depth === 0 && <small className="tree-ws">{props.page.workspaceName}</small>}
        </Link>
      </div>
      {open &&
        kids.map((k) => <SharedItem key={k.id} {...props} page={k} depth={props.depth + 1} />)}
    </>
  );
}

/** Kleines Menü, schließt bei Klick daneben oder Escape. */
export function Menu({
  children,
  onClose,
  style,
}: {
  children: React.ReactNode;
  onClose: () => void;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div className="popover" ref={ref} role="menu" style={{ right: 4, top: 28, ...style }}>
      {children}
    </div>
  );
}
