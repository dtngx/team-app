import { z } from 'zod';
import type { PageAccessLevel } from './index';
import { mentionPattern, type MentionRef } from './mentions';
import { formatWeek } from './weeks';

/* Datenbanken: Felder, Einträge, Ansichten. Begriffe für Server und Oberfläche. */

export const fieldTypes = [
  'title',
  'text',
  'number',
  'date',
  'dateRange',
  /** Kalenderwoche, gespeichert als „2026-W50“. */
  'week',
  'select',
  'multiSelect',
  'person',
  'mention',
  'checkbox',
  'url',
  'email',
  'phone',
  'image',
  'relation',
  'rollup',
  'formula',
  'createdTime',
  'createdBy',
  'updatedTime',
  'updatedBy',
] as const;
export type FieldType = (typeof fieldTypes)[number];

/** Felder, deren Wert die App berechnet (nicht direkt bearbeitbar). */
export const computedTypes: FieldType[] = [
  'rollup',
  'formula',
  'createdTime',
  'createdBy',
  'updatedTime',
  'updatedBy',
];

export const optionColors = [
  'grau',
  'braun',
  'orange',
  'gelb',
  'gruen',
  'blau',
  'lila',
  'rosa',
  'rot',
] as const;
export type OptionColor = (typeof optionColors)[number];

export const rollupFns = [
  'anzahl',
  'summe',
  'mittelwert',
  'min',
  'max',
  'liste',
  'frueheste',
  'spaeteste',
] as const;
export type RollupFn = (typeof rollupFns)[number];

export const numberFormats = ['zahl', 'euro', 'prozent', 'stunden'] as const;
export type NumberFormat = (typeof numberFormats)[number];

const choice = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  color: z.enum(optionColors),
});
export type Choice = z.infer<typeof choice>;

export const fieldOptions = z
  .object({
    format: z.enum(numberFormats).optional(),
    decimals: z.number().int().min(0).max(6).optional(),
    time: z.boolean().optional(),
    choices: z.array(choice).max(200).optional(),
    databaseId: z.string().optional(),
    reverseFieldId: z.string().nullable().optional(),
    relationFieldId: z.string().optional(),
    targetFieldId: z.string().optional(),
    fn: z.enum(rollupFns).optional(),
    expr: z.string().max(4000).optional(),
  })
  .strict();
export type FieldOptions = z.infer<typeof fieldOptions>;

const fieldName = z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(80);

export const createFieldInput = z.object({
  name: fieldName,
  type: z.enum(fieldTypes).refine((t) => t !== 'title', 'Titel gibt es nur einmal.'),
  options: fieldOptions.default({}),
  /** Nur Relation: Gegenfeld in der Zieldatenbank anlegen (beidseitig). */
  twoWay: z.boolean().default(true),
});
export const updateFieldInput = z.object({
  name: fieldName.optional(),
  options: fieldOptions.optional(),
  position: z.number().finite().optional(),
});

/** Werte, wie die Oberfläche sie schickt. null leert ein Feld. */
export const cellInput = z.union([
  z.string().max(10_000),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(100)).max(500),
  z.null(),
]);
export const createRowInput = z.object({
  title: z.string().max(200).default(''),
  values: z.record(z.string(), cellInput).default({}),
  position: z.number().finite().optional(),
  /** Entwurf: wird verworfen, wenn der Eintrag ohne jede Bearbeitung wieder verlassen wird. */
  draft: z.boolean().default(false),
});
const taskId = z.string().min(1).max(64);
/**
 * Neue Aufgabe von überall (Aufgaben-Fenster, Checkliste, Eingang, @Erwähnung):
 * Name, Beschreibung, Status, Priorität, Zuständige, Fälligkeit, KW, Projekt, Oberaufgabe, Quelle.
 */
export const createTaskInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).optional(),
  assigneeIds: z.array(taskId).max(50).optional(),
  /** Ältere Form: eine Person. */
  assigneeId: taskId.nullable().optional(),
  status: z.string().min(1).max(64).optional(),
  prio: z.string().min(1).max(64).nullable().optional(),
  due: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  kw: z
    .string()
    .regex(/^\d{4}-W\d{2}$/)
    .nullable()
    .optional(),
  projectId: taskId.nullable().optional(),
  parentId: taskId.nullable().optional(),
  sourceId: taskId.nullable().optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskInput>;
