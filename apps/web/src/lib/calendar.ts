import type { AbsenceInput, CalendarDto, EventInput } from '@team-app/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { toast } from './toast';
import { addDays, fromIso, iso } from './times';

/* --------------------------- Datumshilfen --------------------------- */

/** Erster Tag des Monats. */
export const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
export const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);
export const sameDay = (a: Date, b: Date) => iso(a) === iso(b);
/** Tage zwischen zwei Tagen (b − a). */
export const dayDiff = (a: Date, b: Date) =>
  Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      86400000,
  );

/** Beginn eines Tages. */
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Uhrzeit „09:30“. */
export const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Lokales Datum und Uhrzeit → ISO mit Zeitzone. */
export function toIsoLocal(day: string, time = '00:00') {
  const [h, m] = time.split(':').map(Number);
  const d = fromIso(day);
  d.setHours(h ?? 0, m ?? 0, 0, 0);
  return d.toISOString();
}

/** Letzter Tag eines Termins (Ende exklusiv). */
export const lastDay = (start: Date, end: Date) => {
  const e = new Date(end.getTime() - 1);
  return e < start ? startOfDay(start) : startOfDay(e);
};

/** Arbeitstage (Mo–Fr) zwischen zwei Tagen, beide einschließlich. */
export function workdays(from: string, to: string) {
  let n = 0;
  for (let d = fromIso(from); iso(d) <= to; d = addDays(d, 1)) {
    if (d.getDay() !== 0 && d.getDay() !== 6) n++;
  }
  return n;
}

/**
 * Balken auf Spuren verteilen (überlappende untereinander).
 * Eingabe: Spalten [start, end] einschließlich; Ausgabe: Spur je Eintrag.
 */
export function lanes<T extends { start: number; end: number }>(items: T[]) {
  const sorted = [...items].sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start),
  );
  const ends: number[] = [];
  return sorted.map((item) => {
    let lane = ends.findIndex((e) => e < item.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = item.end;
    return { ...item, lane };
  });
}

/* ------------------------------ Abfragen ------------------------------ */

const keys = {
  all: (ws: string) => ['calendar', ws] as const,
  range: (ws: string, from: string, to: string) => ['calendar', ws, from, to] as const,
};

export const useCalendar = (ws: string, from: string, to: string) =>
  useQuery({
    queryKey: keys.range(ws, from, to),
    queryFn: () => api<CalendarDto>(`/api/workspaces/${ws}/calendar?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });

export function useCalendarActions(ws: string) {
  const qc = useQueryClient();
  const onError = (e: Error) => toast(e.message);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.all(ws) });
  return {
    saveEvent: useMutation({
      mutationFn: ({ id, ...body }: EventInput & { id?: string }) =>
        id
          ? api(`/api/events/${id}`, { method: 'PUT', body })
          : api(`/api/workspaces/${ws}/events`, { method: 'POST', body }),
      onError,
      onSettled: refresh,
    }),
    removeEvent: useMutation({
      mutationFn: (id: string) => api(`/api/events/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
    saveAbsence: useMutation({
      mutationFn: ({ id, ...body }: AbsenceInput & { id?: string }) =>
        id
          ? api(`/api/absences/${id}`, { method: 'PUT', body })
          : api(`/api/workspaces/${ws}/absences`, { method: 'POST', body }),
      onError,
      onSettled: refresh,
    }),
    removeAbsence: useMutation({
      mutationFn: (id: string) => api(`/api/absences/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
  };
}
