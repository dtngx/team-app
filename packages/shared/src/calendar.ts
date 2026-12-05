import { z } from 'zod';

/* Kalender: Termine und Abwesenheiten. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT.');

export const absenceKinds = ['urlaub', 'krank', 'sonstiges'] as const;
export type AbsenceKind = (typeof absenceKinds)[number];

export const eventInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
    allDay: z.boolean().optional(),
    location: z.string().max(300).optional(),
    note: z.string().max(5000).optional(),
    projectId: z.string().max(64).nullable().optional(),
    attendees: z.array(z.string().max(64)).max(100).optional(),
  })
  .refine((e) => new Date(e.end) > new Date(e.start), {
    message: 'Das Ende muss nach dem Beginn liegen.',
    path: ['end'],
  });
export type EventInput = z.infer<typeof eventInput>;

export const absenceInput = z
  .object({
    /** Andere Person nur als Admin. */
    userId: z.string().max(64).optional(),
    kind: z.enum(absenceKinds),
    from: day,
    to: day,
    note: z.string().max(500).optional(),
  })
  .refine((a) => a.to >= a.from, { message: 'Das Ende liegt vor dem Beginn.', path: ['to'] });
export type AbsenceInput = z.infer<typeof absenceInput>;

export type EventDto = {
  id: string;
  workspaceId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  note: string;
  project: { id: string; title: string; icon: string | null; nummer: string } | null;
  attendees: { id: string; name: string }[];
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
  /** Mit Outlook abgeglichen. */
  outlook: boolean;
  /** Aus Outlook (privat oder Einladung): nur dort änderbar. */
  readOnly: boolean;
};

export type AbsenceDto = {
  id: string;
  userId: string;
  userName: string;
  /** null: andere Partei, nur „abwesend“ (D6). */
  kind: AbsenceKind | null;
  from: string;
  to: string;
  note: string;
  canEdit: boolean;
};

export type CalendarDto = { events: EventDto[]; absences: AbsenceDto[] };

/* ------------------------------ Outlook ------------------------------ */

export type OutlookPersonStatus = 'ok' | 'paused' | 'error' | 'missing';

/** Outlook-Abgleich eines Workspaces (Verwaltung). */
export type OutlookWorkspaceDto = {
  enabled: boolean;
  connection: { tenantId: string; since: string; by: string | null } | null;
  people: {
    id: string;
    name: string;
    email: string;
    status: OutlookPersonStatus;
    lastSyncAt: string | null;
    error: string | null;
  }[];
};

/** Eigener Outlook-Abgleich. */
export type OutlookMeDto = {
  enabled: boolean;
  mailbox: {
    address: string;
    paused: boolean;
    lastSyncAt: string | null;
    error: string | null;
  } | null;
};