/** @deprecated Name aus der ersten Fassung (Aufgabe aus @Erwähnung). */
export const taskFromMentionInput = createTaskInput;
export type TaskFromMentionInput = CreateTaskInput;
/** Stand von Aufgaben, z. B. für Checklistenpunkte, die zu Aufgaben wurden. */
export type TaskStateDto = {
  id: string;
  title: string;
  done: boolean;
  workspaceId: string;
  people: { id: string; name: string }[];
  due: string | null;
  prio: string | null;
};
export const updateRowInput = z.object({
  title: z.string().max(200).optional(),
  icon: z.string().max(16).nullable().optional(),
  values: z.record(z.string(), cellInput).optional(),
  position: z.number().finite().optional(),
});

/* ------------------------------ Ansichten ------------------------------ */

export const viewTypes = ['table', 'board', 'timeline'] as const;
export type ViewType = (typeof viewTypes)[number];

export const filterOps = [
  'enthaelt',
  'enthaeltNicht',
  'ist',
  'istNicht',
  'leer',
  'nichtLeer',
  'groesser',
  'kleiner',
  'vor',
  'nach',
  'angehakt',
  'nichtAngehakt',
] as const;
export type FilterOp = (typeof filterOps)[number];

/** Maßstab der Zeitleiste: Tage einer Woche, eines Monats oder Wochen eines Quartals. */
export const timelineScales = ['woche', 'monat', 'quartal'] as const;
export type TimelineScale = (typeof timelineScales)[number];

const viewConfig = z.object({
  filters: z
    .array(
      z.object({
        fieldId: z.string(),
        op: z.enum(filterOps),
        value: z.union([z.string(), z.number(), z.boolean(), z.null()]).default(null),
      }),
    )
    .max(20)
    .default([]),
  sorts: z
    .array(z.object({ fieldId: z.string(), dir: z.enum(['asc', 'desc']) }))
    .max(5)
    .default([]),
  /** Tabelle: optional gruppieren; Board: Spalten nach diesem Feld. */
  groupBy: z.string().nullable().default(null),
  hidden: z.array(z.string()).default([]),
  order: z.array(z.string()).default([]),
  widths: z.record(z.string(), z.number().min(60).max(800)).default({}),
  /** Zeitleiste: Feld für Beginn (Datum oder Zeitraum), optional Feld für Ende. */
  dateField: z.string().nullable().default(null),
  endField: z.string().nullable().default(null),
  scale: z.enum(timelineScales).default('woche'),
});
export type ViewConfig = z.infer<typeof viewConfig>;

export const defaultViewConfig = (): ViewConfig => viewConfig.parse({});
/** Gespeicherte Einstellungen einer Ansicht mit Standardwerten ergänzen. */
export const parseViewConfig = (raw: unknown): ViewConfig => {
  const r = viewConfig.safeParse(raw ?? {});
  return r.success ? r.data : defaultViewConfig();
};

export const createViewInput = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(viewTypes),
  config: viewConfig.default(defaultViewConfig),
});
export const updateViewInput = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  config: viewConfig.optional(),
  position: z.number().finite().optional(),
});

/* ------------------------------ Antworten ------------------------------ */

export type FieldDto = {
  id: string;
  name: string;
  type: FieldType;
  options: FieldOptions;
  position: number;
  /** Festes Feld eines Moduls: nicht löschbar. */
  locked?: boolean;
  /** Schlüssel des festen Felds (z. B. „status“). */
  key?: string;
};

/** Feste Module: je Workspace eine Datenbank mit festen und freien Feldern. */
export const moduleKeys = ['projekte', 'kontakte', 'aufgaben'] as const;
export type ModuleKey = (typeof moduleKeys)[number];
export type ViewDto = {
  id: string;
  name: string;
  type: ViewType;
  config: ViewConfig;
  position: number;
};

