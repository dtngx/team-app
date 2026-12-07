import { atLeast, type FavoriteDto, type PageNodeDto } from '@team-app/shared';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  PenTool,
  ChevronRight,
  CornerDownRight,
  FileText,
  FolderOpen,
  FolderPlus,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  StarOff,
  Table2,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import {
  childrenOf,
  useFavoriteActions,
  useFavorites,
  usePageActions,
  usePageTree,
} from '../lib/pages';
import { toast } from '../lib/toast';
import { Dialog } from './Dialog';

const OPEN_KEY = 'tree-open';

function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

type Zone = 'before' | 'inside' | 'after';
type Drop = { id: string; zone: Zone };
type NewKind = 'page' | 'database' | 'canvas' | 'folder';
/** Was gerade gezogen wird: Eintrag im Baum oder Favorit (zum Umsortieren). */
type Drag = { from: 'tree' | 'fav'; id: string };

/** Unterseiten und Ordner sind nur in Seiten und Ordnern möglich. */
const isContainer = (p: { kind: string }) => p.kind === 'page' || p.kind === 'folder';

const between = (before?: { position: number }, after?: { position: number }) =>
  before && after
    ? (before.position + after.position) / 2
    : before
      ? before.position + 1
      : (after?.position ?? 1) - 1;

