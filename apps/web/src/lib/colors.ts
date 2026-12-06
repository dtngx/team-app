import { accentVariants } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from './api';

/*
 * Personenfarben: Jede Stelle nutzt avatarColor(id) → var(--uc-…, automatische Farbe).
 * Selbst gewählte Farben kommen als ein Stylesheet dazu, so ändern sich alle Avatare
 * ohne neues Rendern. Wo eine echte Farbe nötig ist (Cursor im Editor und Canvas),
 * liefert personColorOf(id) den Hex-Wert.
 */

const AUTO = ['#5b6b8c', '#8c6a5b', '#5b8c74', '#7a5b8c', '#8c5b6f', '#5b848c'];
const autoColor = (id: string) =>
  AUTO[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AUTO.length]!;
const varName = (id: string) => `--uc-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;

let chosen: Record<string, string> = {};

/** Farbe einer Person für CSS (folgt Änderungen sofort). */
export const avatarColor = (id: string) => `var(${varName(id)}, ${autoColor(id)})`;

/** Farbe einer Person als Hex-Wert (z. B. für Cursor). */
export const personColorOf = (id: string) => chosen[id] ?? autoColor(id);

/** Automatische Farbe ohne eigene Wahl (Vorschau in den Kontoeinstellungen). */
export const automaticColor = autoColor;

export const colorsQuery = {
  queryKey: ['me', 'colors'],
  queryFn: () => api<Record<string, string>>('/api/me/colors'),
  staleTime: 5 * 60_000,
};

/** Hält die gewählten Personenfarben als Stylesheet aktuell. */
export function usePersonColors() {
  const { data } = useQuery(colorsQuery);
  useEffect(() => {
    if (!data) return;
    chosen = data;
    let el = document.getElementById('person-colors') as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = 'person-colors';
      document.head.append(el);
    }
    const vars = Object.entries(data)
      .filter(([, c]) => /^#[0-9a-f]{6}$/i.test(c))
      .map(([id, c]) => `${varName(id)}:${c};`)
      .join('');
    el.textContent = `:root{${vars}}`;
  }, [data]);
}

/** CSS-Werte einer Leitfarbe; null = Standard aus tokens.css. */
export function accentCss(hex: string | null | undefined) {
  if (!hex) return null;
  const { light, dark } = accentVariants(hex);
  return { accent: `light-dark(${light}, ${dark})`, solid: light };
}

/** Setzt die Leitfarbe des aktuellen Workspaces für die ganze Oberfläche. */
export function useWorkspaceAccent(hex: string | null | undefined) {
  useEffect(() => {
    const root = document.documentElement.style;
    const css = accentCss(hex);
    if (css) {
      root.setProperty('--accent', css.accent);
      root.setProperty('--accent-solid', css.solid);
    } else {
      root.removeProperty('--accent');
      root.removeProperty('--accent-solid');
    }
  }, [hex]);
}
