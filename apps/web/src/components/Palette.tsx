import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';

export type PaletteItem = { kind: string; label: string; run: () => unknown };

/** Befehlspalette (Strg+K): suchen, mit Pfeiltasten wählen, Enter öffnet. */
export function Palette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => `${i.label} ${i.kind}`.toLowerCase().includes(q)).slice(0, 10);
  }, [items, query]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);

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
              key={`${h.kind}-${h.label}`}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'on' : undefined}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(i)}
            >
              <span className="k">{h.kind}</span>
              {h.label}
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
