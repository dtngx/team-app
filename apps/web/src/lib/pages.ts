import type {
  FavoriteDto,
  FileDto,
  PageAccessDto,
  PageDto,
  PageNodeDto,
  PageTreeDto,
  PageVersionDetailDto,
  PageVersionDto,
  RecentPageDto,
  SearchHitDto,
  TrashItemDto,
  UpdateAccessInput,
} from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';

export const keys = {
  tree: (ws: string) => ['tree', ws] as const,
  page: (id: string) => ['page', id] as const,
  access: (id: string) => ['access', id] as const,
  versions: (id: string) => ['versions', id] as const,
  trash: (ws: string) => ['trash', ws] as const,
  recent: (ws: string) => ['recent', ws] as const,
  favorites: ['favorites'] as const,
};

/** Persönliche Favoriten (alle Workspaces). */
export const useFavorites = () =>
  useQuery({
    queryKey: keys.favorites,
    queryFn: () => api<FavoriteDto[]>('/api/favorites'),
    refetchInterval: 60_000,
  });

/** Anheften, lösen, umsortieren; der Cache wird sofort angepasst. */
export function useFavoriteActions() {
  const qc = useQueryClient();
  const patch = (fn: (list: FavoriteDto[]) => FavoriteDto[]) =>
    qc.setQueryData<FavoriteDto[]>(keys.favorites, (old) => fn(old ?? []));
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.favorites });
  const add = useMutation({
    mutationFn: ({ fav }: { fav: Omit<FavoriteDto, 'position'>; position?: number }) =>
      api(`/api/favorites/${fav.pageId}`, { method: 'PUT', body: {} }),
    onMutate: ({ fav, position }) =>
      patch((list) =>
        list.some((f) => f.pageId === fav.pageId)
          ? list
          : [...list, { ...fav, position: position ?? (list.at(-1)?.position ?? 0) + 1 }],
      ),
    onSettled: refresh,
  });
  const move = useMutation({
    mutationFn: ({ pageId, position }: { pageId: string; position: number }) =>
      api(`/api/favorites/${pageId}`, { method: 'PUT', body: { position } }),
    onMutate: ({ pageId, position }) =>
      patch((list) =>
        list
          .map((f) => (f.pageId === pageId ? { ...f, position } : f))
          .sort((a, b) => a.position - b.position),
      ),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (pageId: string) => api(`/api/favorites/${pageId}`, { method: 'DELETE' }),
    onMutate: (pageId) => patch((list) => list.filter((f) => f.pageId !== pageId)),
    onSettled: refresh,
  });
  return { add, move, remove };
}

export const usePageTree = (ws?: string) =>
  useQuery({
    queryKey: keys.tree(ws ?? ''),
    queryFn: () => api<PageTreeDto>(`/api/workspaces/${ws}/pages`),
    enabled: Boolean(ws),
    refetchInterval: 60_000,
  });

export const usePage = (id: string) =>
  useQuery({
    queryKey: keys.page(id),
    queryFn: () => api<PageDto>(`/api/pages/${id}`),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });

export const useRecent = (ws?: string) =>
  useQuery({
    queryKey: keys.recent(ws ?? ''),
    queryFn: () => api<RecentPageDto[]>(`/api/workspaces/${ws}/recent`),
    enabled: Boolean(ws),
  });

export const useAccess = (id: string) =>
  useQuery({
    queryKey: keys.access(id),
    queryFn: () => api<PageAccessDto>(`/api/pages/${id}/access`),
  });

export const useVersions = (id: string) =>
  useQuery({
    queryKey: keys.versions(id),
    queryFn: () => api<PageVersionDto[]>(`/api/pages/${id}/versions`),
  });

export const fetchVersion = (pageId: string, versionId: string) =>
  api<PageVersionDetailDto>(`/api/pages/${pageId}/versions/${versionId}`);

/** Aktuellen Stand als Version sichern (vor dem Wiederherstellen einer älteren). */
export const snapshotVersion = (pageId: string, versionId: string) =>
  api<{ ok: true; created: boolean }>(`/api/pages/${pageId}/versions`, {
    method: 'POST',
    body: { versionId },
  });

export const useTrash = (ws: string) =>
  useQuery({
    queryKey: keys.trash(ws),
    queryFn: () => api<TrashItemDto[]>(`/api/workspaces/${ws}/trash`),
  });

export const searchPages = (q: string) =>
  api<SearchHitDto[]>(`/api/search?q=${encodeURIComponent(q)}`);

export const pageTitles = (ids: string[]) =>
  api<Record<string, { title: string; icon: string | null; workspaceId: string }>>(
    '/api/pages/titles',
    { method: 'POST', body: { ids } },
  );

