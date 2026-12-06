import { Check, Pipette } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';

const HEX = /^#[0-9a-f]{6}$/;
const norm = (v: string) => {
  const s = v.trim().toLowerCase();
  return HEX.test(s) ? s : HEX.test(`#${s}`) ? `#${s}` : null;
};

/**
 * Farbwahl: Standard/Automatisch, Vorschläge, eigene Farbe (Farbwähler oder Hex).
 * Änderungen werden kurz gesammelt und dann gespeichert; die Vorschau folgt sofort.
 */
export function ColorPicker(props: {
  /** Gespeicherter Wert; null = Standard bzw. automatisch. */
  value: string | null;
  suggestions: readonly string[];
  /** Farbe, die bei null gilt (für das erste Feld). */
  defaultColor: string;
  defaultLabel: string;
  /** Lesbare Fassung der gewählten Farbe (Hinweis, wenn angepasst). */
  adjust: (hex: string) => string;
  onChange: (hex: string | null) => void;
  preview: (color: string | null) => ReactNode;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(props.value);
  const [text, setText] = useState(props.value ?? '');
  const native = useRef<HTMLInputElement>(null);
  const committed = useRef(props.value);

  useEffect(() => {
    committed.current = props.value;
    setDraft(props.value);
    setText(props.value ?? '');
  }, [props.value]);

  // Gesammelt speichern, damit der Farbwähler beim Ziehen nicht jede Stufe sendet.
  const { onChange } = props;
  useEffect(() => {
    if (draft === committed.current) return;
    const id = setTimeout(() => {
      committed.current = draft;
      onChange(draft);
    }, 400);
    return () => clearTimeout(id);
  }, [draft, onChange]);

  const pick = (v: string | null) => {
    setDraft(v);
    setText(v ?? '');
  };
  const custom = draft !== null && !props.suggestions.includes(draft);
  const adjusted = draft ? props.adjust(draft) : null;

  return (
    <div className="cp">
      <div className="cp-row" role="radiogroup" aria-label={t.colors.choose}>
        <button
          type="button"
          role="radio"
          aria-checked={draft === null}
          className="cp-sw cp-auto"
          style={{ background: props.defaultColor }}
          title={props.defaultLabel}
          onClick={() => pick(null)}
          disabled={props.disabled}
        >
          {draft === null && <Check />}
        </button>
        <span className="cp-sep" aria-hidden />
        {props.suggestions.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={draft === c}
            className="cp-sw"
            style={{ background: props.adjust(c) }}
            title={c}
            onClick={() => pick(c)}
            disabled={props.disabled}
          >
            {draft === c && <Check />}
          </button>
        ))}
        <span className="cp-sep" aria-hidden />
        <button
          type="button"
          role="radio"
          aria-checked={custom}
          className={`cp-sw cp-custom${custom ? ' on' : ''}`}
          style={custom && adjusted ? { background: adjusted } : undefined}
          title={t.colors.custom}
          onClick={() => native.current?.click()}
          disabled={props.disabled}
        >
          {custom ? <Check /> : <Pipette />}
        </button>
        <input
          ref={native}
          type="color"
          className="cp-native"
          tabIndex={-1}
          aria-hidden
          value={draft ?? props.defaultColor}
          onChange={(e) => pick(e.target.value.toLowerCase())}
        />
        <input
          className="input cp-hex"
          aria-label={t.colors.hex}
          placeholder="#RRGGBB"
          value={text}
          spellCheck={false}
          maxLength={7}
          disabled={props.disabled}
          onChange={(e) => {
            setText(e.target.value);
            const v = norm(e.target.value);
            if (v) setDraft(v);
            else if (!e.target.value.trim()) setDraft(null);
          }}
          onBlur={() => setText(draft ?? '')}
        />
      </div>
      <div className="cp-meta">
        {draft === null && <span className="cp-label">{props.defaultLabel}</span>}
        {draft && adjusted && adjusted !== draft && (
          <span className="cp-adjusted">
            <span className="cp-dot" style={{ background: adjusted }} aria-hidden />
            {t.colors.adjusted(adjusted)}
          </span>
        )}
      </div>
      <div className="cp-preview">
        <div className="cp-tile" data-scheme="light">
          <span className="cp-tile-h">{t.colors.light}</span>
          {props.preview(draft)}
        </div>
        <div className="cp-tile" data-scheme="dark">
          <span className="cp-tile-h">{t.colors.dark}</span>
          {props.preview(draft)}
        </div>
      </div>
    </div>
  );
}