/** Berechneter Zellwert für die Anzeige. */
export type CellDto =
  /** m: aufgelöste @Erwähnungen im Text (Schlüssel wie im Text, z. B. „p:abc“). */
  | { t: 'text'; v: string; m?: Record<string, MentionRef> }
  | { t: 'number'; v: number }
  | { t: 'bool'; v: boolean }
  /** end: Ende bei Zeiträumen. */
  | { t: 'date'; v: string; end?: string }
  /** Kalenderwoche „2026-W50“. */
  | { t: 'week'; v: string }
  | { t: 'select'; v: string[] }
  /** done: Aufgabe erledigt (nur bei Verknüpfungen auf Aufgaben). */
  | { t: 'refs'; v: { id: string; name: string; done?: boolean }[] }
  /** Erwähnungen: Personen und Seiten/Einträge gemischt. */
  | { t: 'mentions'; v: MentionRef[] }
  | { t: 'list'; v: string[] }
  /** Bild: ID der Datei (Abruf über /api/files/ID). */
  | { t: 'image'; v: string }
  | { t: 'error'; v: string }
  /** Verknüpfte Einträge vorhanden, aber ohne Leserecht auf die Zieldatenbank. */
  | { t: 'locked' }
  | { t: 'empty' };

export type RowDto = {
  id: string;
  title: string;
  icon: string | null;
  position: number;
  cells: Record<string, CellDto>;
};

export type DatabaseDto = {
  id: string;
  workspaceId: string;
  /** Festes Modul (Projekte, Kontakte, Aufgaben) oder null. */
  module: string | null;
  /** Recht an der Datenbank; 'none', wenn nur einzelne Einträge geteilt sind. */
  level: PageAccessLevel;
  title: string;
  fields: FieldDto[];
  views: ViewDto[];
  rows: RowDto[];
  /** Titel der Zieldatenbanken von Relationen. */
  databases: Record<
    string,
    { title: string; fields: { id: string; name: string; type: FieldType }[] }
  >;
};

/** Modul eines anderen Workspaces, das hierher geteilt ist (ganz oder einzelne Einträge). */
export type SharedModuleDto = {
  databaseId: string;
  workspaceId: string;
  workspaceName: string;
  level: PageAccessLevel;
  /** Sichtbare Einträge. */
  count: number;
};

export type RefOptionDto = { id: string; name: string; detail?: string };

/* ------------------------------ Hilfen ------------------------------ */

/** Zahl deutsch formatieren. */
export function formatNumber(v: number, format: NumberFormat = 'zahl', decimals?: number) {
  const d = decimals ?? (format === 'euro' ? 2 : undefined);
  const opts: Intl.NumberFormatOptions = {
    minimumFractionDigits: d,
    maximumFractionDigits: d ?? 10,
  };
  if (format === 'euro')
    return v.toLocaleString('de-DE', { ...opts, style: 'currency', currency: 'EUR' });
  if (format === 'prozent') return `${(v * 100).toLocaleString('de-DE', opts)} %`;
  if (format === 'stunden') return `${v.toLocaleString('de-DE', opts)} h`;
  return v.toLocaleString('de-DE', opts);
}

/** Datumswert (YYYY-MM-DD oder mit Uhrzeit) deutsch anzeigen. */
export function formatDate(v: string) {
  const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) return v;
  return v.length === 10
    ? d.toLocaleDateString('de-DE', {
        timeZone: 'UTC',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : d.toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

/** Text einer Zelle (für Suche, Filter „enthält“, Export). */
export function cellText(c: CellDto | undefined): string {
  if (!c) return '';
  switch (c.t) {
    case 'text':
      return c.m ? mentionsToText(c.v, c.m) : c.v;
    case 'error':
      return c.v;
    case 'number':
      return String(c.v);
    case 'bool':
      return c.v ? 'ja' : '';
    case 'date':
      return c.end ? `${formatDate(c.v)} – ${formatDate(c.end)}` : formatDate(c.v);
    case 'week':
      return formatWeek(c.v);
    case 'select':
    case 'list':
      return c.v.join(', ');
    case 'refs':
    case 'mentions':
      return c.v.map((r) => r.name).join(', ');
    default:
      return '';
  }
}

/** „@[id]“ und „@[p:id]“ durch die Namen ersetzen. */
export function mentionsToText(text: string, refs: Record<string, MentionRef>) {
  return text.replace(mentionPattern, (all, key: string) => {
    const r = refs[key];
    return r ? `@${r.name}` : all;
  });
}