/** Seitenbaum in der Leiste: Favoriten, Workspace-Seiten, „Meine Seiten“ und geteilte Seiten. */
export function PageTree({ workspaceId }: { workspaceId: string }) {
  const { data } = usePageTree(workspaceId);
  const actions = usePageActions(workspaceId);
  const { data: favData } = useFavorites();
  const fav = useFavoriteActions();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeId = pathname.match(/\/seite\/([^/]+)/)?.[1];
  const [open, setOpen] = useState(loadOpen);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [groupDrop, setGroupDrop] = useState<'pages' | 'mine' | 'fav' | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<PageNodeDto | null>(null);

  const pages = useMemo(() => data?.pages ?? [], [data]);
  const byId = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const favorites = favData ?? [];
  const favIds = useMemo(() => new Set(favorites.map((f) => f.pageId)), [favorites]);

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

  const add = async (parentId: string | null, priv = false, kind: NewKind = 'page') => {
    const node = await actions.create.mutateAsync({
      parentId,
      private: priv,
      kind,
      title: kind === 'folder' ? t.folders.defaultName : undefined,
      draft: kind !== 'folder',
    });
    if (parentId) setOpenPersist((s) => s.add(parentId));
    // Ordner bleiben in der Leiste: gleich benennen statt öffnen.
    if (kind === 'folder') {
      setRenaming(node.id);
      return;
    }
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: workspaceId, pageId: node.id } });
  };

  const trash = async (page: PageNodeDto) => {
    await actions.remove.mutateAsync(page.id);
    toast(t.wiki.trashed, { label: t.wiki.undo, run: () => actions.restore.mutateAsync(page.id) });
    if (activeId === page.id || isAncestor(byId, page.id, activeId)) {
      await navigate({ to: '/' });
    }
  };

  const moveTo = (
    source: PageNodeDto,
    parentId: string | null,
    priv: boolean,
    position: number,
    done?: string,
  ) => {
    if (parentId) setOpenPersist((s) => s.add(parentId));
    actions.move.mutate(
      { id: source.id, parentId, private: priv, position },
      {
        onSuccess: () => done && toast(t.folders.moved(done), undefined, 2500),
        onError: (e) => toast(`${t.folders.moveFailed}: ${e.message}`),
      },
    );
  };

  const toggleFavorite = (p: PageNodeDto, position?: number) => {
    if (favIds.has(p.id)) fav.remove.mutate(p.id);
    else
      fav.add.mutate({
        fav: {
          pageId: p.id,
          kind: p.kind,
          module: null,
          workspaceId: p.workspaceId,
          workspaceName: '',
          title: p.title,
          icon: p.icon,
        },
        position,
      });
  };

  const endDrag = () => (setDrag(null), setDrop(null), setGroupDrop(null));

  const onDrop = (target: Drop) => {
    const source = drag?.from === 'tree' ? byId.get(drag.id) : undefined;
    const dest = byId.get(target.id);
    endDrag();
    if (!source || !dest || source.id === dest.id || isAncestor(byId, source.id, dest.id)) return;
    // In Datenbanken liegen nur Einträge, ein Canvas hat keine Unterseiten.
    if (target.zone === 'inside' && !isContainer(dest)) target = { ...target, zone: 'after' };
    if (target.zone === 'inside') {
      const kids = childrenOf(pages, dest.id);
      moveTo(source, dest.id, dest.private, (kids.at(-1)?.position ?? 0) + 1);
      return;
    }
    const parentId = dest.parentId && byId.has(dest.parentId) ? dest.parentId : null;
    const siblings = childrenOf(pages, parentId, parentId ? undefined : dest.private).filter(
      (p) => p.id !== source.id,
    );
    const i = siblings.findIndex((p) => p.id === dest.id);
    const before = target.zone === 'before' ? siblings[i - 1] : dest;
    const after = target.zone === 'before' ? dest : siblings[i + 1];
    moveTo(source, parentId, dest.private, between(before, after));
  };

  /** Auf die Überschrift „Seiten“ / „Meine Seiten“ gezogen: oben einordnen. */
  const dropOnGroup = (priv: boolean) => {
    const source = drag?.from === 'tree' ? byId.get(drag.id) : undefined;
    endDrag();
    if (!source) return;
    const first = childrenOf(pages, null, priv).find((p) => p.id !== source.id);
    moveTo(source, null, priv, (first?.position ?? 1) - 1);
  };

  /** Favorit umsortieren oder Baum-Eintrag an dieser Stelle anheften. */
  const dropOnFavorite = (targetId: string | null, zone: 'before' | 'after') => {
    const d = drag;
    endDrag();
    if (!d) return;
    const list = favorites.filter((f) => f.pageId !== d.id);
    const i = targetId ? list.findIndex((f) => f.pageId === targetId) : list.length - 1;
    const before = zone === 'before' ? list[i - 1] : list[i];
    const after = zone === 'before' ? list[i] : list[i + 1];
    const position = between(before, after);
    if (d.from === 'fav') fav.move.mutate({ pageId: d.id, position });
    else {
      const p = byId.get(d.id);
      if (!p) return;
      if (favIds.has(p.id)) fav.move.mutate({ pageId: p.id, position });
      else (toggleFavorite(p, position), toast(t.favorites.added, undefined, 2000));
    }
  };

  const renderItems = (list: PageNodeDto[], depth: number): React.ReactNode =>
    list.map((p) => (
      <TreeItem
        key={p.id}
        page={p}
        depth={depth}
        active={p.id === activeId}
        open={open.has(p.id)}
        kids={childrenOf(pages, p.id)}
        workspaceId={p.workspaceId}
        favorite={favIds.has(p.id)}
        renaming={renaming === p.id}
        draggable={atLeast(p.level, 'edit')}
        drop={drop?.id === p.id ? drop.zone : null}
        onToggle={() => setOpenPersist((s) => (s.has(p.id) ? s.delete(p.id) : s.add(p.id), s))}
        onAdd={(kind) => void add(p.id, false, kind)}
        onTrash={() => void trash(p)}
        onRename={(title) => {
          setRenaming(null);
          if (title !== null && title.trim() !== p.title)
            actions.update.mutate({ id: p.id, title: title.trim() });
        }}
        onStartRename={() => setRenaming(p.id)}
        onMove={() => setMoving(p)}
        onFavorite={() => toggleFavorite(p)}
        onDragStart={() => setDrag({ from: 'tree', id: p.id })}
        onDragEnd={endDrag}
        onDragOver={(zone) =>
          drag?.from === 'tree' && drag.id !== p.id && setDrop({ id: p.id, zone })
        }
        onDrop={(zone) => onDrop({ id: p.id, zone })}
        renderKids={(kids) => renderItems(kids, depth + 1)}
      />
    ));

  const shared = data?.shared ?? [];
  const sharedRoots = childrenOf(shared, null) as typeof shared;
  const treeDrag = drag?.from === 'tree';
  const groupProps = (key: 'pages' | 'mine', priv: boolean) => ({
    className: `grp grp-row${groupDrop === key ? ' grp-drop' : ''}`,
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!treeDrag) return;
      e.preventDefault();
      setDrop(null);
      setGroupDrop(key);
    },
    onDragLeave: () => setGroupDrop(null),
    onDrop: (e: DragEvent<HTMLElement>) => (e.preventDefault(), dropOnGroup(priv)),
  });

  return (
    <>
      {(favorites.length > 0 || treeDrag) && (
        <>
          <div
            className={`grp${groupDrop === 'fav' ? ' grp-drop' : ''}`}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              setGroupDrop('fav');
            }}
            onDragLeave={() => setGroupDrop(null)}
            onDrop={(e) => (
              e.preventDefault(),
              dropOnFavorite(favorites[0]?.pageId ?? null, 'before')
            )}
          >
            {t.favorites.title}
          </div>
          {favorites.map((f) => (
            <FavoriteItem
              key={f.pageId}
              fav={f}
              active={f.pageId === activeId}
              otherWorkspace={f.workspaceId !== workspaceId}
              dragging={drag !== null}
              onRemove={() => fav.remove.mutate(f.pageId)}
              onDragStart={() => setDrag({ from: 'fav', id: f.pageId })}
              onDragEnd={endDrag}
              onDrop={(zone) => dropOnFavorite(f.pageId, zone)}
            />
          ))}
          {favorites.length === 0 && (
            <div
              className={`fav-drop${groupDrop === 'fav' ? ' on' : ''}`}
              onDragOver={(e) => (e.preventDefault(), setGroupDrop('fav'))}
              onDragLeave={() => setGroupDrop(null)}
              onDrop={(e) => (e.preventDefault(), dropOnFavorite(null, 'after'))}
            >
              <Star size={14} />
              {t.favorites.dropHint}
            </div>
          )}
        </>
      )}

      <div {...groupProps('pages', false)}>
        {t.wiki.pages}
        <span className="grp-actions">
          <button
            className="icon-btn sm"
            title={t.folders.newFolder}
            onClick={() => void add(null, false, 'folder')}
          >
            <FolderPlus />
          </button>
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
      {renderItems(childrenOf(pages, null, false), 0)}

      <div {...groupProps('mine', true)}>
        {t.wiki.myPages}
        <span className="grp-actions">
          <button
            className="icon-btn sm"
            title={t.folders.newPrivateFolder}
            onClick={() => void add(null, true, 'folder')}
          >
            <FolderPlus />
          </button>
          <button
            className="icon-btn sm"
            title={t.wiki.newPrivate}
            onClick={() => void add(null, true)}
          >
            <Plus />
          </button>
        </span>
      </div>
      {renderItems(childrenOf(pages, null, true), 0)}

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

      {moving && (
        <MoveDialog
          page={moving}
          pages={pages}
          onClose={() => setMoving(null)}
          onPick={(parentId, priv, label) => {
            const kids = childrenOf(pages, parentId, parentId ? undefined : priv).filter(
              (k) => k.id !== moving.id,
            );
            moveTo(moving, parentId, priv, (kids.at(-1)?.position ?? 0) + 1, label);
            setMoving(null);
          }}
        />
      )}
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
  favorite: boolean;
  renaming: boolean;
  draggable: boolean;
  drop: Zone | null;
  onToggle: () => void;
  onAdd: (kind: NewKind) => void;
  onTrash: () => void;
  onRename: (title: string | null) => void;
  onStartRename: () => void;
  onMove: () => void;
  onFavorite: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (zone: Zone) => void;
  onDrop: (zone: Zone) => void;
  renderKids: (kids: PageNodeDto[]) => React.ReactNode;
}) {
  const { page, kids } = props;
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const folder = page.kind === 'folder';
  const container = isContainer(page);
  const zoneOf = (e: DragEvent<HTMLElement>): Zone => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (!container) return y < 0.5 ? 'before' : 'after';
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
  };
  const canEdit = atLeast(page.level, 'edit');
  const canFull = atLeast(page.level, 'full');
  const canAdd = canEdit && container;
  const close = (fn: () => void) => () => (setMenu(false), fn());

  const label = (
    <>
      <PageIcon icon={page.icon} kind={page.kind} open={props.open} />
      {props.renaming ? (
        <RenameInput
          value={page.title}
          placeholder={folder ? t.folders.folder : t.wiki.untitled}
          onDone={props.onRename}
        />
      ) : (
        <span className="tree-title">{page.title || t.wiki.untitled}</span>
      )}
      {page.restricted && (
        <Lock size={12} className="tree-flag" aria-label={t.wiki.restrictedHint} />
      )}
      {page.shared && <Users size={12} className="tree-flag" aria-label={t.wiki.sharedHint} />}
    </>
  );

  return (
    <>
      <div
        className={`tree-row${props.active ? ' on' : ''}${props.drop ? ` drop-${props.drop}` : ''}${folder ? ' is-folder' : ''}`}
        style={{ paddingLeft: 4 + props.depth * 14 }}
        draggable={props.draggable && !props.renaming}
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
          style={{ visibility: kids.length || folder ? 'visible' : 'hidden' }}
        >
          <ChevronRight size={14} style={{ transform: props.open ? 'rotate(90deg)' : undefined }} />
        </button>
        {folder ? (
          // Ordner klappen auf; geöffnet (Inhalt, Teilen) wird über das Menü.
          <button
            className="tree-link"
            onClick={() => !props.renaming && props.onToggle()}
            onDoubleClick={() => canEdit && props.onStartRename()}
            aria-expanded={props.open}
          >
            {label}
          </button>
        ) : props.renaming ? (
          <span className="tree-link">{label}</span>
        ) : (
          <Link
            to="/w/$id/seite/$pageId"
            params={{ id: props.workspaceId, pageId: page.id }}
            className="tree-link"
            draggable={false}
          >
            {label}
          </Link>
        )}
        {!props.renaming && (
          <span className="tree-actions">
            <button className="icon-btn sm" title={t.wiki.more} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal />
            </button>
            {canAdd && (
              <button
                className="icon-btn sm"
                title={folder ? t.wiki.newPage : t.wiki.addSub}
                onClick={() => props.onAdd('page')}
              >
                <Plus />
              </button>
            )}
          </span>
        )}
        {menu && (
          <Menu onClose={() => setMenu(false)}>
            {canAdd && (
              <>
                <button className="item" onClick={close(() => props.onAdd('page'))}>
                  <FileText size={14} />
                  {folder ? t.wiki.newPage : t.wiki.addSub}
                </button>
                <button className="item" onClick={close(() => props.onAdd('database'))}>
                  <Table2 size={14} />
                  {t.db.addDatabase}
                </button>
                <button className="item" onClick={close(() => props.onAdd('canvas'))}>
                  <PenTool size={14} />
                  {t.canvas.add}
                </button>
                <button className="item" onClick={close(() => props.onAdd('folder'))}>
                  <FolderPlus size={14} />
                  {t.folders.newFolder}
                </button>
                <hr />
              </>
            )}
            {folder && (
              <button
                className="item"
                onClick={close(
                  () =>
                    void navigate({
                      to: '/w/$id/seite/$pageId',
                      params: { id: props.workspaceId, pageId: page.id },
                    }),
                )}
              >
                <FolderOpen size={14} />
                {t.folders.open}
              </button>
            )}
            {canEdit && (
              <button className="item" onClick={close(props.onStartRename)}>
                <Pencil size={14} />
                {t.folders.rename}
              </button>
            )}
            {canFull && (
              <button className="item" onClick={close(props.onMove)}>
                <CornerDownRight size={14} />
                {t.folders.moveTo}
              </button>
            )}
            <button className="item" onClick={close(props.onFavorite)}>
              {props.favorite ? <StarOff size={14} /> : <Star size={14} />}
              {props.favorite ? t.favorites.remove : t.favorites.add}
            </button>
            {canFull && (
              <>
                <hr />
                <button className="item danger" onClick={close(props.onTrash)}>
                  <Trash2 size={14} />
                  {t.wiki.toTrash}
                </button>
              </>
            )}
          </Menu>
        )}
      </div>
      {props.open && props.renderKids(kids)}
    </>
  );
}

