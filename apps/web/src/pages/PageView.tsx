import { atLeast, type PageDto, type SnippetScope } from '@team-app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from '@tanstack/react-router';
import {
  Clock,
  Eye,
  Link2,
  Lock,
  MoreHorizontal,
  Star,
  Trash2,
  Users,
  WifiOff,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import '../styles/editor.css';
import '../styles/blocks.css';
import { createPortal } from 'react-dom';
import { DatabaseView } from '../components/database/DatabaseView';
import { RowProperties } from '../components/database/RowProperties';
import { Backlinks } from '../components/Backlinks';
import { Comments } from '../components/Comments';
import { EditToggle, LockedArea } from '../components/EditMode';
import { MentionSourceProvider, type MentionSource } from '../components/TaskFromMention';
import { FolderContents } from '../components/FolderContents';
import { HistoryPanel } from '../components/HistoryPanel';
import { Menu } from '../components/PageTree';
import { ShareDialog } from '../components/ShareDialog';
import { ScopeButton, SnippetBadge } from '../components/Snippets';
import { useTopBar } from '../components/Shell';
import { PageEditor, type CollabStatus, type EditorHandle, type Peer } from '../editor/Editor';
import { t } from '../i18n';
import { ApiError } from '../lib/api';
import { useDiscardDraft, useOnLeave } from '../lib/drafts';
import {
  keys,
  uploadFile,
  useFavoriteActions,
  useFavorites,
  usePage,
  usePageActions,
} from '../lib/pages';
import { useMe } from '../lib/queries';
import { useShareSnippet } from '../lib/snippets';
import { ago } from '../lib/time';
import { toast } from '../lib/toast';
import { automaticColor } from '../lib/colors';
import { initials } from '../lib/workspace';
import { iconValue, PAGE_ICONS, PageIcon } from '../lib/icons';
import { copyText } from '../lib/polyfills';
import {
  findInDom,
  flashRange,
  releaseSearchHit,
  takeSearchHit,
  useSearchHit,
} from '../lib/searchHit';

// Canvas (Excalidraw) erst laden, wenn ein Canvas geöffnet wird.
const CanvasBoard = lazy(() =>
  import('../canvas/CanvasBoard').then((m) => ({ default: m.CanvasBoard })),
);

/** Vorschaubild eines Canvas speichern (Fehler sind egal). */
const savePreview = (id: string, png: Blob) =>
  fetch(`/api/pages/${id}/preview`, {
    method: 'PUT',
    body: png,
    headers: { 'content-type': 'image/png', origin: location.origin },
    credentials: 'include',
  }).catch(() => {});

/** So lange nach dem Anlegen öffnet eine eigene Seite direkt im Bearbeitungsmodus. */
const FRESH_MS = 10 * 60_000;

export function PageViewPage() {
  const { id: wsId, pageId } = useParams({ from: '/app/w/$id/seite/$pageId' });
  const { data: page, error } = usePage(pageId);
  const { data: me } = useMe();

  if (error) {
    return (
      <div className="wrap">
        <p className="muted">
          {error instanceof ApiError && error.status === 404 ? t.wiki.notFound : error.message}
        </p>
      </div>
    );
  }
  if (!page) return null;
  // Datenbank eines Moduls: eigene Ansicht unter Projekte/Kontakte. Geteilte Module
  // anderer Büros erscheinen dort im eigenen Workspace unter „Geteilt“.
  if (page.module === 'projekte' || page.module === 'kontakte' || page.module === 'aufgaben') {
    const own = me?.workspaces.some((w) => w.id === page.workspaceId);
    return (
      <Navigate
        to={`/w/$id/${page.module}`}
        params={{ id: own ? page.workspaceId : wsId }}
        replace
      />
    );
  }
  return <PageBody key={page.id} page={page} wsId={wsId} />;
}

function PageBody({ page, wsId }: { page: PageDto; wsId: string }) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const actions = usePageActions(page.workspaceId);
  const top = useTopBar();
  const editorRef = useRef<EditorHandle>(null);
  const [title, setTitle] = useState(page.title);
  const [status, setStatus] = useState<{ s: CollabStatus; synced: boolean }>({
    s: 'connecting',
    synced: false,
  });
  const [peers, setPeers] = useState<Peer[]>([]);
  const [iconMenu, setIconMenu] = useState(false);
  const [more, setMore] = useState(false);
  const [share, setShare] = useState(false);
  const [history, setHistory] = useState(false);
  // Bearbeitungsmodus: Seiten öffnen nur lesend, bis „Bearbeiten“ eingeschaltet wird.
  // Eben selbst angelegte Seiten starten direkt im Bearbeitungsmodus.
  const isDatabase = page.kind === 'database';
  const canEdit = atLeast(page.level, 'edit');
  const [editing, setEditing] = useState<boolean | null>(null);
  useEffect(() => {
    if (editing !== null || !me) return;
    const fresh =
      page.createdById === me.user.id && Date.now() - Date.parse(page.createdAt) < FRESH_MS;
    setEditing(fresh);
  }, [me, editing, page.createdById, page.createdAt]);
  const editable = canEdit && editing === true;
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const toggleEditing = () => {
    const next = !editable;
    setEditing(next);
    setIconMenu(false);
    if (!next) (document.activeElement as HTMLElement | null)?.blur?.();
  };
  // Neue Seite ohne Titel: Titel gleich zum Schreiben bereit
  useEffect(() => {
    if (editable && !page.title && !isDatabase) titleRef.current?.focus();
  }, [editable]);
  const isRow = page.kind === 'row';
  const isCanvas = page.kind === 'canvas';
  const isSnippet = page.kind === 'snippet';
  // Quelle für „Aufgabe anlegen“ an Personen-Erwähnungen (Text, Canvas, Kommentare).
  const mentionSource: MentionSource | null = isSnippet
    ? null
    : {
        sourceId: page.id,
        workspaceId: me?.workspaces.some((w) => w.id === page.workspaceId)
          ? page.workspaceId
          : wsId,
        title,
        icon: page.icon,
        kind: page.kind,
      };
  const isFolder = page.kind === 'folder';
  const { data: favorites } = useFavorites();
  const favActions = useFavoriteActions();
  const isFavorite = favorites?.some((f) => f.pageId === page.id) ?? false;

  // Aus der Suche geöffnet: zur Fundstelle scrollen und sie kurz hervorheben.
  // Die Zeichenfläche zoomt selbst (CanvasBoard).
  const hit = useSearchHit(page.id);
  const contentReady = isDatabase || isFolder || status.synced;
  useEffect(() => {
    if (isCanvas || !contentReady || !takeSearchHit(hit)) return;
    let undo: (() => void) | undefined;
    let tries = 0;
    // Inhalte (Datenbank, Eigenschaften, Bilder) können etwas nachladen.
    const look = () => {
      const root = articleRef.current;
      const range = root && findInDom(root, hit.query);
      if (range) undo = flashRange(range);
      else if (++tries < 20) timer = setTimeout(look, 150);
    };
    let timer = setTimeout(look, 80);
    return () => {
      clearTimeout(timer);
      if (undo) undo();
      else releaseSearchHit(hit);
    };
  }, [hit, isCanvas, contentReady]);
  const toggleFavorite = () =>
    isFavorite
      ? favActions.remove.mutate(page.id)
      : favActions.add.mutate({
          fav: {
            pageId: page.id,
            kind: page.kind,
            module: page.module,
            workspaceId: page.workspaceId,
            workspaceName: page.workspaceName,
            title,
            icon: page.icon,
          },
        });
  const shareSnippet = useShareSnippet();
  // Snippet-Freigabe: persönlich = privat, Freigabe an die Instanz = Instanz, sonst Büro.
  const snippetScope: SnippetScope = page.private
    ? 'private'
    : page.shared
      ? 'instance'
      : 'workspace';
  const setSnippetScope = (scope: SnippetScope) =>
    shareSnippet.mutate(
      { id: page.id, scope },
      {
        onSuccess: () => toast(t.snippets.scopeNow[scope], undefined, 2500),
        onError: (e) => toast(e.message),
      },
    );

  // Titel verzögert speichern
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pendingTitle = useRef<string | null>(null);
  const changeTitle = (value: string) => {
    setTitle(value);
    pendingTitle.current = value;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      pendingTitle.current = null;
      actions.update.mutate({ id: page.id, title: value });
      // Datenbank-Eintrag: Titel auch in der Tabelle sofort zeigen
      if (isRow && page.parentId)
        void qc.invalidateQueries({ queryKey: ['database', page.parentId], exact: true });
    }, 400);
  };
  // Beim Verlassen: noch nicht gespeicherten Titel sichern; ein eigener, unbearbeiteter
  // Entwurf wird verworfen (keine leeren Seiten „Ohne Titel“).
  const discardDraft = useDiscardDraft();
  useOnLeave(() => {
    clearTimeout(saveTimer.current);
    if (pendingTitle.current !== null) {
      actions.update.mutate({ id: page.id, title: pendingTitle.current });
      if (isRow && page.parentId)
        void qc.invalidateQueries({ queryKey: ['database', page.parentId], exact: true });
      return;
    }
    if (page.draft) void discardDraft(page.id, page.workspaceId, isRow ? page.parentId : null);
  });
  useEffect(() => {
    document.title = `${title || t.wiki.untitled} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, [title]);

  const ctx = {
    pageId: page.id,
    workspaceId: page.workspaceId,
    upload: (f: File) => uploadFile(page.id, f),
    createSubpage: async (kind: 'page' | 'database' = 'page') => {
      const node = await actions.create.mutateAsync({ parentId: page.id, kind });
      return { id: node.id, workspaceId: node.workspaceId };
    },
    taskSource: () =>
      mentionSource
        ? {
            workspaceId: mentionSource.workspaceId,
            source: {
              id: page.id,
              title: mentionSource.title,
              icon: page.icon,
              kind: page.kind,
            },
          }
        : null,
  };

  const trash = async () => {
    await actions.remove.mutateAsync(page.id);
    toast(t.wiki.trashed, { label: t.wiki.undo, run: () => actions.restore.mutateAsync(page.id) });
    await navigate(
      isSnippet
        ? { to: '/w/$id/snippets', params: { id: wsId } }
        : page.parentId
          ? { to: '/w/$id/seite/$pageId', params: { id: wsId, pageId: page.parentId } }
          : { to: '/' },
    );
  };

  const copyLink = async () => {
    await copyText(location.href).catch(() => {});
    toast(t.wiki.linkCopied, undefined, 2000);
  };

  const userColor = me ? (me.user.color ?? automaticColor(me.user.id)) : '#5b6b8c';

  return (
    <>
      {top.crumb &&
        createPortal(
          <>
            <span className="crumb-ws">{page.workspaceName}</span>
            {isSnippet && (
              <span>
                {' / '}
                <Link to="/w/$id/snippets" params={{ id: page.workspaceId }}>
                  {t.nav.snippets}
                </Link>
              </span>
            )}
            {page.crumbs.map((c) => (
              <span key={c.id}>
                {' / '}
                <Link to="/w/$id/seite/$pageId" params={{ id: page.workspaceId, pageId: c.id }}>
                  {c.title || t.wiki.untitled}
                </Link>
              </span>
            ))}
            {' / '}
            <b>{title || t.wiki.untitled}</b>
          </>,
          top.crumb,
        )}
      {top.tools &&
        createPortal(
          <>
            {status.s === 'disconnected' && (
              <span className="status-off" title={t.wiki.offline}>
                <WifiOff size={14} />
              </span>
            )}
            <span className="peers">
              {peers.slice(0, 5).map((p) => (
                <span
                  key={p.clientId}
                  className="av"
                  style={{ background: p.color }}
                  title={p.name}
                >
                  {initials(p.name)}
                </span>
              ))}
            </span>
            {canEdit && <EditToggle on={editable} onToggle={toggleEditing} />}
            {isSnippet ? (
              atLeast(page.level, 'full') && (
                <ScopeButton
                  scope={snippetScope}
                  workspaceName={page.workspaceName}
                  disabled={shareSnippet.isPending}
                  onPick={setSnippetScope}
                />
              )
            ) : (
              <button className="btn ghost sm" onClick={() => setShare(true)}>
                {page.restricted || page.private ? (
                  <Lock size={14} />
                ) : page.shared ? (
                  <Users size={14} />
                ) : null}
                {t.wiki.share}
              </button>
            )}
            {!isSnippet && (
              <button
                className={`icon-btn fav-toggle${isFavorite ? ' on' : ''}`}
                title={isFavorite ? t.favorites.remove : t.favorites.add}
                aria-pressed={isFavorite}
                onClick={toggleFavorite}
              >
                <Star />
              </button>
            )}
            {!isDatabase && !isCanvas && !isFolder && (
              <button
                className="icon-btn"
                title={t.wiki.history}
                onClick={() => setHistory((h) => !h)}
              >
                <Clock />
              </button>
            )}
            <span style={{ position: 'relative' }}>
              <button className="icon-btn" title={t.wiki.more} onClick={() => setMore((m) => !m)}>
                <MoreHorizontal />
              </button>
              {more && (
                <Menu onClose={() => setMore(false)} style={{ right: 0, top: 32 }}>
                  <button className="item" onClick={() => (setMore(false), void copyLink())}>
                    <Link2 size={14} />
                    {t.wiki.copyLink}
                  </button>
                  {atLeast(page.level, isRow ? 'edit' : 'full') && (
                    <button className="item danger" onClick={() => (setMore(false), void trash())}>
                      <Trash2 size={14} />
                      {t.wiki.toTrash}
                    </button>
                  )}
                </Menu>
              )}
            </span>
          </>,
          top.tools,
        )}

      <div className={`page-layout${history ? ' with-panel' : ''}`}>
        <article
          ref={articleRef}
          className={`page${isDatabase ? ' page-db' : ''}${isCanvas ? ' page-canvas' : ''}`}
        >
          <LockedArea locked={canEdit && !editable} onUnlock={() => setEditing(true)}>
            <div className="page-head">
              <div style={{ position: 'relative' }}>
                {page.icon ? (
                  <button
                    className="page-icon"
                    onClick={() => editable && setIconMenu(true)}
                    disabled={!editable}
                  >
                    <PageIcon icon={page.icon} size={40} />
                  </button>
                ) : (
                  // Im Lesemodus unsichtbar, aber mit Platz: kein Springen beim Umschalten
                  canEdit && (
                    <button
                      className="add-icon"
                      onClick={() => setIconMenu(true)}
                      disabled={!editable}
                      style={editable ? undefined : { visibility: 'hidden' }}
                    >
                      {t.wiki.addIcon}
                    </button>
                  )
                )}
                {iconMenu && (
                  <Menu
                    onClose={() => setIconMenu(false)}
                    style={{ left: 0, right: 'auto', top: 44 }}
                  >
                    <div className="icon-grid">
                      {Object.entries(PAGE_ICONS).map(([name, Icon]) => (
                        <button
                          key={name}
                          title={name}
                          className={page.icon === iconValue(name) ? 'on' : undefined}
                          onClick={() => {
                            setIconMenu(false);
                            actions.update.mutate({ id: page.id, icon: iconValue(name) });
                          }}
                        >
                          <Icon size={18} />
                        </button>
                      ))}
                    </div>
                    {page.icon && (
                      <>
                        <hr />
                        <button
                          className="item"
                          onClick={() => (
                            setIconMenu(false),
                            actions.update.mutate({ id: page.id, icon: null })
                          )}
                        >
                          {t.wiki.removeIcon}
                        </button>
                      </>
                    )}
                  </Menu>
                )}
              </div>
              <textarea
                className="page-title"
                value={title}
                rows={1}
                placeholder={t.wiki.titlePlaceholder}
                readOnly={!editable}
                onChange={(e) => changeTitle(e.target.value.replace(/\n/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) {
                    e.preventDefault();
                    editorRef.current?.focus();
                  }
                }}
                ref={(el) => {
                  titleRef.current = el;
                  if (el) {
                    el.style.height = '0';
                    el.style.height = `${el.scrollHeight}px`;
                  }
                }}
              />
              <div className="page-meta">
                {isSnippet && <SnippetBadge scope={snippetScope} />}
                {page.private && !isSnippet && (
                  <span className="badge">
                    <Lock size={12} /> {t.wiki.privateHint}
                  </span>
                )}
                {page.restricted && (
                  <span className="badge">
                    <Lock size={12} /> {t.wiki.restrictedHint}
                  </span>
                )}
                {page.shared && !isSnippet && (
                  <span className="badge">
                    <Users size={12} /> {t.wiki.sharedHint}
                  </span>
                )}
                {!canEdit && (
                  <span className="badge">
                    <Eye size={12} /> {t.wiki.readOnly}
                  </span>
                )}
                <span>{t.wiki.edited(ago(page.updatedAt), page.updatedBy)}</span>
                {!isDatabase && !isFolder && status.s !== 'connected' && !status.synced && (
                  <span className="muted">{t.wiki.connecting}</span>
                )}
              </div>
            </div>
            {isRow && page.parentId && (
              <RowProperties
                databaseId={page.parentId}
                rowId={page.id}
                wsId={wsId}
                sharedFrom={
                  me?.workspaces.some((w) => w.id === page.workspaceId)
                    ? undefined
                    : page.workspaceName
                }
                editable={editable}
              />
            )}
            <MentionSourceProvider value={isDatabase ? null : mentionSource}>
              {isCanvas ? (
                <Suspense fallback={<div className="canvas-board canvas-loading" />}>
                  <CanvasBoard
                    pageId={page.id}
                    editable={editable}
                    canComment={atLeast(page.level, 'comment')}
                    user={{ id: me?.user.id ?? '', name: me?.user.name ?? '', color: userColor }}
                    onStatus={(s, synced) => setStatus({ s, synced })}
                    onPeers={setPeers}
                    onPreview={(png) => void savePreview(page.id, png)}
                  />
                </Suspense>
              ) : isDatabase ? (
                <DatabaseView id={page.id} wsId={wsId} editable={editable} />
              ) : isFolder ? (
                <FolderContents page={page} />
              ) : (
                <PageEditor
                  ref={editorRef}
                  ctx={ctx}
                  editable={editable}
                  user={{ name: me?.user.name ?? '', color: userColor }}
                  onStatus={(s, synced) => setStatus({ s, synced })}
                  onPeers={setPeers}
                />
              )}
              {!isSnippet && !isFolder && <Backlinks pageId={page.id} />}
              {!isDatabase && !isCanvas && !isSnippet && !isFolder && (
                <Comments pageId={page.id} canComment={atLeast(page.level, 'comment')} />
              )}
            </MentionSourceProvider>
          </LockedArea>
        </article>
        {history && (
          <HistoryPanel
            page={page}
            canRestore={canEdit}
            onClose={() => setHistory(false)}
            onRestore={(v) => {
              setEditing(true);
              editorRef.current?.setContent(v.content);
              if (v.title !== title) changeTitle(v.title);
              toast(t.history.restored);
              void qc.invalidateQueries({ queryKey: keys.versions(page.id) });
            }}
          />
        )}
      </div>
      {share && <ShareDialog page={page} onClose={() => setShare(false)} />}
    </>
  );
}