/** Datei zu einer Seite hochladen. */
export async function uploadFile(pageId: string, f: File): Promise<FileDto> {
  const body = new FormData();
  body.append('file', f, f.name);
  const res = await fetch(`/api/pages/${pageId}/files`, {
    method: 'POST',
    body,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => ({}))) as FileDto & {
    code?: string;
    message?: string;
  };
  if (!res.ok)
    throw new ApiError(res.status, data.code ?? 'error', data.message ?? `Fehler ${res.status}`);
  return data;
}

/** Änderungen am Seitenbaum: Cache sofort anpassen, danach mit dem Server abgleichen. */
export function usePageActions(ws?: string) {
  const qc = useQueryClient();
  const patchTree = (fn: (pages: PageNodeDto[]) => PageNodeDto[]) => {
    if (!ws) return;
    qc.setQueryData<PageTreeDto>(keys.tree(ws), (old) =>
      old ? { ...old, pages: fn(old.pages) } : old,
    );
  };
  const refresh = () => {
    if (ws) {
      void qc.invalidateQueries({ queryKey: keys.tree(ws) });
      void qc.invalidateQueries({ queryKey: keys.recent(ws) });
      void qc.invalidateQueries({ queryKey: keys.trash(ws) });
    }
    void qc.invalidateQueries({ queryKey: keys.favorites });
  };

  const create = useMutation({
    mutationFn: (input: {
      parentId?: string | null;
      private?: boolean;
      title?: string;
      kind?: 'page' | 'database' | 'canvas' | 'folder';
      /** Neu angelegt und gleich geöffnet: ohne Bearbeitung beim Verlassen verwerfen. */
      draft?: boolean;
    }) =>
      api<PageNodeDto>('/api/pages', {
        method: 'POST',
        body: {
          workspaceId: ws,
          parentId: input.parentId ?? null,
          private: input.private ?? false,
          title: input.title ?? '',
          kind: input.kind ?? 'page',
          draft: input.draft ?? false,
        },
      }),
    onSuccess: (node) => patchTree((pages) => [...pages, node]),
    onSettled: refresh,
  });

  const update = useMutation({
    mutationFn: ({ id, ...input }: { id: string; title?: string; icon?: string | null }) =>
      api(`/api/pages/${id}`, { method: 'PATCH', body: input }),
    onMutate: ({ id, ...input }) => {
      patchTree((pages) => pages.map((p) => (p.id === id ? { ...p, ...input } : p)));
      qc.setQueryData<PageDto>(keys.page(id), (old) => (old ? { ...old, ...input } : old));
      qc.setQueryData<FavoriteDto[]>(keys.favorites, (old) =>
        old?.map((f) => (f.pageId === id ? { ...f, ...input } : f)),
      );
      // Verweise auf die Seite im Editor
      qc.setQueryData<{ title: string; icon: string | null } | null>(['pageTitle', id], (old) =>
        old ? { ...old, ...input } : old,
      );
    },
  });

  const move = useMutation({
    mutationFn: ({
      id,
      ...input
    }: {
      id: string;
      parentId: string | null;
      private: boolean;
      position: number;
    }) => api(`/api/pages/${id}/move`, { method: 'POST', body: input }),
    onMutate: ({ id, parentId, position, private: priv }) =>
      patchTree((pages) =>
        pages.map((p) =>
          p.id === id ? { ...p, parentId, position, private: parentId ? p.private : priv } : p,
        ),
      ),
    onSettled: (_d, _e, { id }) => {
      refresh();
      void qc.invalidateQueries({ queryKey: keys.page(id) });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/pages/${id}`, { method: 'DELETE' }),
    onSettled: refresh,
  });

  const restore = useMutation({
    mutationFn: (id: string) => api(`/api/pages/${id}/restore`, { method: 'POST' }),
    onSettled: refresh,
  });

  const purge = useMutation({
    mutationFn: (id: string) => api(`/api/pages/${id}/permanent`, { method: 'DELETE' }),
    onSettled: refresh,
  });

  const saveAccess = useMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateAccessInput) =>
      api(`/api/pages/${id}/access`, { method: 'PUT', body: input }),
    onSettled: (_d, _e, { id }) => {
      refresh();
      void qc.invalidateQueries({ queryKey: keys.access(id) });
      void qc.invalidateQueries({ queryKey: keys.page(id) });
    },
  });

  return { create, update, move, remove, restore, purge, saveAccess };
}

/** Kinder einer Seite, sortiert. */
export function childrenOf(pages: PageNodeDto[], parentId: string | null, priv?: boolean) {
  const ids = new Set(pages.map((p) => p.id));
  return pages
    .filter((p) =>
      parentId
        ? p.parentId === parentId
        : // oben: ohne Eltern oder Eltern nicht sichtbar
          (!p.parentId || !ids.has(p.parentId)) && (priv === undefined || p.private === priv),
    )
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
}
