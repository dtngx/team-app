import type { CostItemDto, CostItemInput, CostSetupDto, FileDto, Shares } from '@team-app/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { toast } from './toast';

const keys = {
  all: (ws: string) => ['costs', ws] as const,
  setup: (ws: string) => ['costs', ws, 'setup'] as const,
  items: (ws: string, from: string, to: string) => ['costs', ws, 'items', from, to] as const,
};

export const useCostSetup = (ws: string) =>
  useQuery({
    queryKey: keys.setup(ws),
    queryFn: () => api<CostSetupDto>(`/api/workspaces/${ws}/costs/setup`),
    enabled: Boolean(ws),
  });

export const useCostItems = (ws: string, from: string, to: string) =>
  useQuery({
    queryKey: keys.items(ws, from, to),
    queryFn: () => api<CostItemDto[]>(`/api/workspaces/${ws}/costs?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
    enabled: Boolean(ws),
  });

/** Beleg hochladen. */
export async function uploadReceipt(ws: string, f: File): Promise<FileDto> {
  const body = new FormData();
  body.append('file', f, f.name);
  const res = await fetch(`/api/workspaces/${ws}/receipts`, {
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

export function useCostActions(ws: string) {
  const qc = useQueryClient();
  const onError = (e: Error) => toast(e.message);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.all(ws) });
  return {
    /** Fehler zeigt der Dialog. */
    saveItem: useMutation({
      mutationFn: ({ id, ...body }: CostItemInput & { id?: string }) =>
        id
          ? api(`/api/costs/${id}`, { method: 'PUT', body })
          : api(`/api/workspaces/${ws}/costs`, { method: 'POST', body }),
      onSettled: refresh,
    }),
    removeItem: useMutation({
      mutationFn: (id: string) => api(`/api/costs/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
    addCategory: useMutation({
      mutationFn: (name: string) =>
        api(`/api/workspaces/${ws}/cost-categories`, { method: 'POST', body: { name } }),
      onError,
      onSettled: refresh,
    }),
    updateCategory: useMutation({
      mutationFn: ({
        id,
        ...body
      }: {
        id: string;
        name?: string;
        shares?: Shares;
        active?: boolean;
      }) => api(`/api/cost-categories/${id}`, { method: 'PATCH', body }),
      onError,
      onSettled: refresh,
    }),
    removeCategory: useMutation({
      mutationFn: (id: string) =>
        api<{ deactivated: boolean }>(`/api/cost-categories/${id}`, { method: 'DELETE' }),
      onError,
      onSuccess: (r) => r.deactivated && toast('Kostenart hat Posten und ist jetzt deaktiviert.'),
      onSettled: refresh,
    }),
  };
}
