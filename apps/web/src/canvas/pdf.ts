import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Höchstens so viele Seiten werden auf einmal eingefügt. */
export const MAX_PAGES = 40;
/** Längere Seitenkante der Bilder in Pixeln (scharf genug zum Hineinzoomen). */
const TARGET = 2000;

export type PdfPage = { blob: Blob; width: number; height: number };

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), type, quality),
  );

async function renderPage(pdf: PDFDocumentProxy, n: number, longSide: number) {
  const page = await pdf.getPage(n);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}

/** Geöffnete PDF: Seitenzahl, kleine Vorschauen und scharfe Seitenbilder (im Browser gerendert). */
export async function openPdf(file: File) {
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  return {
    pages: pdf.numPages,
    /** Kleine Vorschau einer Seite als Objekt-URL. */
    async thumb(n: number) {
      const canvas = await renderPage(pdf, n, 220);
      return URL.createObjectURL(await toBlob(canvas, 'image/jpeg', 0.8));
    },
    /** Seite als PNG. */
    async render(n: number): Promise<PdfPage> {
      const canvas = await renderPage(pdf, n, TARGET);
      return {
        blob: await toBlob(canvas, 'image/png'),
        width: canvas.width,
        height: canvas.height,
      };
    },
    destroy: () => task.destroy(),
  };
}

export type OpenPdf = Awaited<ReturnType<typeof openPdf>>;
