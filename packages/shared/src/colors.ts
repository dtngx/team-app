import { z } from 'zod';

/*
 * Farben für Personen (Avatar, Erwähnungen, Cursor) und Leitfarben der Workspaces.
 * Frei wählbar; die Helligkeit wird so angepasst, dass weiße Initialen gut lesbar sind
 * und die Farbe auf hellen wie dunklen Flächen sichtbar bleibt. Farbton bleibt erhalten.
 */

export const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Bitte eine Farbe im Format #RRGGBB wählen.')
  .transform((v) => v.toLowerCase());

/** Vorschläge für Personenfarben (bereits im lesbaren Bereich). */
export const personColorSuggestions = [
  '#4f6496',
  '#3d6f8f',
  '#2f7468',
  '#4b7a3e',
  '#8a6a2a',
  '#9a5b38',
  '#a24a4a',
  '#94466e',
  '#73529a',
  '#5d5d5d',
] as const;

/** Vorschläge für die Leitfarbe eines Workspaces; null = Standard (Blau). */
export const accentSuggestions = [
  '#3f72b5',
  '#2f7f9e',
  '#21806f',
  '#3f8442',
  '#a26a12',
  '#c0582c',
  '#c2413f',
  '#b23f7c',
  '#7756c2',
  '#5f6672',
] as const;

/* ---------------------------- Farbraum ---------------------------- */

type Rgb = [number, number, number];
type Lch = { l: number; c: number; h: number };

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function parseHex(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function toHex([r, g, b]: Rgb): string {
  const c = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Relative Leuchtdichte nach WCAG. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrastverhältnis nach WCAG (1–21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

function toOklch(hex: string): Lch {
  const [r, g, b] = parseHex(hex).map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function fromOklch({ l: L, c, h }: Lch): Rgb | null {
  const A = c * Math.cos(h);
  const B = c * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb: Rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  if (rgb.some((v) => v < -0.0005 || v > 1.0005)) return null;
  return rgb.map(fromLinear) as Rgb;
}

/** Farbe mit Helligkeit L; Buntheit wird reduziert, bis sie darstellbar ist. */
function atLightness(lch: Lch, l: number): string {
  let c = lch.c;
  for (let i = 0; i < 40; i++) {
    const rgb = fromOklch({ l, c, h: lch.h });
    if (rgb) return toHex(rgb);
    c *= 0.9;
  }
  return toHex(fromOklch({ l, c: 0, h: 0 })!);
}

/** Passt die Helligkeit an, bis die Leuchtdichte in [min, max] liegt (Farbton bleibt). */
function clampLuminance(hex: string, min: number, max: number): string {
  const y = luminance(hex);
  if (y >= min && y <= max) return hex;
  const lch = toOklch(hex);
  const target = y < min ? min : max;
  let lo = 0;
  let hi = 1;
  let best = hex;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const cand = atLightness(lch, mid);
    const cy = luminance(cand);
    if (cy >= min && cy <= max) best = cand;
    if (cy < target) lo = mid;
    else hi = mid;
  }
  return best;
}

/* ------------------------- Personenfarbe ------------------------- */

/*
 * Weiße Initialen brauchen mindestens 4,5 : 1 (Leuchtdichte ≤ 0,183).
 * Damit der Kreis auf dunklen Flächen nicht verschwindet: Leuchtdichte ≥ 0,08.
 */
const PERSON_MIN = 0.08;
const PERSON_MAX = 0.175;

/** Lesbare Personenfarbe zur Wahl (Format #rrggbb). */
export const personColor = (hex: string) =>
  clampLuminance(hex.toLowerCase(), PERSON_MIN, PERSON_MAX);

/* ------------------------- Leitfarbe ------------------------- */

const LIGHT_SURFACE = '#fcfcfc';
const DARK_SURFACE = '#121212';

/**
 * Hell- und Dunkel-Variante der Leitfarbe. Hell: Text und Linien auf weißen Flächen
 * mindestens 4,5 : 1, weiße Schrift auf der Farbe ebenso. Dunkel: aufgehellt auf
 * etwa 5,5 : 1 gegen die dunkle Fläche (wie der Standard), aber nicht grell.
 */
export function accentVariants(hex: string): { light: string; dark: string } {
  const base = hex.toLowerCase();
  const light = clampLuminance(base, 0.06, 0.17);
  const darkMin = 5.5 * (luminance(DARK_SURFACE) + 0.05) - 0.05;
  const dark = clampLuminance(base, darkMin, 0.36);
  return { light, dark };
}

export const accentContrast = (hex: string) => {
  const { light, dark } = accentVariants(hex);
  return { light: contrast(light, LIGHT_SURFACE), dark: contrast(dark, DARK_SURFACE) };
};
