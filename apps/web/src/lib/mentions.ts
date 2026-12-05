import type { BacklinkDto, MentionOptionDto } from '@team-app/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './api';

export const mentionKeys = {
  options: (pageId: string, q: string) => ['mentionOptions', pageId, q] as const,
  backlinks: (pageId: string) => ['backlinks', pageId] as const,
};

export const fetchMentionOptions = (pageId: string, q: string) =>
  api<MentionOptionDto[]>(`/api/pages/${pageId}/mention-options?q=${encodeURIComponent(q)}`);

/** Treffer für die @-Auswahl; Eingabe kurz entprellt. */
export function useMentionOptions(pageId: string, q: string | null) {
  const [debounced, setDebounced] = useState(q ?? '');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q ?? ''), 120);
    return () => clearTimeout(id);
  }, [q]);
  return useQuery({
    queryKey: mentionKeys.options(pageId, debounced.trim().toLowerCase()),
    queryFn: () => fetchMentionOptions(pageId, debounced.trim()),
    enabled: q !== null,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export const useBacklinks = (pageId: string) =>
  useQuery({
    queryKey: mentionKeys.backlinks(pageId),
    queryFn: () => api<BacklinkDto[]>(`/api/pages/${pageId}/backlinks`),
    staleTime: 15_000,
  });
