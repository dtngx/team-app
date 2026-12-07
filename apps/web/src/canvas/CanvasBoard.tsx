import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  FONT_FAMILY,
  getCommonBounds,
  MainMenu,
  newElementWith,
  reconcileElements,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type {
  ExcalidrawElement,
  FileId,
  OrderedExcalidrawElement,
} from '@excalidraw/excalidraw/element/types';
import type { RemoteExcalidrawElement } from '@excalidraw/excalidraw/data/reconcile';
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from '@excalidraw/excalidraw/types';
import { HocuspocusProvider } from '@hocuspocus/provider';
import type { CanvasAnchor } from '@team-app/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { t } from '../i18n';
import { useComments, useRefreshComments } from '../lib/comments';
import { uploadFile } from '../lib/pages';
import { HIT_MS, hitTries, takeSearchHit, useSearchHit } from '../lib/searchHit';
import { toast } from '../lib/toast';
import { openPdf, type OpenPdf } from './pdf';
import { PdfDialog } from './PdfDialog';
import { openSnippetDialog, titleFrom } from '../lib/snippets';
import { Pins, type BoundsOf, type View } from './Pins';
import { SmoothingControl, Toolbar, type ToolId } from './Toolbar';
import './canvas.css';
import { uuid } from '../lib/polyfills';

// Schriften kommen vom eigenen Server (vite.config.ts), nicht vom CDN.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';

