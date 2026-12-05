import type {
  ActivityDto,
  MemberDto,
  TimeEntryDto,
  TimeProjectDto,
  TimeSummaryDto,
} from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { toast } from './toast';

/* --------------------------- Datumshilfen --------------------------- */

export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Montag der Woche. */
export const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
/** Kalenderwoche nach ISO 8601. */
export function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - start.getTime()) / 86400000 + 1) / 7);
}

/* ------------------------------ Abfragen ------------------------------ */

const keys = {
  all: (ws: string) => ['times', ws] as const,
  activities: (ws: string) => ['times', ws, 'activities'] as const,
  projects: (ws: string) => ['times', ws, 'projects'] as const,
  entries: (ws: string, from: string, to: string, user?: string) =>
    ['times', ws, 'entries', from, to, user ?? ''] as const,
  summary: (ws: string, from: string, to: string) => ['times', ws, 'summary', from, to] as const,
};

export const useActivities = (ws: string) =>
  useQuery({
    queryKey: keys.activities(ws),
    queryFn: () => api<ActivityDto[]>(`/api/workspaces/${ws}/activities`),
  });

export const useTimeProjects = (ws: string) =>
  useQuery({
    queryKey: keys.projects(ws),
    queryFn: () => api<TimeProjectDto[]>(`/api/workspaces/${ws}/times/projects`),
  });

export const useEntries = (ws: string, from: string, to: string, user?: string) =>
  useQuery({
    queryKey: keys.entries(ws, from, to, user),
    queryFn: () =>
      api<TimeEntryDto[]>(
        `/api/workspaces/${ws}/times?from=${from}&to=${to}${user ? `&user=${user}` : ''}`,
      ),
  });

export const useSummary = (ws: string, from: string, to: string) =>
  useQuery({
    queryKey: keys.summary(ws, from, to),
    queryFn: () => api<TimeSummaryDto>(`/api/workspaces/${ws}/times/summary?from=${from}&to=${to}`),
  });

export const useMembers = (ws: string, enabled: boolean) =>
  useQuery({
    queryKey: ['members', ws],
    queryFn: () => api<MemberDto[]>(`/api/workspaces/${ws}/members`),
    enabled,
  });

export function useTimeActions(ws: string) {
  const qc = useQueryClient();
  const onError = (e: Error) => toast(e.message);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.all(ws) });
  return {
    create: useMutation({
      mutationFn: (input: {
        projectId: string;
        activityId: string | null;
        day: string;
        minutes: number;
      }) => api<{ id: string }>(`/api/workspaces/${ws}/times`, { method: 'POST', body: input }),
      onError,
      onSettled: refresh,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string; minutes?: number; note?: string }) =>
        api(`/api/times/${id}`, { method: 'PATCH', body }),
      onError,
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/times/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
    addActivity: useMutation({
      mutationFn: (name: string) =>
        api(`/api/workspaces/${ws}/activities`, { method: 'POST', body: { name } }),
      onError,
      onSettled: refresh,
    }),
    updateActivity: useMutation({
      mutationFn: ({ id, ...body }: { id: string; name?: string; active?: boolean }) =>
        api(`/api/activities/${id}`, { method: 'PATCH', body }),
      onError,
      onSettled: refresh,
    }),
    removeActivity: useMutation({
      mutationFn: (id: string) =>
        api<{ deactivated: boolean }>(`/api/activities/${id}`, { method: 'DELETE' }),
      onError,
      onSuccess: (r) => r.deactivated && toast('Tätigkeit hat Zeiten und ist jetzt deaktiviert.'),
      onSettled: refresh,
    }),
  };
}
