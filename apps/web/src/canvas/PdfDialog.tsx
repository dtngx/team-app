import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { t } from '../i18n';
import { MAX_PAGES, type OpenPdf } from './pdf';

/** Seiten einer PDF wählen: einzelne oder mehrere, eingefügt nebeneinander. */
export function PdfDialog({
  name,
  pdf,
  onInsert,
  onClose,
}: {
  name: string;
  pdf: OpenPdf;
  onInsert: (pages: number[]) => void;
  onClose: () => void;
}) {
  const count = Math.min(pdf.pages, MAX_PAGES);
  const all = Array.from({ length: count }, (_, i) => i + 1);
  const [picked, setPicked] = useState(() => new Set(all));
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  // Vorschauen nacheinander rendern.
  useEffect(() => {
    let stop = false;
    const urls: string[] = [];
    void (async () => {
      for (const n of all) {
        if (stop) return;
        try {
          const url = await pdf.thumb(n);
          urls.push(url);
          if (!stop) setThumbs((p) => ({ ...p, [n]: url }));
        } catch {
          /* Seite bleibt leer */
        }
      }
    })();
    return () => {
      stop = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf]);

  const toggle = (n: number) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  const chosen = all.filter((n) => picked.has(n));

  return (
    <Dialog
      title={t.canvas.pdfPick(name)}
      onClose={onClose}
      foot={
        <>
          <span className="pdf-pick-tools">
            <button className="btn ghost sm" onClick={() => setPicked(new Set(all))}>
              {t.canvas.pdfAll}
            </button>
            <button className="btn ghost sm" onClick={() => setPicked(new Set())}>
              {t.canvas.pdfNone}
            </button>
          </span>
          <button className="btn ghost" onClick={onClose}>
            {t.canvas.cancel}
          </button>
          <button
            className="btn primary"
            disabled={!chosen.length}
            onClick={() => onInsert(chosen)}
          >
            {t.canvas.pdfInsert(chosen.length)}
          </button>
        </>
      }
    >
      <p className="pdf-pick-hint">
        {t.canvas.pdfPickHint}
        {pdf.pages > MAX_PAGES && ` ${t.canvas.pdfTooMany(MAX_PAGES)}`}
      </p>
      <div className="pdf-pick">
        {all.map((n) => (
          <button
            key={n}
            className={`pdf-pick-page${picked.has(n) ? ' on' : ''}`}
            onClick={() => toggle(n)}
            onDoubleClick={() => onInsert([n])}
            aria-pressed={picked.has(n)}
          >
            <span className="pdf-pick-thumb">
              {thumbs[n] && <img src={thumbs[n]} alt="" />}
              <span className="pdf-pick-check">
                <Check size={12} strokeWidth={2.5} />
              </span>
            </span>
            <span className="pdf-pick-no">{t.canvas.pdfPage(n)}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
