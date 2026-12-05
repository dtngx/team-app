import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Höchstens so viele Seiten werden eingefügt. */
const MAX_PAGES = 40;
/** Längere Seitenkante der Bilder in Pixeln (scharf genug zum Hineinzoomen). */
const TARGET = 2000;

export type PdfPage = { blob: Blob; width: number; height: number };

/** Seiten einer PDF als PNG-Bilder (im Browser gerendert). */
export async function pdfToImages(
  file: File,
  progress: (n: number, total: number) => void,
): Promise<{ images: PdfPage[]; truncated: boolean; max: number }> {
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const total = pdf.numPages;
  const count = Math.min(total, MAX_PAGES);
  const images: PdfPage[] = [];
  try {
    for (let n = 1; n <= count; n++) {
      progress(n, count);
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: TARGET / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'),
      );
      images.push({ blob, width: canvas.width, height: canvas.height });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return { images, truncated: total > MAX_PAGES, max: MAX_PAGES };
}
