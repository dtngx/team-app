import { z } from 'zod';

/* Zeiten: Projektzeiten mit Tätigkeiten. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT.');

export const activityInput = z.object({
  name: z.string().trim().min(1).max(80),
  active: z.boolean().optional(),
  position: z.number().finite().optional(),
});

export const timeEntryInput = z.object({
  projectId: z.string().min(1).max(64),
  activityId: z.string().max(64).nullable().optional(),
  day,
  /** 1 Minute bis 24 Stunden. */
  minutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60),
  note: z.string().max(2000).optional(),
});
export const timeEntryPatch = timeEntryInput.partial();

export type ActivityDto = { id: string; name: string; active: boolean; position: number };

export type TimeProjectDto = {
  id: string;
  title: string;
  icon: string | null;
  nummer: string;
  /** Workspace des Projekts (anders als der eigene: geteilt). */
  workspaceId: string;
  workspaceName: string;
  done: boolean;
};

export type TimeEntryDto = {
  id: string;
  userId: string;
  projectId: string;
  activityId: string | null;
  day: string;
  minutes: number;
  note: string;
};

export type TimeSummaryDto = {
  from: string;
  to: string;
  total: number;
  projects: {
    projectId: string;
    minutes: number;
    byActivity: Record<string, number>;
    /** Nur für Admins: Minuten je Person. */
    byUser?: Record<string, number>;
  }[];
  /** Namen der Personen (nur für Admins). */
  users?: Record<string, string>;
};

/** Minuten als „1:30“. */
export const formatMinutes = (m: number) =>
  `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;

/** Eingabe „1,5“, „1.5“, „1:30“, „90m“ in Minuten; null bei ungültig, 0 bei leer. */
export function parseDuration(input: string): number | null {
  const s = input.trim().replace(/\s+/g, '').toLowerCase();
  if (!s) return 0;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}):(\d{1,2})$/.exec(s))) {
    const min = Number(m[2]);
    return min < 60 ? Number(m[1]) * 60 + min : null;
  }
  if ((m = /^(\d{1,4})m(in)?$/.exec(s))) return Number(m[1]);
  if ((m = /^(\d{1,2})(?:[.,](\d{1,2}))?h?$/.exec(s))) {
    return Math.round(Number(`${m[1]}.${m[2] ?? 0}`) * 60);
  }
  return null;
}