/** Titel direkt in der Leiste ändern: Enter speichert, Escape bricht ab. */
function RenameInput(props: {
  value: string;
  placeholder: string;
  onDone: (title: string | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v);
  };
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="tree-rename"
      defaultValue={props.value}
      placeholder={props.placeholder}
      maxLength={200}
      aria-label={t.folders.rename}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function FavoriteItem(props: {
  fav: FavoriteDto;
  active: boolean;
  otherWorkspace: boolean;
  dragging: boolean;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: (zone: 'before' | 'after') => void;
}) {
  const { fav } = props;
  const [zone, setZone] = useState<'before' | 'after' | null>(null);
  const zoneOf = (e: DragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY - r.top < r.height / 2 ? 'before' : 'after';
  };
  return (
    <div
      className={`tree-row fav-row${props.active ? ' on' : ''}${zone ? ` drop-${zone}` : ''}`}
      style={{ paddingLeft: 4 }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', fav.pageId);
        props.onDragStart();
      }}
      onDragEnd={props.onDragEnd}
      onDragOver={(e) => {
        if (!props.dragging) return;
        e.preventDefault();
        setZone(zoneOf(e));
      }}
      onDragLeave={() => setZone(null)}
      onDrop={(e) => {
        e.preventDefault();
        setZone(null);
        props.onDrop(zoneOf(e));
      }}
    >
      <Link
        to="/w/$id/seite/$pageId"
        params={{ id: fav.workspaceId, pageId: fav.pageId }}
        className="tree-link"
        draggable={false}
        title={props.otherWorkspace ? fav.workspaceName : undefined}
      >
        <PageIcon icon={fav.icon} kind={fav.kind} />
        <span className="tree-title">{fav.title || t.wiki.untitled}</span>
        {props.otherWorkspace && <small className="tree-ws">{fav.workspaceName}</small>}
      </Link>
      <span className="tree-actions">
        <button className="icon-btn sm" title={t.favorites.remove} onClick={props.onRemove}>
          <StarOff />
        </button>
      </span>
    </div>
  );
}

