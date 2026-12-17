/** Mac: ⌘ statt Strg in Tastenkürzel-Hinweisen. */
export const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Strg';
export const SHIFT = isMac ? '⇧' : 'Umschalt';

/** Tastendruck kommt aus einem Eingabefeld oder Editor (dann keine globalen Kürzel). */
export function typing(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT'
  );
}
