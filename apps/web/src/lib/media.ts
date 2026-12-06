import { useSyncExternalStore } from 'react';

/** Telefon-Layout: gleiche Grenze wie in den Stylesheets (max-width: 760px). */
export const PHONE = '(max-width: 760px)';

/** Ob eine Media Query gerade zutrifft; folgt Drehen und Größenänderung. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const m = matchMedia(query);
      m.addEventListener('change', notify);
      return () => m.removeEventListener('change', notify);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

export const usePhone = () => useMedia(PHONE);
