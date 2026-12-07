import type {
  CellDto,
  DatabaseDto,
  FieldDto,
  FieldOptions,
  FieldType,
  RefOptionDto,
  ViewConfig,
  ViewType,
} from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, ApiError, errorText } from './api';
import { subscribe } from './live';
import { keys as pageKeys } from './pages';
import { toast } from './toast';

export const dbKeys = {
  db: (id: string) => ['database', id] as const,
  titles: (id: string) => ['database', id, 'titles'] as const,
  people: (id: string) => ['database', id, 'people'] as const,
  list: (ws: string) => ['databases', ws] as const,
};

/** Datenbank laden und bei Änderungen (auch von anderen) neu laden. */
export function useDatabase(id: string | null | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!id) return;
    return subscribe(id, () => {
      void qc.invalidateQueries({ queryKey: dbKeys.db(id), exact: true });
      void qc.invalidateQueries({ queryKey: dbKeys.titles(id) });
    });
  }, [id, qc]);
  return useQuery({
    queryKey: dbKeys.db(id ?? ''),
    queryFn: () => api<DatabaseDto>(`/api/databases/${id}`),
    enabled: Boolean(id),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
}

export const useRowTitles = (dbId: string | undefined) =>
  useQuery({
    queryKey: dbKeys.titles(dbId ?? ''),
    queryFn: () => api<RefOptionDto[]>(`/api/databases/${dbId}/titles`),
    enabled: Boolean(dbId),
  });

export const usePeople = (dbId: string) =>
  useQuery({
    queryKey: dbKeys.people(dbId),
    queryFn: () => api<RefOptionDto[]>(`/api/databases/${dbId}/people`),
    enabled: Boolean(dbId),
    staleTime: 60_000,
  });

export const useDatabaseList = (ws: string, enabled = true) =>
  useQuery({
    queryKey: dbKeys.list(ws),
    queryFn: () => api<RefOptionDto[]>(`/api/workspaces/${ws}/databases`),
    enabled,
  });

export type CellInput = string | number | boolean | string[] | null;

/** Lokale Vorschau eines eingegebenen Werts, bis der Server gerechnet hat. */
function preview(field: FieldDto, v: CellInput, prev: CellDto | undefined): CellDto | undefined {
  if (v === null || v === '' || (Array.isArray(v) && !v.length)) {
    return field.type === 'checkbox' ? { t: 'bool', v: false } : { t: 'empty' };
  }
  switch (field.type) {
    case 'text':
      // Erwähnungen behalten ihre Namen, bis der Server neu gerechnet hat.
      return typeof v === 'string'
        ? { t: 'text', v, ...(prev?.t === 'text' && prev.m ? { m: prev.m } : {}) }
        : prev;
    case 'url':
    case 'email':
    case 'phone':
      return typeof v === 'string' ? { t: 'text', v } : prev;
    case 'dateRange': {
      if (typeof v !== 'string') return prev;
      const [a, b] = v.split('/');
      return b && b !== a ? { t: 'date', v: a!, end: b } : { t: 'date', v: a! };
    }
    case 'number':
      return typeof v === 'number' ? { t: 'number', v } : prev;
    case 'date':
      return typeof v === 'string' ? { t: 'date', v } : prev;
    case 'week':
      return typeof v === 'string' ? { t: 'week', v } : prev;
    case 'checkbox':
      return { t: 'bool', v: v === true };
    case 'select':
    case 'multiSelect':
      return { t: 'select', v: Array.isArray(v) ? v : [String(v)] };
    default:
      return prev;
  }
}

/** Alle Änderungen an einer Datenbank; Cache wird sofort angepasst. */
export function useDatabaseActions(id: string) {
  const qc = useQueryClient();
  const key = dbKeys.db(id);
  const patch = (fn: (d: DatabaseDto) => DatabaseDto) =>
    qc.setQueryData<DatabaseDto>(key, (old) => (old ? fn(old) : old));
  const refresh = () => qc.invalidateQueries({ queryKey: key, exact: true });
  const onError = (e: unknown) => {
    toast(errorText(e));
    void refresh();
  };
  const base = `/api/databases/${id}`;

  const createRow = useMutation({
    mutationFn: (input: {
      title?: string;
      values?: Record<string, CellInput>;
      position?: number;
      /** Ohne Bearbeitung beim Verlassen verwerfen. */
      draft?: boolean;
    }) => api<{ id: string }>(`${base}/rows`, { method: 'POST', body: input }),
    onError,
    onSettled: refresh,
  });

  const updateRow = useMutation({
    mutationFn: ({
      rowId,
      ...input
    }: {
      rowId: string;
      title?: string;
      icon?: string | null;
      values?: Record<string, CellInput>;
      position?: number;
    }) => api(`${base}/rows/${rowId}`, { method: 'PATCH', body: input }),
    onMutate: ({ rowId, title, values, position }) =>
      patch((d) => ({
        ...d,
        rows: d.rows.map((r) => {
          if (r.id !== rowId) return r;
          const cells = { ...r.cells };
          for (const [fid, v] of Object.entries(values ?? {})) {
            const f = d.fields.find((x) => x.id === fid);
            const c = f && preview(f, v, cells[fid]);
            if (c) cells[fid] = c;
          }
          const tf = d.fields.find((f) => f.type === 'title');
          if (title !== undefined && tf)
            cells[tf.id] = title ? { t: 'text', v: title } : { t: 'empty' };
          return {
            ...r,
            title: title ?? r.title,
            position: position ?? r.position,
            cells,
          };
        }),
      })),
    onSuccess: (_d, { rowId, title }) => {
      if (title !== undefined) {
        qc.setQueryData(pageKeys.page(rowId), (old: object | undefined) =>
          old ? { ...old, title } : old,
        );
      }
    },
    onError,
    onSettled: refresh,
  });

  const deleteRow = useMutation({
    mutationFn: (rowId: string) => api(`${base}/rows/${rowId}`, { method: 'DELETE' }),
    onMutate: (rowId) => patch((d) => ({ ...d, rows: d.rows.filter((r) => r.id !== rowId) })),
    onError,
    onSettled: refresh,
  });

  const restoreRow = useMutation({
    mutationFn: (rowId: string) => api(`/api/pages/${rowId}/restore`, { method: 'POST' }),
    onError,
    onSettled: refresh,
  });

  const createField = useMutation({
    mutationFn: (input: {
      name: string;
      type: FieldType;
      options?: FieldOptions;
      twoWay?: boolean;
    }) => api<{ id: string }>(`${base}/fields`, { method: 'POST', body: input }),
    onSettled: refresh,
  });

  const updateField = useMutation({
    mutationFn: ({
      fieldId,
      ...input
    }: {
      fieldId: string;
      name?: string;
      options?: FieldOptions;
      position?: number;
    }) => api(`${base}/fields/${fieldId}`, { method: 'PATCH', body: input }),
    onMutate: ({ fieldId, name, position }) =>
      patch((d) => ({
        ...d,
        fields: d.fields.map((f) =>
          f.id === fieldId ? { ...f, name: name ?? f.name, position: position ?? f.position } : f,
        ),
      })),
    onSettled: refresh,
  });

  const deleteField = useMutation({
    mutationFn: (fieldId: string) => api(`${base}/fields/${fieldId}`, { method: 'DELETE' }),
    onMutate: (fieldId) =>
      patch((d) => ({ ...d, fields: d.fields.filter((f) => f.id !== fieldId) })),
    onError,
    onSettled: refresh,
  });

  const createView = useMutation({
    mutationFn: (input: { name: string; type: ViewType; config?: Partial<ViewConfig> }) =>
      api<{ id: string }>(`${base}/views`, { method: 'POST', body: input }),
    onError,
    onSettled: refresh,
  });

  const updateView = useMutation({
    mutationFn: ({ viewId, ...input }: { viewId: string; name?: string; config?: ViewConfig }) =>
      api(`${base}/views/${viewId}`, { method: 'PATCH', body: input }),
    onMutate: ({ viewId, name, config }) =>
      patch((d) => ({
        ...d,
        views: d.views.map((v) =>
          v.id === viewId ? { ...v, name: name ?? v.name, config: config ?? v.config } : v,
        ),
      })),
    onError,
  });

  const deleteView = useMutation({
    mutationFn: (viewId: string) => api(`${base}/views/${viewId}`, { method: 'DELETE' }),
    onMutate: (viewId) => patch((d) => ({ ...d, views: d.views.filter((v) => v.id !== viewId) })),
    onError,
    onSettled: refresh,
  });

  return {
    createRow,
    updateRow,
    deleteRow,
    restoreRow,
    createField,
    updateField,
    deleteField,
    createView,
    updateView,
    deleteView,
  };
}
