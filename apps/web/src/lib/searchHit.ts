import { useEffect, useState } from 'react';

/**
 * Suchtreffer aus der Befehlspalette: Die geöffnete Seite springt zur Fundstelle
 * und hebt sie kurz in der Leitfarbe hervor.
 */
export type SearchHit = { pageId: string; query: string; at: number };

/** So lange bleibt ein Treffer hervorgehoben. */
export const HIT_MS = 3000;

let current: SearchHit | null = null;
const listeners = new Set<() => void>();

export function setSearchHit(pageId: string, query: string) {
  current = { pageId, query: query.trim(), at: Date.now() };
  listeners.forEach((l) => l());
}

/** Offener Treffer für diese Seite (verfällt nach 15 s, falls die Seite nie lädt). */
export function useSearchHit(pageId: string): SearchHit | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (!current || current.pageId !== pageId || Date.now() - current.at > 15_000) return null;
  return current;
}

/** Treffer nur einmal anspringen (auch wenn die Seite neu rendert). */
const used = new WeakSet<SearchHit>();
export function takeSearchHit(hit: SearchHit | null): hit is SearchHit {
  if (!hit || used.has(hit)) return false;
  used.add(hit);
  return true;
}

/** Sprung abgebrochen, bevor die Fundstelle da war: später erneut versuchen. */
export function releaseSearchHit(hit: SearchHit) {
  used.delete(hit);
}

/**
 * Suchbegriffe wie auf dem Server (Wörter, Präfixsuche). Längste zuerst,
 * damit der aussagekräftigste Begriff die Fundstelle bestimmt.
 */
export function hitTerms(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  return [...new Set(words)].sort((a, b) => b.length - a.length);
}

/**
 * Suchreihenfolge: zuerst die ganze Eingabe, dann die einzelnen Wörter, notfalls
 * ihr Wortstamm (die deutsche Volltextsuche findet „Häuser“ auch bei „Haus“).
 */
export function hitTries(query: string): string[] {
  const words = hitTerms(query);
  const tries = [query.trim().toLowerCase(), ...words];
  for (const w of words) if (w.length > 4) tries.push(w.slice(0, -2));
  return [...new Set(tries.filter(Boolean))];
}

/** Erste Fundstelle der Suche in einem Text. */
export function findInText(text: string, query: string): { start: number; end: number } | null {
  const lower = text.toLowerCase();
  for (const term of hitTries(query)) {
    const i = lower.indexOf(term);
    if (i >= 0) return { start: i, end: i + term.length };
  }
  return null;
}

/** Erste Fundstelle im DOM unterhalb von root (Textknoten, ohne Eingabefelder). */
export function findInDom(root: HTMLElement, query: string): Range | null {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest('textarea, input, [aria-hidden="true"], .hit-skip')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const term of hitTries(query)) {
    for (const n of nodes) {
      const i = n.data.toLowerCase().indexOf(term);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + term.length);
      return r;
    }
  }
  return null;
}

type HighlightRegistry = { set(n: string, h: unknown): void; delete(n: string): void };
type HighlightCtor = new (...r: Range[]) => unknown;

/**
 * Fundstelle in den Blick scrollen und HIT_MS lang hervorheben: der Text selbst
 * über die CSS Highlight API, der umgebende Block mit einem kurzen Schimmer.
 * Der DOM bleibt unverändert (der Editor würde fremde Änderungen zurücksetzen),
 * der Schimmer ist ein eigenes Element darüber, das beim Scrollen mitläuft.
 */
export function flashRange(range: Range): () => void {
  const block =
    range.startContainer.parentElement?.closest<HTMLElement>(
      'p, li, h1, h2, h3, h4, blockquote, td, th, pre, [data-type]',
    ) ?? range.startContainer.parentElement;
  block?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const registry = (CSS as unknown as { highlights?: HighlightRegistry }).highlights;
  const Ctor = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (registry && Ctor) registry.set('suchtreffer', new Ctor(range));

  const glow = document.createElement('div');
  glow.className = 'hit-flash';
  glow.setAttribute('aria-hidden', 'true');
  document.body.append(glow);
  let frame = 0;
  const place = () => {
    const r = block?.getBoundingClientRect() ?? range.getBoundingClientRect();
    Object.assign(glow.style, {
      left: `${r.left - 6}px`,
      top: `${r.top - 3}px`,
      width: `${r.width + 12}px`,
      height: `${r.height + 6}px`,
    });
    frame = requestAnimationFrame(place);
  };
  place();
  const done = () => {
    cancelAnimationFrame(frame);
    registry?.delete('suchtreffer');
    glow.remove();
  };
  const timer = setTimeout(done, HIT_MS);
  return () => {
    clearTimeout(timer);
    done();
  };
}
