import type { SnippetDto, SnippetScope } from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { api } from './api';

export type SnippetContent = { json: Record<string, unknown>; text: string };
export type SnippetInput = {
  workspaceId: string;
  title: string;
  content?: Record<string, unknown>;
  text?: string;
  scope?: SnippetScope;
};

export const snippetKeys = { list: ['snippets'] as const };

/* Kurzer Zwischenspeicher für die „;“-Auswahl (außerhalb von React). */
let cache: { at: number; data: Promise<SnippetDto[]> } | null = null;
export function fetchSnippets(fresh = false) {
  if (fresh || !cache || Date.now() - cache.at > 10_000) {
    const data = api<SnippetDto[]>('/api/snippets');
    cache = { at: Date.now(), data };
    data.catch(() => (cache = null));
  }
  return cache.data;
}
export const forgetSnippets = () => void (cache = null);

export const fetchSnippetContent = (id: string) =>
  api<SnippetContent>(`/api/snippets/${id}/content`);

export const createSnippet = async (input: SnippetInput) => {
  const r = await api<{ id: string }>('/api/snippets', { method: 'POST', body: input });
  forgetSnippets();
  return r;
};

export const useSnippets = () =>
  useQuery({ queryKey: snippetKeys.list, queryFn: () => fetchSnippets(true), staleTime: 10_000 });

export function useShareSnippet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, scope }: { id: string; scope: SnippetScope }) =>
      api(`/api/snippets/${id}/share`, { method: 'PATCH', body: { scope } }),
    onSuccess: (_r, { id }) => {
      forgetSnippets();
      void qc.invalidateQueries({ queryKey: snippetKeys.list });
      void qc.invalidateQueries({ queryKey: ['page', id] });
    },
  });
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

/** Treffer für eine Eingabe: Titel zuerst, dann Inhalt. */
export function matchSnippets(list: SnippetDto[], q: string) {
  const n = norm(q.trim());
  if (!n) return list;
  const inTitle = list.filter((s) => norm(s.title).includes(n));
  const inText = list.filter((s) => !inTitle.includes(s) && norm(s.text).includes(n));
  return [...inTitle, ...inText];
}

/* ------------------------- Dialog „Neues Snippet“ ------------------------- */

/** Was der Dialog vorbelegt: Inhalt aus einer Markierung oder Text. */
export type SnippetDraft = {
  workspaceId?: string;
  title?: string;
  content?: Record<string, unknown>;
  text?: string;
  /** Nach dem Speichern (z. B. gleich einfügen). */
  onCreated?: (id: string) => void;
};

let draft: (SnippetDraft & { seq: number }) | null = null;
let seq = 0;
const listeners = new Set<() => void>();

/** Dialog zum Anlegen öffnen, von überall (Editor, Kommentare, Canvas, Übersicht). */
export function openSnippetDialog(d: SnippetDraft = {}) {
  draft = { ...d, seq: ++seq };
  listeners.forEach((l) => l());
}
export function closeSnippetDialog() {
  draft = null;
  listeners.forEach((l) => l());
}
export const useSnippetDraft = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => draft,
  );

/** Erste Zeile eines Textes als Vorschlag für den Namen. */
export const titleFrom = (text: string) => {
  const line = text.trim().split('\n')[0]?.trim() ?? '';
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line;
};
