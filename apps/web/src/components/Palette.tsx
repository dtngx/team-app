import { FileText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';

export type PaletteItem = {
  kind: string;
  label: string;
  detail?: string;
  snippet?: string;
  run: () => unknown;
};

/** Befehlspalette (Strg+K): Bereiche, Befehle und Volltextsuche in Seiten. */
export function Palette({
  items,
  search,
  onClose,
}: {
  items: PaletteItem[];
  search?: (q: string) => Promise<PaletteItem[]>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [found, setFound] = useState<PaletteItem[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const local = items
      .filter((i) => `${i.label} ${i.kind}`.toLowerCase().includes(q))
      .slice(0, q ? 5 : 10);
    return [...found, ...local];
  }, [items, query, found]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    const q = query.trim();
    if (!search || q.length < 2) return setFound([]);
    let alive = true;
    const timer = setTimeout(() => {
      search(q)
        .then((r) => alive && setFound(r.slice(0, 8)))
        .catch(() => alive && setFound([]));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, search]);

  const pick = (i: number) => {
    const item = hits[i];
    if (!item) return;
    onClose();
    void item.run();
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t.nav.search}>
        <input
          ref={input}
          value={query}
          placeholder={t.palette.placeholder}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') pick(index);
            else if (e.key === 'Escape') onClose();
          }}
        />
        <ul role="listbox">
          {hits.length === 0 && <li className="muted">{t.palette.empty}</li>}
          {hits.map((h, i) => (
            <li
              key={`${h.kind}-${h.label}-${i}`}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'on' : undefined}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(i)}
            >
              <span className="k">{h.kind}</span>
              <span className="pal-main">
                <span className="pal-label">
                  {h.kind === t.palette.kindPage && <FileText size={14} />}
                  {h.label}
                  {h.detail && <small>{h.detail}</small>}
                </span>
                {h.snippet && <Snippet text={h.snippet} />}
              </span>
            </li>
          ))}
        </ul>
        <div className="hint">
          <span>{t.palette.choose}</span>
          <span>{t.palette.open}</span>
          <span>{t.palette.close}</span>
        </div>
      </div>
    </div>
  );
}

/** Treffer im Text hervorheben (Server markiert mit « »). */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/«|»/);
  return (
    <span className="pal-snippet">
      {parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}
    </span>
  );
}