// Schrift „Normal“ (unter dem Namen Nunito liegt Inter, siehe vite.config.ts) sofort laden.
// Sonst wird der erste Text mit der Ersatzschrift vermessen und später abgeschnitten.
const NUNITO = '/excalidraw/fonts/Nunito/Nunito-Regular-XRXI3I6Li01BKofiOc5wtlZ2di8HDIkhd';
for (const [file, range] of [
  [
    'TQ3j6zbXWjgeg',
    'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  ],
  [
    'To3j6zbXWjgevT5',
    'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  ],
] as const) {
  const face = new FontFace('Nunito', `url(${NUNITO}${file}.woff2)`, {
    unicodeRange: range,
    weight: '500',
  });
  document.fonts.add(face);
  void face.load().catch(() => undefined);
}

export type CanvasStatus = 'connecting' | 'connected' | 'disconnected';
export type CanvasPeer = { clientId: number; name: string; color: string };

type StoredFile = { url: string; mimeType: string; created: number };
/** Zusatzdaten an Elementen: Glättung (Freihand), Herkunft (PDF-Seite). */
type Extra = { glatt?: number; pdf?: string; page?: number };
const extra = (el: ExcalidrawElement) => (el.customData ?? {}) as Extra;

/** Glättung für neue Striche: im Browser gemerkt, im Excalidraw-Patch gelesen. */
const GLATT_KEY = 'canvas.glatt';
const readGlatt = () => {
  try {
    const v = Number(localStorage.getItem(GLATT_KEY));
    return Number.isFinite(v) && localStorage.getItem(GLATT_KEY) !== null ? v : 0.4;
  } catch {
    return 0.4;
  }
};
const g = globalThis as unknown as { __canvasGlatt?: number };

/** Markierung: breiter, halbtransparenter Stift. */
const MARKER = { color: '#fab005', width: 4, opacity: 35 };
type Awareness = {
  user?: { name: string; color: string };
  pointer?: { x: number; y: number; tool: 'pointer' | 'laser' };
  button?: 'up' | 'down';
  selected?: Record<string, true>;
};

const LOCAL = Symbol('local');
const wsUrl = () =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/collab`;

/** Nach Reihenfolge (fraktionaler Index) sortieren, wie Excalidraw es erwartet. */
const ordered = (els: ExcalidrawElement[]) =>
  [...els].sort((a, b) => ((a.index ?? '') < (b.index ?? '') ? -1 : a.index === b.index ? 0 : 1));

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Hell oder dunkel wie die App (Einstellung oder System). */
function useAppTheme(): 'light' | 'dark' {
  const read = (): 'light' | 'dark' => {
    const set = document.documentElement.dataset.theme;
    if (set === 'dark' || set === 'light') return set;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  };
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const update = () => setTheme(read());
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', update);
    return () => (mo.disconnect(), mq.removeEventListener('change', update));
  }, []);
  return theme;
}

type Props = {
  pageId: string;
  editable: boolean;
  canComment: boolean;
  user: { id: string; name: string; color: string };
  onStatus?: (s: CanvasStatus, synced: boolean) => void;
  onPeers?: (peers: CanvasPeer[]) => void;
  /** Vorschaubild (PNG) nach Änderungen, für die Übersicht. */
  onPreview?: (png: Blob) => void;
};

/**
 * Zeichenfläche (Excalidraw) mit Echtzeit-Abgleich über Yjs:
 * Y.Map „elements“ (Element-ID → Element), Y.Map „files“ (Datei-ID → URL der hochgeladenen Datei).
 * Konflikte löst Excalidraw selbst (Version je Element).
 */
export function CanvasBoard({
  pageId,
  editable,
  canComment,
  user,
  onStatus,
  onPeers,
  onPreview,
}: Props) {
  const theme = useAppTheme();
  // Füllung hohler Pfeilspitzen = Farbe der Fläche (dunkel: Excalidraw invertiert, daher Weiß).
  (globalThis as unknown as { __canvasHeadFill?: string }).__canvasHeadFill =
    theme === 'dark' ? '#ffffff' : '#fafafa';
  const board = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ scrollX: 0, scrollY: 0, zoom: 1, width: 0, height: 0 });
  const [tool, setTool] = useState<ToolId | null>('selection');
  const [selection, setSelection] = useState<string[]>([]);
  const [, setSceneTick] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<CanvasAnchor | null>(null);
  const [openPin, setOpenPin] = useState<string | null>(null);
  const [glatt, setGlattState] = useState(readGlatt);
  const glattRef = useRef(glatt);
  const marker = useRef<{ color: string; width: number; opacity: number } | null>(null);
  const [pdfPick, setPdfPick] = useState<{ file: File; pdf: OpenPdf } | null>(null);
  const { data: comments = [] } = useComments(pageId);
  const refreshComments = useRefreshComments(pageId);
  useEffect(() => void (g.__canvasGlatt = glatt), [glatt]);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  /** Erster Stand vom Server ist da (für den Sprung zu einem Suchtreffer). */
  const [loaded, setLoaded] = useState(false);
  const hit = useSearchHit(pageId);
  const [flash, setFlash] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [collab, setCollab] = useState<{ doc: Y.Doc; provider: HocuspocusProvider } | null>(null);
  const [busy, setBusy] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  /** Zuletzt gesehene Version je Element (lokal gesendet oder empfangen). */
  const versions = useRef(new Map<string, number>());
  /** Dateien, die gerade hochgeladen werden oder schon auf dem Server liegen. */
  const known = useRef(new Set<string>());
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = useRef(false);

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: wsUrl(),
      name: pageId,
      document: doc,
      token: 'cookie',
    });
    setCollab({ doc, provider });
    return () => {
      provider.destroy();
      doc.destroy();
    };
  }, [pageId]);

  // Verbindung, Anwesende, Zeiger der anderen
  useEffect(() => {
    if (!collab || !api) return;
    const { doc, provider } = collab;
    const elements = doc.getMap<ExcalidrawElement>('elements');
    const files = doc.getMap<StoredFile>('files');
    const aw = provider.awareness!;
    aw.setLocalStateField('user', user);

    const loadFiles = async () => {
      const have = api.getFiles();
      const missing = [...files.entries()].filter(([id]) => !have[id]);
      for (const [id, f] of missing) {
        known.current.add(id);
        try {
          const blob = await (await fetch(f.url, { credentials: 'include' })).blob();
          const file: BinaryFileData = {
            id: id as FileId,
            dataURL: (await blobToDataUrl(blob)) as BinaryFileData['dataURL'],
            mimeType: f.mimeType as BinaryFileData['mimeType'],
            created: f.created,
          };
          api.addFiles([file]);
        } catch {
          /* Bild bleibt als Platzhalter */
        }
      }
    };

    const applyRemote = () => {
      const remote = [...elements.values()];
      for (const el of remote) versions.current.set(el.id, el.version);
      const merged = reconcileElements(
        api.getSceneElementsIncludingDeleted() as OrderedExcalidrawElement[],
        ordered(remote) as unknown as RemoteExcalidrawElement[],
        api.getAppState(),
      );
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
    };

    const onElements = (_e: Y.YMapEvent<ExcalidrawElement>, tr: Y.Transaction) => {
      if (tr.origin === LOCAL) return;
      applyRemote();
    };
    const onFiles = () => void loadFiles();
    const onSynced = () => {
      applyRemote();
      void loadFiles();
      onStatus?.('connected', true);
      // Erster Aufruf: alles in den Blick nehmen.
      if (elements.size) api.scrollToContent(undefined, { fitToContent: true, animate: false });
      setLoaded(true);
    };
    const onStatusEv = ({ status }: { status: CanvasStatus }) =>
      onStatus?.(status, provider.isSynced);
    const onAwareness = () => {
      const peers: CanvasPeer[] = [];
      const collaborators = new Map<SocketId, Collaborator>();
      aw.getStates().forEach((raw, clientId) => {
        const s = raw as Awareness;
        if (!s.user || clientId === aw.clientID) return;
        peers.push({ clientId, ...s.user });
        collaborators.set(String(clientId) as SocketId, {
          username: s.user.name,
          color: { background: s.user.color, stroke: s.user.color },
          pointer: s.pointer,
          button: s.button,
          selectedElementIds: s.selected,
          socketId: String(clientId) as SocketId,
        });
      });
      onPeers?.(peers);
      api.updateScene({ collaborators });
    };

    const meta = doc.getMap<number>('meta');
    const onMeta = (_e: Y.YMapEvent<number>, tr: Y.Transaction) => {
      if (tr.origin !== LOCAL) void refreshComments();
    };
    meta.observe(onMeta);
    elements.observe(onElements);
    files.observe(onFiles);
    provider.on('synced', onSynced);
    provider.on('status', onStatusEv);
    aw.on('change', onAwareness);
    if (provider.isSynced) onSynced();
    return () => {
      meta.unobserve(onMeta);
      elements.unobserve(onElements);
      files.unobserve(onFiles);
      provider.off('synced', onSynced);
      provider.off('status', onStatusEv);
      aw.off('change', onAwareness);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collab, api]);

  /** Neue Bilder (eingefügt, gezogen) hochladen und für alle bereitstellen. */
  const uploadNew = async (all: BinaryFiles) => {
    if (!collab) return;
    const files = collab.doc.getMap<StoredFile>('files');
    for (const f of Object.values(all)) {
      if (known.current.has(f.id) || files.has(f.id)) continue;
      known.current.add(f.id);
      try {
        const blob = await (await fetch(f.dataURL)).blob();
        const ext = f.mimeType.split('/')[1] ?? 'png';
        const saved = await uploadFile(
          pageId,
          new File([blob], `canvas-${f.id.slice(0, 8)}.${ext}`, { type: f.mimeType }),
        );
        files.set(f.id, { url: saved.url, mimeType: f.mimeType, created: f.created });
      } catch {
        known.current.delete(f.id);
        toast(t.canvas.uploadFailed);
      }
    }
  };

  /** Ansicht, Werkzeug und Auswahl für Werkzeugleiste und Erwähnungen. */
  const track = (els: readonly OrderedExcalidrawElement[], s: AppState) => {
    setView((v) =>
      v.scrollX === s.scrollX &&
      v.scrollY === s.scrollY &&
      v.zoom === s.zoom.value &&
      v.width === s.width &&
      v.height === s.height
        ? v
        : {
            scrollX: s.scrollX,
            scrollY: s.scrollY,
            zoom: s.zoom.value,
            width: s.width,
            height: s.height,
          },
    );
    const type = s.activeTool.type;
    if (marker.current && type !== 'freedraw') endMarker();
    const id: ToolId | null =
      type === 'rectangle'
        ? s.currentItemRoundness === 'round'
          ? 'rounded'
          : 'rectangle'
        : type === 'freedraw'
          ? marker.current
            ? 'marker'
            : 'freedraw'
          : ((
              [
                'selection',
                'hand',
                'diamond',
                'ellipse',
                'arrow',
                'line',
                'text',
                'eraser',
              ] as const
            ).find((x) => x === type) ?? null);
    setTool(id);
    const sel = Object.keys(s.selectedElementIds).filter((k) => s.selectedElementIds[k]);
    setSelection((p) => (p.length === sel.length && p.every((x, i) => x === sel[i]) ? p : sel));
    // Nur bei geänderten Elementen neu zeichnen (sonst Endlosschleife mit onChange).
    let sum = els.length;
    for (const el of els) sum += el.version;
    setSceneTick(sum);

    // Neue Freihand-Striche mit der gewählten Glättung versehen.
    if (!editable || !api) return;
    const drawing = s.newElement?.id;
    const bare = els.filter(
      (el) =>
        el.type === 'freedraw' && !el.isDeleted && el.id !== drawing && extra(el).glatt == null,
    );
    if (bare.length) {
      const ids = new Set(bare.map((el) => el.id));
      setTimeout(() => {
        api.updateScene({
          elements: api
            .getSceneElementsIncludingDeleted()
            .map((el) =>
              ids.has(el.id) && extra(el).glatt == null
                ? newElementWith(el, { customData: { ...el.customData, glatt: glattRef.current } })
                : el,
            ),
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      });
    }
  };

  const onChange = (els: readonly OrderedExcalidrawElement[], s: AppState, all: BinaryFiles) => {
    track(els, s);
    if (!collab || !editable) return;
    const map = collab.doc.getMap<ExcalidrawElement>('elements');
    const changed = els.filter((el) => versions.current.get(el.id) !== el.version);
    if (changed.length) {
      collab.doc.transact(() => {
        for (const el of changed) {
          versions.current.set(el.id, el.version);
          map.set(el.id, el);
        }
      }, LOCAL);
      dirty.current = true;
      schedulePreview();
    }
    void uploadNew(all);
  };

  const schedulePreview = () => {
    if (!onPreview || !api) return;
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => void makePreview(), 4000);
  };
  const makePreview = async () => {
    if (!api || !onPreview || !dirty.current) return;
    dirty.current = false;
    const elements = api.getSceneElements();
    if (!elements.length) return;
    try {
      const blob = await exportToBlob({
        elements,
        files: api.getFiles(),
        appState: { exportBackground: true, viewBackgroundColor: '#ffffff' },
        mimeType: 'image/png',
        maxWidthOrHeight: 640,
      });
      onPreview(blob);
    } catch {
      /* Vorschau ist optional */
    }
  };
  // Beim Verlassen: letzte Vorschau speichern.
  useEffect(() => () => (clearTimeout(previewTimer.current), void makePreview()), [api]);

  const onPointer = (p: {
    pointer: { x: number; y: number; tool: 'pointer' | 'laser' };
    button: 'up' | 'down';
  }) => {
    collab?.provider.awareness?.setLocalState({
      ...(collab.provider.awareness.getLocalState() ?? {}),
      pointer: p.pointer,
      button: p.button,
    });
  };

  /** Mitte des sichtbaren Bereichs in Canvas-Koordinaten. */
  const viewCenter = () => {
    const s = api!.getAppState();
    return {
      x: -s.scrollX + s.width / 2 / s.zoom.value,
      y: -s.scrollY + s.height / 2 / s.zoom.value,
    };
  };

  /** PDF wählen: bei mehreren Seiten Auswahl anzeigen, sonst direkt einfügen. */
  const choosePdf = async (file: File) => {
    try {
      const pdf = await openPdf(file);
      if (pdf.pages === 1) await insertPdf(file, pdf, [1]);
      else setPdfPick({ file, pdf });
    } catch {
      toast(t.canvas.pdfFailed);
    }
  };

  /** PDF-Seiten als Bilder nebeneinander einfügen, gruppiert, mit Link aufs Original. */
  const insertPdf = async (file: File, pdf: OpenPdf, pages: number[]) => {
    if (!api || !collab) return;
    try {
      setBusy(t.canvas.pdfBusy(0, pages.length));
      const original = await uploadFile(pageId, file);
      const files = collab.doc.getMap<StoredFile>('files');
      const center = viewCenter();
      const gap = 40;
      const width = 600;
      const group = pages.length > 1 ? [uuid()] : [];
      const placed: { id: FileId; n: number; height: number }[] = [];
      for (const [i, n] of pages.entries()) {
        setBusy(t.canvas.pdfBusy(i + 1, pages.length));
        const img = await pdf.render(n);
        const saved = await uploadFile(
          pageId,
          new File([img.blob], `${file.name.replace(/\.pdf$/i, '')}-${n}.png`, {
            type: 'image/png',
          }),
        );
        const id = saved.id as FileId;
        known.current.add(id);
        files.set(id, { url: saved.url, mimeType: 'image/png', created: Date.now() });
        api.addFiles([
          {
            id,
            dataURL: (await blobToDataUrl(img.blob)) as BinaryFileData['dataURL'],
            mimeType: 'image/png',
            created: Date.now(),
          },
        ]);
        placed.push({ id, n, height: (width * img.height) / img.width });
      }
      const total = placed.length * (width + gap) - gap;
      let x = center.x - total / 2;
      const created = convertToExcalidrawElements(
        placed.map(({ id, n, height }) => {
          const el = {
            type: 'image' as const,
            fileId: id,
            x,
            y: center.y - height / 2,
            width,
            height,
            groupIds: group,
            link: `${original.url}#page=${n}`,
            customData: { pdf: original.url, page: n } satisfies Extra,
          };
          x += width + gap;
          return el;
        }),
      );
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), ...created],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.scrollToContent(created, { fitToContent: true, animate: true });
    } catch {
      toast(t.canvas.pdfFailed);
    } finally {
      setBusy('');
      void pdf.destroy();
    }
  };

  /** Bild über den Knopf einfügen (Einfügen und Ziehen kann Excalidraw selbst). */
  const insertImage = async (file: File) => {
    if (!api || !collab) return;
    try {
      const saved = await uploadFile(pageId, file);
      const id = saved.id as FileId;
      known.current.add(id);
      collab.doc
        .getMap<StoredFile>('files')
        .set(id, { url: saved.url, mimeType: file.type, created: Date.now() });
      const dataURL = await blobToDataUrl(file);
      api.addFiles([
        {
          id,
          dataURL: dataURL as BinaryFileData['dataURL'],
          mimeType: file.type as BinaryFileData['mimeType'],
          created: Date.now(),
        },
      ]);
      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const im = new Image();
        im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight });
        im.onerror = () => resolve({ w: 800, h: 600 });
        im.src = dataURL;
      });
      const scale = Math.min(1, 800 / Math.max(dims.w, dims.h));
      const c = viewCenter();
      const [el] = convertToExcalidrawElements([
        {
          type: 'image',
          fileId: id,
          x: c.x - (dims.w * scale) / 2,
          y: c.y - (dims.h * scale) / 2,
          width: dims.w * scale,
          height: dims.h * scale,
        },
      ]);
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), el!],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    } catch {
      toast(t.canvas.uploadFailed);
    }
  };

  /* ----------------------------- Werkzeuge ----------------------------- */

  const endMarker = () => {
    const prev = marker.current;
    if (!prev || !api) return;
    marker.current = null;
    api.updateScene({
      appState: {
        currentItemStrokeColor: prev.color,
        currentItemStrokeWidth: prev.width,
        currentItemOpacity: prev.opacity,
      },
    });
  };

  const selectTool = (id: ToolId) => {
    if (!api) return;
    setPlacing(false);
    setDraft(null);
    if (id === 'marker' && !marker.current) {
      const s = api.getAppState();
      marker.current = {
        color: s.currentItemStrokeColor,
        width: s.currentItemStrokeWidth,
        opacity: s.currentItemOpacity,
      };
      api.updateScene({
        appState: {
          currentItemStrokeColor: MARKER.color,
          currentItemStrokeWidth: MARKER.width,
          currentItemOpacity: MARKER.opacity,
        },
      });
    } else if (id !== 'marker') endMarker();
    if (id === 'rectangle' || id === 'rounded') {
      api.updateScene({
        appState: { currentItemRoundness: id === 'rounded' ? 'round' : 'sharp' },
      });
    }
    api.setActiveTool({
      type: id === 'rounded' ? 'rectangle' : id === 'marker' ? 'freedraw' : id,
    });
  };

  /** Glättung wählen: für neue Striche und die ausgewählten. */
  const setGlatt = (v: number) => {
    glattRef.current = v;
    g.__canvasGlatt = v;
    setGlattState(v);
    try {
      localStorage.setItem(GLATT_KEY, String(v));
    } catch {
      /* nur Komfort */
    }
    if (!api || !editable) return;
    const ids = new Set(selection);
    if (!ids.size) return;
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((el) =>
          ids.has(el.id) && el.type === 'freedraw'
            ? newElementWith(el, { customData: { ...el.customData, glatt: v } })
            : el,
        ),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };

  const selected = api ? api.getSceneElements().filter((el) => selection.includes(el.id)) : [];
  const freehandSelected = selected.length > 0 && selected.every((el) => el.type === 'freedraw');
  const shownGlatt = freehandSelected ? (extra(selected[0]!).glatt ?? glatt) : glatt;
  // Text der Auswahl (Textfelder und Text in Formen) für „Als Snippet speichern“.
  const selectedText = (() => {
    if (!api || !selection.length) return '';
    const ids = new Set(selection);
    return api
      .getSceneElements()
      .filter(
        (el) =>
          el.type === 'text' && (ids.has(el.id) || (el.containerId && ids.has(el.containerId))),
      )
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map(
        (el) =>
          (el as { originalText?: string; text: string }).originalText ??
          (el as { text: string }).text,
      )
      .join('\n\n');
  })();
  const pdfSelected = (() => {
    const pages = selected.filter((el) => extra(el).pdf);
    if (!pages.length) return null;
    const first = pages.reduce((a, b) => ((extra(a).page ?? 0) <= (extra(b).page ?? 0) ? a : b));
    return { url: extra(first).pdf!, page: extra(first).page ?? 1 };
  })();

  const bounds: BoundsOf = useCallback(
    (ids) => {
      if (!api) return null;
      const set = new Set(ids);
      const els = api.getSceneElements().filter((el) => set.has(el.id));
      if (!els.length) return null;
      const [x1, y1, x2, y2] = getCommonBounds(els);
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    },
    [api],
  );

  /** Erwähnungen geändert: andere laden ihre Liste neu. */
  const commentsChanged = () =>
    collab?.doc.transact(
      () => collab.doc.getMap<number>('meta').set('comments', Date.now()),
      LOCAL,
    );

  // Doppelklick auf eine PDF-Seite öffnet das Original (vor Excalidraw abfangen).
  useEffect(() => {
    const el = board.current;
    if (!el || !api) return;
    const onDbl = (e: MouseEvent) => {
      const s = api.getAppState();
      const box = el.getBoundingClientRect();
      const x = (e.clientX - box.left) / s.zoom.value - s.scrollX;
      const y = (e.clientY - box.top) / s.zoom.value - s.scrollY;
      const hit = [...api.getSceneElements()]
        .reverse()
        .find(
          (it) =>
            extra(it).pdf &&
            x >= it.x &&
            x <= it.x + it.width &&
            y >= it.y &&
            y <= it.y + it.height,
        );
      if (!hit) return;
      e.stopPropagation();
      e.preventDefault();
      window.open(`${extra(hit).pdf}#page=${extra(hit).page ?? 1}`, '_blank', 'noopener');
    };
    el.addEventListener('dblclick', onDbl, true);
    return () => el.removeEventListener('dblclick', onDbl, true);
  }, [api]);

  // Aus dem Eingang (#c-<id>): zur Stelle springen und den Faden öffnen.
  const jumped = useRef(false);
  useEffect(() => {
    const m = /^#c-(.+)$/.exec(window.location.hash);
    if (!m || jumped.current || !api || !collab) return;
    const root = comments.find((c) => c.id === m[1] && c.anchor);
    if (!root?.anchor) return;
    jumped.current = true;
    const r = bounds(root.anchor.elements) ?? root.anchor;
    const s = api.getAppState();
    api.updateScene({
      appState: {
        scrollX: s.width / 2 / s.zoom.value - (r.x + r.w / 2),
        scrollY: s.height / 2 / s.zoom.value - (r.y + r.h / 2),
      },
    });
    setOpenPin(root.id);
  }, [comments, api, collab, bounds]);

  // Aus der Suche geöffnet: auf den gefundenen Text zoomen und ihn kurz hervorheben.
  useEffect(() => {
    if (!api || !loaded || !takeSearchHit(hit)) return;
    const all = api.getSceneElements();
    const texts = all.filter((el) => el.type === 'text');
    let found: ExcalidrawElement | undefined;
    for (const term of hitTries(hit.query)) {
      found = texts.find((el) =>
        ((el as { originalText?: string }).originalText ?? (el as { text?: string }).text ?? '')
          .toLowerCase()
          .includes(term),
      );
      if (found) break;
    }
    if (!found) return;
    // Text in einer Form: die ganze Form zeigen.
    const containerId = (found as { containerId?: string | null }).containerId;
    const target = (containerId && all.find((el) => el.id === containerId)) || found;
    api.scrollToContent(target, {
      fitToViewport: true,
      viewportZoomFactor: 0.3,
      maxZoom: 1.5,
      minZoom: 0.5,
      animate: true,
      duration: 500,
    });
    const [x1, y1, x2, y2] = getCommonBounds([target]);
    setFlash({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    setTimeout(() => setFlash(null), HIT_MS);
  }, [hit, api, loaded]);

  // Punkte im Hintergrund wandern mit Verschieben und Zoom.
  let step = 24 * view.zoom;
  while (step < 12) step *= 2;
  const dots = {
    '--dot-step': `${step}px`,
    '--dot-x': `${(view.scrollX * view.zoom) % step}px`,
    '--dot-y': `${(view.scrollY * view.zoom) % step}px`,
  } as React.CSSProperties;

  return (
    <div className="canvas-board" ref={board} style={dots}>
      <Excalidraw
        excalidrawAPI={setApi}
        theme={theme}
        langCode="de-DE"
        viewModeEnabled={!editable}
        isCollaborating
        onChange={onChange}
        onPointerUpdate={onPointer}
        initialData={{
          appState: {
            currentItemFontFamily: FONT_FAMILY.Nunito,
            currentItemRoughness: 0,
            currentItemRoundness: 'sharp',
            currentItemArrowType: 'sharp',
            currentItemStrokeWidth: 1,
            viewBackgroundColor: 'transparent',
          },
        }}
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            toggleTheme: false,
            changeViewBackgroundColor: false,
            export: { saveFileToDisk: true },
          },
          tools: { image: true },
        }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          {editable && <MainMenu.DefaultItems.ClearCanvas />}
        </MainMenu>
      </Excalidraw>
      {flash && (
        <div
          className="canvas-hit"
          aria-hidden="true"
          style={{
            left: (flash.x + view.scrollX) * view.zoom - 6,
            top: (flash.y + view.scrollY) * view.zoom - 6,
            width: flash.w * view.zoom + 12,
            height: flash.h * view.zoom + 12,
          }}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void choosePdf(f);
        }}
      />
      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void insertImage(f);
        }}
      />
      {api && (
        <Pins
          pageId={pageId}
          view={view}
          comments={comments}
          bounds={bounds}
          me={user.id ? { id: user.id, name: user.name } : null}
          canComment={canComment}
          visible
          placing={placing}
          onPlaced={() => setPlacing(false)}
          selection={tool === 'selection' ? selection : []}
          pdf={pdfSelected}
          onSnippet={
            selectedText.trim()
              ? () => openSnippetDialog({ text: selectedText, title: titleFrom(selectedText) })
              : undefined
          }
          draft={draft}
          setDraft={setDraft}
          open={openPin}
          setOpen={setOpenPin}
          onChanged={commentsChanged}
        />
      )}
      {editable && (
        <div className="canvas-bottom">
          {(tool === 'freedraw' || tool === 'marker' || freehandSelected) && (
            <SmoothingControl value={shownGlatt} onChange={setGlatt} />
          )}
          <Toolbar
            active={tool}
            mention={placing}
            busy={Boolean(busy)}
            onTool={selectTool}
            onImage={() => imageInput.current?.click()}
            onPdf={() => fileInput.current?.click()}
            onMention={() => {
              if (placing) return setPlacing(false);
              // Punkt oder Bereich wählen; Auswahl aufheben, damit nichts verschoben wird.
              setDraft(null);
              api?.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {} } });
              api?.setActiveTool({ type: 'selection' });
              setPlacing(true);
            }}
          />
        </div>
      )}
      {!editable && canComment && (
        <div className="canvas-bottom">
          <Toolbar
            mentionOnly
            active={null}
            mention={placing}
            busy
            onTool={() => undefined}
            onImage={() => undefined}
            onPdf={() => undefined}
            onMention={() => setPlacing(!placing)}
          />
        </div>
      )}
      {pdfPick && (
        <PdfDialog
          name={pdfPick.file.name}
          pdf={pdfPick.pdf}
          onClose={() => {
            void pdfPick.pdf.destroy();
            setPdfPick(null);
          }}
          onInsert={(pages) => {
            const { file, pdf } = pdfPick;
            setPdfPick(null);
            void insertPdf(file, pdf, pages);
          }}
        />
      )}
      {busy && <div className="canvas-busy">{busy}</div>}
    </div>
  );
}
