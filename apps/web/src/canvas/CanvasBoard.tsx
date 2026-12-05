import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  FONT_FAMILY,
  MainMenu,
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
import { FileText, ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { t } from '../i18n';
import { uploadFile } from '../lib/pages';
import { toast } from '../lib/toast';
import { pdfToImages } from './pdf';
import './canvas.css';

// Schriften kommen vom eigenen Server (vite.config.ts), nicht vom CDN.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';

export type CanvasStatus = 'connecting' | 'connected' | 'disconnected';
export type CanvasPeer = { clientId: number; name: string; color: string };

type StoredFile = { url: string; mimeType: string; created: number };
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
  user: { name: string; color: string };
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
export function CanvasBoard({ pageId, editable, user, onStatus, onPeers, onPreview }: Props) {
  const theme = useAppTheme();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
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

    elements.observe(onElements);
    files.observe(onFiles);
    provider.on('synced', onSynced);
    provider.on('status', onStatusEv);
    aw.on('change', onAwareness);
    if (provider.isSynced) onSynced();
    return () => {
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

  const onChange = (els: readonly OrderedExcalidrawElement[], _s: AppState, all: BinaryFiles) => {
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

  /** PDF: Seiten als Bilder nebeneinander einfügen, gruppiert, mit Link aufs Original. */
  const insertPdf = async (file: File) => {
    if (!api || !collab) return;
    try {
      setBusy(t.canvas.pdfBusy(0, 0));
      const original = await uploadFile(pageId, file);
      const pages = await pdfToImages(file, (n, total) => setBusy(t.canvas.pdfBusy(n, total)));
      if (pages.truncated) toast(t.canvas.pdfTooMany(pages.max), undefined, 4000);
      const files = collab.doc.getMap<StoredFile>('files');
      const center = viewCenter();
      const gap = 40;
      const width = 600;
      const total = pages.images.length * (width + gap) - gap;
      let x = center.x - total / 2;
      const group = crypto.randomUUID();
      const skeletons = [];
      for (const [i, img] of pages.images.entries()) {
        setBusy(t.canvas.pdfBusy(i + 1, pages.images.length));
        const saved = await uploadFile(
          pageId,
          new File([img.blob], `${file.name.replace(/\.pdf$/i, '')}-${i + 1}.png`, {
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
        const height = (width * img.height) / img.width;
        skeletons.push({
          type: 'image' as const,
          fileId: id,
          x,
          y: center.y - height / 2,
          width,
          height,
          groupIds: [group],
          link: original.url,
        });
        x += width + gap;
      }
      const created = convertToExcalidrawElements(skeletons);
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), ...created],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.scrollToContent(created, { fitToContent: true, animate: true });
    } catch {
      toast(t.canvas.pdfFailed);
    } finally {
      setBusy('');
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

  return (
    <div className="canvas-board">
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
        renderTopRightUI={() =>
          editable ? (
            <div className="canvas-tools">
              <button
                className="canvas-tool"
                title={t.canvas.image}
                onClick={() => imageInput.current?.click()}
              >
                <ImagePlus size={16} />
              </button>
              <button
                className="canvas-tool"
                title={t.canvas.pdf}
                onClick={() => fileInput.current?.click()}
                disabled={Boolean(busy)}
              >
                <FileText size={16} />
              </button>
            </div>
          ) : null
        }
      >
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          {editable && <MainMenu.DefaultItems.ClearCanvas />}
        </MainMenu>
      </Excalidraw>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void insertPdf(f);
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
      {busy && <div className="canvas-busy">{busy}</div>}
    </div>
  );
}
