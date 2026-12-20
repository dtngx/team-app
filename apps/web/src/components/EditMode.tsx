import { Check, Lock, Pencil } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';

/** Schalter „Bearbeiten“ / „Fertig“ in der Titelleiste (neben „Teilen“). */
export function EditToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      className={`btn sm edit-toggle${on ? ' on' : ' ghost'}`}
      title={on ? t.wiki.editDoneHint : t.wiki.editHint}
      aria-pressed={on}
      onClick={onToggle}
    >
      {on ? <Check size={14} /> : <Pencil size={14} />}
      <span className="edit-toggle-label">{on ? t.wiki.editDone : t.wiki.edit}</span>
    </button>
  );
}

/**
 * Stellen, an denen ein Klick im Lesemodus etwas ändern würde: Checkboxen,
 * Tabellenzellen, Feldwerte, Spaltenköpfe, Seitentitel.
 */
const EDIT_TARGETS = [
  '[role="checkbox"]',
  'input[type="checkbox"]',
  '.ProseMirror li[data-checked] > label',
  '.td:not(.td-fill)',
  '.th:not(.th-fill)',
  '.prop-value',
  '.prop-name',
  '.page-title',
  '.page-icon',
  '.task-pills .tpill',
  '.mt-status',
].join(',');
/** Bleiben im Lesemodus bedienbar. */
const FREE_TARGETS =
  'a[href], .open-btn, .row-menu, .tgroup-head, .mention, .ref-chip, .img-zoom, img.doc-image, ' +
  // Haken eines Checklistenpunkts, der eine Aufgabe ist: ändert die Aufgabe, nicht die Seite.
  '.ProseMirror li.is-task > label';

const HINT_MS = 3500;

/**
 * Bereich, der im Lesemodus gesperrt ist. Klickt man auf etwas Bearbeitbares,
 * erscheint kurz ein kleiner Hinweis mit „Bearbeiten“ an der Klickstelle.
 * `locked` = false: keine Wirkung (Bearbeitung an oder keine Rechte).
 */
export function LockedArea({
  locked,
  onUnlock,
  children,
}: {
  locked: boolean;
  onUnlock: () => void;
  children: ReactNode;
}) {
  const [hint, setHint] = useState<{ x: number; y: number; key: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!locked) setHint(null);
  }, [locked]);

  const show = (x: number, y: number) => {
    clearTimeout(timer.current);
    setHint({ x, y, key: Date.now() });
    timer.current = setTimeout(() => setHint(null), HINT_MS);
  };

  // Nur echte DOM-Kinder: Menüs per Portal (Filter, Sortieren) bleiben frei.
  const hit = (area: Element, target: EventTarget | null) => {
    if (!locked || !(target instanceof Element) || !area.contains(target)) return false;
    if (target.closest(FREE_TARGETS)) return false;
    return Boolean(target.closest(EDIT_TARGETS));
  };

  return (
    <div
      className="locked-area"
      // Gesperrte Knöpfe (disabled) lösen kein click aus, pointerdown aber schon.
      onPointerDownCapture={(e) => {
        if (!hit(e.currentTarget, e.target)) return;
        const el = e.target as Element;
        // Text im Titel weiter markierbar; nur Hinweis zeigen.
        if (!el.closest('.page-title')) e.preventDefault();
        show(e.clientX, e.clientY);
      }}
      onClickCapture={(e) => {
        if (!hit(e.currentTarget, e.target)) return;
        const el = e.target as Element;
        if (el.closest('.page-title')) return;
        // Checkbox im Text nicht umschalten
        e.preventDefault();
        e.stopPropagation();
      }}
      // Doppelklick auf Text oder Canvas: auch hier ist Bearbeiten gemeint.
      onDoubleClickCapture={(e) => {
        if (!locked || !(e.target instanceof Element) || !e.currentTarget.contains(e.target))
          return;
        if (e.target.closest('img.doc-image')) return;
        if (e.target.closest('.ProseMirror, .canvas-board')) show(e.clientX, e.clientY);
      }}
    >
      {children}
      {hint &&
        createPortal(
          <LockedHint
            key={hint.key}
            x={hint.x}
            y={hint.y}
            onUnlock={() => {
              setHint(null);
              onUnlock();
            }}
          />,
          document.body,
        )}
    </div>
  );
}

function LockedHint({ x, y, onUnlock }: { x: number; y: number; onUnlock: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y + 14 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(x - w / 2, window.innerWidth - w - 8));
    // Unter dem Klick, sonst darüber
    const top = y + 14 + h > window.innerHeight - 8 ? y - h - 14 : y + 14;
    setPos({ left, top });
  }, [x, y]);
  return (
    <div
      ref={ref}
      className="locked-hint"
      role="status"
      style={{ left: pos.left, top: pos.top }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Lock size={14} aria-hidden />
      <span>{t.wiki.lockedHint}</span>
      <button className="btn sm" onClick={onUnlock}>
        <Pencil size={13} />
        {t.wiki.edit}
      </button>
    </div>
  );
}