/** Ziel wählen: oberste Ebene oder eine Seite / ein Ordner (auch für Telefon ohne Ziehen). */
function MoveDialog(props: {
  page: PageNodeDto;
  pages: PageNodeDto[];
  onClose: () => void;
  onPick: (parentId: string | null, priv: boolean, label: string) => void;
}) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<{ parentId: string | null; priv: boolean; label: string }>();
  const { page, pages } = props;

  // Baum in Lesereihenfolge, ohne die Seite selbst und ihre Unterseiten.
  const options = useMemo(() => {
    const out: { p: PageNodeDto; depth: number }[] = [];
    const walk = (list: PageNodeDto[], depth: number) => {
      for (const p of list) {
        if (p.id === page.id) continue;
        if (isContainer(p) && atLeast(p.level, 'edit')) out.push({ p, depth });
        walk(childrenOf(pages, p.id), depth + 1);
      }
    };
    walk(childrenOf(pages, null, false), 0);
    walk(childrenOf(pages, null, true), 0);
    return out;
  }, [page.id, pages]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? options.filter(({ p }) => (p.title || t.wiki.untitled).toLowerCase().includes(needle))
    : options;
  const tops = [
    { parentId: null, priv: false, label: t.folders.moveTop },
    { parentId: null, priv: true, label: t.folders.moveTopPrivate },
  ];
  const isPicked = (parentId: string | null, priv: boolean) =>
    pick?.parentId === parentId && (parentId !== null || pick?.priv === priv);
  const current = (parentId: string | null, priv: boolean) =>
    parentId === null
      ? !page.parentId || !pages.some((p) => p.id === page.parentId)
        ? page.private === priv
        : false
      : page.parentId === parentId;

  return (
    <Dialog
      title={t.folders.moveTitle(page.title || t.wiki.untitled)}
      onClose={props.onClose}
      foot={
        <>
          <button className="btn ghost" onClick={props.onClose}>
            {t.folders.cancel}
          </button>
          <button
            className="btn primary"
            disabled={!pick}
            onClick={() => pick && props.onPick(pick.parentId, pick.priv, pick.label)}
          >
            {t.folders.moveHere}
          </button>
        </>
      }
    >
      <input
        className="input"
        placeholder={t.folders.moveSearch}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      <div className="move-list" role="listbox">
        {!needle &&
          tops.map((o) => (
            <button
              key={String(o.priv)}
              role="option"
              aria-selected={isPicked(null, o.priv)}
              className={`move-opt${isPicked(null, o.priv) ? ' on' : ''}`}
              disabled={current(null, o.priv)}
              onClick={() => setPick(o)}
            >
              {o.priv ? <Lock size={14} /> : <FileText size={14} />}
              {o.label}
            </button>
          ))}
        {shown.map(({ p, depth }) => {
          const label = p.title || t.wiki.untitled;
          return (
            <button
              key={p.id}
              role="option"
              aria-selected={isPicked(p.id, p.private)}
              className={`move-opt${isPicked(p.id, p.private) ? ' on' : ''}`}
              style={{ paddingLeft: 10 + (needle ? 0 : (depth + 1) * 14) }}
              disabled={current(p.id, p.private)}
              onClick={() => setPick({ parentId: p.id, priv: p.private, label })}
            >
              <PageIcon icon={p.icon} kind={p.kind} />
              <span className="tree-title">{label}</span>
              {p.private && <Lock size={12} className="tree-flag" />}
            </button>
          );
        })}
      </div>
    </Dialog>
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
