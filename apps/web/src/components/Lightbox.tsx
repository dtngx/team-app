import { ChevronLeft, ChevronRight, ExternalLink, Minus, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { closeLightbox, useLightbox, type LightboxImage } from '../lib/lightbox';

const MAX = 6;
type View = { s: number; x: number; y: number };
const FIT: View = { s: 1, x: 0, y: 0 };

export function LightboxHost() {
  const state = useLightbox();
  if (!state) return null;
  return <Lightbox key={state.seq} images={state.images} start={state.index} />;
}

/** Große Bildvorschau: Esc oder Klick daneben schließt, Pfeile blättern, Zoom per Rad, Doppelklick oder zwei Finger. */
function Lightbox({ images, start }: { images: LightboxImage[]; start: number }) {
  const [index, setIndex] = useState(start);
  const [view, setView] = useState<View>(FIT);
  const [swipe, setSwipe] = useState(0);
  const [live, setLive] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const many = images.length > 1;
  const img = images[index]!;
  const lb = t.lightbox;

  const go = useCallback(
    (d: number) => {
      if (!many) return;
      setIndex((i) => (i + d + images.length) % images.length);
      setView(FIT);
    },
    [many, images.length],
  );

  /** Zoom um einen Punkt (Bildschirmkoordinaten); ohne Punkt um die Mitte. */
  const zoomTo = useCallback((s: number, cx?: number, cy?: number) => {
    const el = stage.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - (r.left + r.width / 2);
    const py = (cy ?? r.top + r.height / 2) - (r.top + r.height / 2);
    setView((v) => {
      const ns = Math.min(MAX, Math.max(1, s));
      if (ns === 1) return FIT;
      const k = ns / v.s;
      return { s: ns, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === '+' || e.key === '=') zoomTo(viewRef.current.s * 1.5);
      else if (e.key === '-') zoomTo(viewRef.current.s / 1.5);
      else if (e.key === '0') setView(FIT);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      html.style.overflow = prev;
    };
  }, [go, zoomTo]);

  // Nachbarbilder vorladen, damit das Blättern ohne Warten geht.
  useEffect(() => {
    if (!many) return;
    for (const d of [-1, 1]) {
      const n = images[(index + d + images.length) % images.length];
      if (n) new Image().src = n.src;
    }
  }, [index, images, many]);

  // Mausrad zoomt um den Zeiger (nicht passiv, damit die Seite nicht scrollt).
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
      zoomTo(viewRef.current.s * f, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  /* Zeiger: ein Finger/Maus verschiebt (gezoomt) oder wischt (nicht gezoomt),
     zwei Finger zoomen. Kurzer Tipp daneben schließt, Doppeltipp zoomt. */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    sx: number;
    sy: number;
    view: View;
    moved: boolean;
    onImg: boolean;
    pinch?: { d: number; s: number };
  } | null>(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const mid = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest('.lb-btn')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stage.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const onImg = e.target instanceof HTMLImageElement;
    if (pointers.current.size === 2) {
      setSwipe(0);
      setLive(true);
      gesture.current = {
        sx: 0,
        sy: 0,
        view: viewRef.current,
        moved: true,
        onImg,
        pinch: { d: dist(), s: viewRef.current.s },
      };
    } else if (pointers.current.size === 1) {
      gesture.current = {
        sx: e.clientX,
        sy: e.clientY,
        view: viewRef.current,
        moved: false,
        onImg,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.pinch && pointers.current.size >= 2) {
      const m = mid();
      zoomTo((g.pinch.s * dist()) / (g.pinch.d || 1), m.x, m.y);
      return;
    }
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) > 6) {
      g.moved = true;
      setLive(true);
    }
    if (!g.moved) return;
    if (g.view.s > 1) setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    else if (many) setSwipe(dx);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size > 0) {
      // Nach dem Zoomen mit zwei Fingern mit dem verbleibenden Finger weiter verschieben.
      const [p] = [...pointers.current.values()];
      if (p)
        gesture.current = { sx: p.x, sy: p.y, view: viewRef.current, moved: true, onImg: false };
      return;
    }
    gesture.current = null;
    setLive(false);
    if (!g) return;
    if (g.pinch) return;
    if (g.moved) {
      if (g.view.s === 1 && many) {
        const dx = e.clientX - g.sx;
        if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
      }
      setSwipe(0);
      return;
    }
    // Kurzer Tipp/Klick
    const now = Date.now();
    const lt = lastTap.current;
    const dbl = now - lt.t < 300 && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 30;
    lastTap.current = dbl ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
    if (dbl && g.onImg) {
      if (viewRef.current.s > 1) setView(FIT);
      else zoomTo(2.5, e.clientX, e.clientY);
    } else if (!g.onImg) {
      closeLightbox();
    }
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    gesture.current = null;
    setSwipe(0);
    setLive(false);
  };

  const zoomed = view.s > 1;
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={lb.title}>
      <div className="lb-bar">
        <span className="lb-count">{many ? lb.count(index + 1, images.length) : ''}</span>
        <span className="lb-name" title={img.alt || undefined}>
          {img.alt}
        </span>
        <div className="lb-actions">
          <button
            className="lb-btn lb-zoom"
            onClick={() => zoomTo(view.s / 1.5)}
            disabled={!zoomed}
            aria-label={lb.zoomOut}
            title={lb.zoomOut}
          >
            <Minus />
          </button>
          <button
            className="lb-btn lb-zoom lb-pct"
            onClick={() => setView(FIT)}
            disabled={!zoomed}
            title={lb.fit}
          >
            {Math.round(view.s * 100)} %
          </button>
          <button
            className="lb-btn lb-zoom"
            onClick={() => zoomTo(view.s * 1.5)}
            disabled={view.s >= MAX}
            aria-label={lb.zoomIn}
            title={lb.zoomIn}
          >
            <Plus />
          </button>
          <a
            className="lb-btn"
            href={img.src}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={lb.original}
            title={lb.original}
          >
            <ExternalLink />
          </a>
          <button className="lb-btn" onClick={closeLightbox} aria-label={lb.close} title={lb.close}>
            <X />
          </button>
        </div>
      </div>
      <div
        ref={stage}
        className={`lb-stage${zoomed ? ' zoomed' : ''}${live ? ' live' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <img
          key={img.src}
          src={img.src}
          alt={img.alt ?? ''}
          draggable={false}
          style={{
            transform: `translate(${view.x + swipe}px, ${view.y}px) scale(${view.s})`,
          }}
        />
        {many && (
          <>
            <button className="lb-btn lb-nav prev" onClick={() => go(-1)} aria-label={lb.prev}>
              <ChevronLeft />
            </button>
            <button className="lb-btn lb-nav next" onClick={() => go(1)} aria-label={lb.next}>
              <ChevronRight />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
