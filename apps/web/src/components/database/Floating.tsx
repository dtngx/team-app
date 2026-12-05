import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Offene Felder, das zuletzt geöffnete zuoberst (Escape schließt nur dieses). */
const stack: { el: () => HTMLDivElement | null }[] = [];

/**
 * Schwebendes Feld an einem Element (Menüs, Zell-Editoren).
 * Liegt über allem (Portal), klappt nach oben, wenn unten kein Platz ist.
 * Schließt bei Klick daneben oder Escape.
 */
export function Floating({
  anchor,
  onClose,
  children,
  width,
  align = 'start',
  cover = false,
  className = '',
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  width?: number | 'anchor';
  align?: 'start' | 'end';
  /** Über das Element legen statt darunter (Zell-Editoren). */
  cover?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width?: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const el = ref.current;
      const h = el?.offsetHeight ?? 0;
      const w = width === 'anchor' ? r.width : (width ?? el?.offsetWidth ?? 240);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, vw - w - 8));
      let top = cover ? r.top : r.bottom + 4;
      if (top + h > vh - 8) top = Math.max(8, (cover ? r.bottom : r.top - 4) - h);
      setPos({ left, top, width: width === 'anchor' ? Math.max(r.width, 200) : width });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, width, align, cover]);

  // autoFocus greift nicht, solange das Feld noch unsichtbar ist: danach nachholen.
  const placed = pos !== null;
  useEffect(() => {
    const el = ref.current;
    if (!placed || !el || el.contains(document.activeElement)) return;
    el.querySelector<HTMLElement>('[autofocus], input:not([type=checkbox]), textarea')?.focus();
  }, [placed]);

  useEffect(() => {
    const token = { el: () => ref.current };
    stack.push(token);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      // Klicks in später geöffnete, verschachtelte Felder nicht als „daneben“ werten.
      const later = stack.slice(stack.indexOf(token) + 1);
      if (later.some((t) => t.el()?.contains(target))) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack.at(-1) === token) {
        e.preventDefault();
        closeRef.current();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      stack.splice(stack.indexOf(token), 1);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      className={`floating popover ${className}`}
      role="dialog"
      style={{
        position: 'fixed',
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        width: pos?.width,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
