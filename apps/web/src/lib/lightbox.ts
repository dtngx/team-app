import {
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
  type SyntheticEvent,
} from 'react';

export type LightboxImage = { src: string; alt?: string };
type State = { images: LightboxImage[]; index: number; seq: number } | null;

let state: State = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Große Bildvorschau öffnen, von überall (Seiten, Felder, Blöcke). */
export function openLightbox(images: LightboxImage[], index = 0) {
  if (!images.length) return;
  state = { images, index: Math.max(0, Math.min(index, images.length - 1)), seq: ++seq };
  emit();
}
export function closeLightbox() {
  state = null;
  emit();
}
export const useLightbox = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

/** Alle Bilder eines Bereichs (z. B. einer Seite) als Galerie, beginnend beim angeklickten. */
export function openImageIn(
  root: Element | null,
  img: HTMLImageElement,
  selector = 'img.doc-image',
) {
  const all = root ? Array.from(root.querySelectorAll<HTMLImageElement>(selector)) : [];
  const list = all.includes(img) ? all : [img];
  openLightbox(
    list.map((i) => ({ src: i.currentSrc || i.src, alt: i.alt })),
    list.indexOf(img),
  );
}

/**
 * Klick auf Seitenbilder: im Lesemodus sofort öffnen. Im Bearbeitungsmodus wählt
 * der erste Klick das Bild aus (Verschieben, Löschen), ein weiterer Klick
 * (auch Doppelklick) öffnet die Vorschau.
 */
let wasSelected = false;
export function docImageHandlers(editable: boolean) {
  const target = (e: SyntheticEvent) =>
    e.target instanceof HTMLImageElement && e.target.classList.contains('doc-image')
      ? e.target
      : null;
  return {
    onPointerDownCapture: (e: PointerEvent) => {
      wasSelected = Boolean(target(e)?.classList.contains('ProseMirror-selectednode'));
    },
    onClick: (e: MouseEvent) => {
      const img = target(e);
      if (!img || e.button !== 0) return;
      if (editable && !wasSelected) return;
      e.preventDefault();
      openImageIn(e.currentTarget, img);
    },
  };
}
