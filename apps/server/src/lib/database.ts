import {
  defaultViewConfig,
  evaluateFormula,
  FormulaError,
  formulaText,
  formatWeek,
  isWeek,
  parseFormula,
  type CellDto,
  type FieldDto,
  type FieldOptions,
  type FieldType,
  type FormulaAst,
  type FormulaValue,
  type MentionRef,
  mentionKeys,
  mentionsToText,
} from '@team-app/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { dbField, dbView, page, user } from '../db/schema.js';
import { HttpError } from './access.js';
import { newId } from './ids.js';

/* ------------------------------------------------------------------ */
/* Laden                                                              */
/* ------------------------------------------------------------------ */

export type RowRecord = {
  id: string;
  title: string;
  icon: string | null;
  position: number;
  props: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  createdById: string | null;
  updatedById: string | null;
};

export type DbData = { id: string; title: string; fields: FieldDto[]; rows: RowRecord[] };

/** Neue Datenbank: Namensfeld und Tabellenansicht. */
export async function setupDatabase(db: Db, databaseId: string) {
  await db
    .insert(dbField)
    .values({ id: newId(), databaseId, name: 'Name', type: 'title', position: 0 });
  await db.insert(dbView).values({
    id: newId(),
    databaseId,
    name: 'Tabelle',
    type: 'table',
    config: defaultViewConfig(),
    position: 0,
  });
}

export async function loadFields(db: Db, databaseId: string): Promise<FieldDto[]> {
  const rows = await db
    .select()
    .from(dbField)
    .where(eq(dbField.databaseId, databaseId))
    .orderBy(asc(dbField.position), asc(dbField.createdAt));
  return rows.map((f) => ({
    id: f.id,
    name: f.name,
    type: f.type as FieldType,
    options: f.options as FieldOptions,
    position: f.position,
    ...(f.key ? { locked: true, key: f.key } : {}),
  }));
}

export async function loadRows(db: Db, databaseId: string): Promise<RowRecord[]> {
  return db
    .select({
      id: page.id,
      title: page.title,
      icon: page.icon,
      position: page.position,
      props: page.props,
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      createdById: page.createdById,
      updatedById: page.updatedById,
    })
    .from(page)
    .where(and(eq(page.parentId, databaseId), eq(page.kind, 'row'), isNull(page.deletedAt)))
    .orderBy(asc(page.position), asc(page.createdAt));
}

/**
 * Datenbank und alle über Relationen erreichbaren Datenbanken laden (bis Tiefe 2),
 * damit Rollups und Formeln über Relationen rechnen können.
 * `canRead` entscheidet, ob Inhalte einer Zieldatenbank sichtbar sind.
 */
export async function loadGraph(db: Db, rootId: string, canRead: (id: string) => Promise<boolean>) {
  const graph = new Map<string, DbData | null>();
  let frontier = [rootId];
  for (let depth = 0; depth < 3 && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (graph.has(id)) continue;
      if (id !== rootId && !(await canRead(id))) {
        graph.set(id, null);
        continue;
      }
      const [p] = await db
        .select({ title: page.title, kind: page.kind, deletedAt: page.deletedAt })
        .from(page)
        .where(eq(page.id, id));
      if (!p || p.kind !== 'database' || p.deletedAt) {
        graph.set(id, null);
        continue;
      }
      const fields = await loadFields(db, id);
      graph.set(id, { id, title: p.title, fields, rows: await loadRows(db, id) });
      for (const f of fields)
        if (f.type === 'relation' && f.options.databaseId) next.push(f.options.databaseId);
    }
    frontier = next;
  }
  return graph;
}

export async function loadUserNames(db: Db, graph: Map<string, DbData | null>) {
  const ids = new Set<string>();
  for (const d of graph.values()) {
    if (!d) continue;
    const personFields = d.fields.filter((f) => f.type === 'person').map((f) => f.id);
    for (const r of d.rows) {
      if (r.createdById) ids.add(r.createdById);
      if (r.updatedById) ids.add(r.updatedById);
      for (const fid of personFields) {
        const v = r.props[fid];
        if (Array.isArray(v)) v.forEach((x) => typeof x === 'string' && ids.add(x));
      }
    }
  }
  if (!ids.size) return new Map<string, string>();
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Alle Erwähnungen in Text- und Erwähnungsfeldern (zum Auflösen der Namen). */
export function collectMentionKeys(graph: Map<string, DbData | null>) {
  const keys = new Set<string>();
  for (const d of graph.values()) {
    if (!d) continue;
    for (const f of d.fields) {
      if (f.type !== 'text' && f.type !== 'mention') continue;
      for (const r of d.rows) {
        const v = r.props[f.id];
        if (f.type === 'text' && typeof v === 'string' && v.includes('@['))
          mentionKeys(v).forEach((k) => keys.add(k));
        if (f.type === 'mention' && Array.isArray(v))
          v.forEach((k) => typeof k === 'string' && keys.add(k));
      }
    }
  }
  return keys;
}

/* ------------------------------------------------------------------ */
/* Berechnen                                                          */
/* ------------------------------------------------------------------ */

const DAY = 86_400_000;

function toFormula(c: CellDto, field: FieldDto): FormulaValue {
  switch (c.t) {
    case 'text':
      return c.m ? mentionsToText(c.v, c.m) : c.v;
    case 'number':
    case 'bool':
      return c.v;
    case 'date':
      return new Date(c.v.length === 10 ? `${c.v}T00:00:00Z` : c.v);
    case 'week':
      return formatWeek(c.v);
    case 'select': {
      const names = c.v.map((id) => field.options.choices?.find((o) => o.id === id)?.name ?? '');
      return field.type === 'select' ? (names[0] ?? null) : names;
    }
    case 'refs':
    case 'mentions':
      return c.v.map((r) => r.name);
    case 'list':
      return c.v;
    case 'error':
      throw new FormulaError(`Fehler in [${field.name}]`);
    default:
      return null;
  }
}

function fromFormula(v: FormulaValue): CellDto {
  if (v === null || v === '') return { t: 'empty' };
  if (typeof v === 'number') return { t: 'number', v };
  if (typeof v === 'boolean') return { t: 'bool', v };
  if (typeof v === 'string') return { t: 'text', v };
  if (v instanceof Date) {
    const midnight = v.getTime() % DAY === 0;
    return { t: 'date', v: midnight ? v.toISOString().slice(0, 10) : v.toISOString() };
  }
  return { t: 'list', v: v.map(formulaText).filter(Boolean) };
}

/** Rechnet alle Zellen einer Datenbank aus (Relationen, Rollups, Formeln). */
export function createComputer(
  graph: Map<string, DbData | null>,
  names: Map<string, string>,
  refs: Record<string, MentionRef> = {},
) {
  const memo = new Map<string, CellDto>();
  const visiting = new Set<string>();
  const asts = new Map<string, FormulaAst | Error>();
  const rowIndex = new Map<string, Map<string, RowRecord>>();
  const rowsOf = (dbId: string) => {
    let idx = rowIndex.get(dbId);
    if (!idx) {
      idx = new Map((graph.get(dbId)?.rows ?? []).map((r) => [r.id, r]));
      rowIndex.set(dbId, idx);
    }
    return idx;
  };

  const cell = (data: DbData, row: RowRecord, field: FieldDto): CellDto => {
    const key = `${row.id}:${field.id}`;
    const hit = memo.get(key);
    if (hit) return hit;
    if (visiting.has(key)) return { t: 'error', v: 'Zirkelbezug' };
    visiting.add(key);
    let out: CellDto;
    try {
      out = compute(data, row, field);
    } catch (e) {
      out = { t: 'error', v: e instanceof Error ? e.message : 'Fehler' };
    }
    visiting.delete(key);
    memo.set(key, out);
    return out;
  };

  const related = (row: RowRecord, field: FieldDto) => {
    const target = field.options.databaseId;
    const ids = row.props[field.id];
    if (!target || !Array.isArray(ids)) return [];
    const idx = rowsOf(target);
    return ids.flatMap((id) => {
      const r = typeof id === 'string' ? idx.get(id) : undefined;
      return r ? [r] : [];
    });
  };

  const compute = (data: DbData, row: RowRecord, field: FieldDto): CellDto => {
    const v = row.props[field.id];
    switch (field.type) {
      case 'title':
        return row.title ? { t: 'text', v: row.title } : { t: 'empty' };
      case 'text': {
        if (typeof v !== 'string' || !v) return { t: 'empty' };
        if (!v.includes('@[')) return { t: 'text', v };
        const m = Object.fromEntries(
          mentionKeys(v).flatMap((k) => (refs[k] ? [[k, refs[k]]] : [])),
        );
        return Object.keys(m).length ? { t: 'text', v, m } : { t: 'text', v };
      }
      case 'url':
      case 'email':
      case 'phone':
        return typeof v === 'string' && v ? { t: 'text', v } : { t: 'empty' };
      case 'image':
        return typeof v === 'string' && v ? { t: 'image', v } : { t: 'empty' };
      case 'dateRange': {
        if (typeof v !== 'string' || !v) return { t: 'empty' };
        const [start, end] = v.split('/');
        return end && end !== start ? { t: 'date', v: start!, end } : { t: 'date', v: start! };
      }
      case 'mention': {
        const keys = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
        const list = keys.flatMap((k) => (refs[k] ? [refs[k]] : []));
        return list.length ? { t: 'mentions', v: list } : { t: 'empty' };
      }
      case 'number':
        return typeof v === 'number' ? { t: 'number', v } : { t: 'empty' };
      case 'date':
        return typeof v === 'string' && v ? { t: 'date', v } : { t: 'empty' };
      case 'week':
        return isWeek(v) ? { t: 'week', v } : { t: 'empty' };
      case 'checkbox':
        return { t: 'bool', v: v === true };
      case 'select':
      case 'multiSelect': {
        const valid = new Set(field.options.choices?.map((c) => c.id));
        const ids = (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter(
          (x): x is string => typeof x === 'string' && valid.has(x),
        );
        return ids.length ? { t: 'select', v: ids } : { t: 'empty' };
      }
      case 'person': {
        const ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
        const refs = ids.map((id) => ({ id, name: names.get(id) ?? '–' }));
        return refs.length ? { t: 'refs', v: refs } : { t: 'empty' };
      }
      case 'relation': {
        if (field.options.databaseId && graph.get(field.options.databaseId) === null) {
          const linked = Array.isArray(v) && v.length > 0;
          return linked ? { t: 'locked' } : { t: 'empty' };
        }
        // Verknüpfte Aufgaben: erledigt oder nicht (für Fortschritt „2/5“).
        const target = graph.get(field.options.databaseId ?? '');
        const status = target?.fields.find((f) => f.key === 'status');
        const done = status?.options.choices?.some((c) => c.id === 'erledigt') ? status : null;
        const refs = related(row, field).map((r) => {
          const ref: { id: string; name: string; done?: boolean } = { id: r.id, name: r.title };
          if (done) {
            const sv = r.props[done.id];
            ref.done = sv === 'erledigt' || (Array.isArray(sv) && sv.includes('erledigt'));
          }
          return ref;
        });
        return refs.length ? { t: 'refs', v: refs } : { t: 'empty' };
      }
      case 'createdTime':
        return { t: 'date', v: row.createdAt.toISOString() };
      case 'updatedTime':
        return { t: 'date', v: row.updatedAt.toISOString() };
      case 'createdBy':
      case 'updatedBy': {
        const id = field.type === 'createdBy' ? row.createdById : row.updatedById;
        return id ? { t: 'refs', v: [{ id, name: names.get(id) ?? '–' }] } : { t: 'empty' };
      }
      case 'rollup':
        return rollup(data, row, field);
      case 'formula': {
        let ast = asts.get(field.id);
        if (!ast) {
          try {
            ast = parseFormula(field.options.expr ?? '');
          } catch (e) {
            ast = e instanceof Error ? e : new Error('Ungültige Formel');
          }
          asts.set(field.id, ast);
        }
        if (ast instanceof Error) return { t: 'error', v: ast.message };
        if (!(field.options.expr ?? '').trim()) return { t: 'empty' };
        const value = evaluateFormula(ast, (name) => {
          const f = data.fields.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (!f) throw new FormulaError(`Unbekanntes Feld [${name}]`);
          return toFormula(cell(data, row, f), f);
        });
        return fromFormula(value);
      }
    }
  };

  const rollup = (data: DbData, row: RowRecord, field: FieldDto): CellDto => {
    const rel = data.fields.find((f) => f.id === field.options.relationFieldId);
    if (!rel || rel.type !== 'relation') return { t: 'error', v: 'Relation fehlt' };
    const target = rel.options.databaseId ? graph.get(rel.options.databaseId) : null;
    if (!target) return { t: 'locked' };
    const rows = related(row, rel);
    const fn = field.options.fn ?? 'anzahl';
    if (fn === 'anzahl') return { t: 'number', v: rows.length };
    const tf = target.fields.find((f) => f.id === field.options.targetFieldId);
    if (!tf) return { t: 'error', v: 'Feld fehlt' };
    const values = rows.flatMap((r) => {
      const c = cell(target, r, tf);
      const fv = toFormula(c, tf);
      return Array.isArray(fv) ? fv : [fv];
    });
    const present = values.filter((x) => x !== null && x !== '');
    if (fn === 'liste') {
      const texts = present.map(formulaText).filter(Boolean);
      return texts.length ? { t: 'list', v: texts } : { t: 'empty' };
    }
    if (fn === 'frueheste' || fn === 'spaeteste') {
      const dates = present.filter((x): x is Date => x instanceof Date).map((d) => d.getTime());
      if (!dates.length) return { t: 'empty' };
      return fromFormula(new Date(fn === 'frueheste' ? Math.min(...dates) : Math.max(...dates)));
    }
    const nums = present
      .map((x) => (typeof x === 'number' ? x : typeof x === 'boolean' ? Number(x) : NaN))
      .filter((n) => !Number.isNaN(n));
    if (!nums.length) return fn === 'summe' ? { t: 'number', v: 0 } : { t: 'empty' };
    if (fn === 'summe') return { t: 'number', v: nums.reduce((a, b) => a + b, 0) };
    if (fn === 'mittelwert')
      return { t: 'number', v: nums.reduce((a, b) => a + b, 0) / nums.length };
    if (fn === 'min') return { t: 'number', v: Math.min(...nums) };
    return { t: 'number', v: Math.max(...nums) };
  };

  return { cell };
}

/* ------------------------------------------------------------------ */
/* Werte prüfen                                                       */
/* ------------------------------------------------------------------ */

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

const bad = (field: FieldDto, msg: string) =>
  new HttpError(400, 'invalid_value', `${field.name}: ${msg}`);

/**
 * Eingabe für ein Feld prüfen und in die gespeicherte Form bringen.
 * `undefined` = Wert entfernen.
 */
export function normalizeValue(field: FieldDto, input: unknown): unknown {
  if (input === null || input === '') return undefined;
  switch (field.type) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone': {
      if (typeof input !== 'string') throw bad(field, 'Text erwartet.');
      const s = input.trim();
      if (field.type === 'url' && s && !/^(https?:\/\/|mailto:)/i.test(s)) return `https://${s}`;
      if (field.type === 'email' && s && !/^[^\s@]+@[^\s@]+$/.test(s))
        throw bad(field, 'Keine gültige E-Mail-Adresse.');
      return s || undefined;
    }
    case 'number': {
      const n =
        typeof input === 'number'
          ? input
          : typeof input === 'string'
            ? Number(
                input
                  .trim()
                  .replace(/\s|€|%|h/g, '')
                  .replace(/\.(?=\d{3}(\D|$))/g, '')
                  .replace(',', '.'),
              )
            : NaN;
      if (!Number.isFinite(n)) throw bad(field, 'Zahl erwartet.');
      return n;
    }
    case 'date': {
      if (typeof input !== 'string' || !DATE.test(input)) {
        throw bad(field, 'Datum erwartet.');
      }
      return input;
    }
    case 'dateRange': {
      // „Beginn/Ende“; ein einzelnes Datum ist ein Zeitraum von einem Tag.
      const parts = typeof input === 'string' ? input.split('/') : [];
      if (!parts.length || parts.length > 2 || !parts.every((p) => DATE.test(p))) {
        throw bad(field, 'Zeitraum erwartet.');
      }
      const [a, b = a] = parts as [string, string?];
      const [start, end] = a! <= b! ? [a!, b!] : [b!, a!];
      return start === end ? start : `${start}/${end}`;
    }
    case 'week':
      if (!isWeek(input)) throw bad(field, 'Kalenderwoche erwartet.');
      return input;
    case 'image':
      if (typeof input !== 'string' || !/^[\w-]{1,64}$/.test(input))
        throw bad(field, 'Bild erwartet.');
      return input;
    case 'checkbox':
      if (typeof input !== 'boolean') throw bad(field, 'Ja/Nein erwartet.');
      return input || undefined;
    case 'select': {
      const id = Array.isArray(input) ? input[0] : input;
      if (typeof id !== 'string' || !field.options.choices?.some((c) => c.id === id)) {
        throw bad(field, 'Unbekannte Auswahl.');
      }
      return id;
    }
    case 'multiSelect': {
      const ids = Array.isArray(input) ? input : [input];
      const valid = new Set(field.options.choices?.map((c) => c.id));
      if (!ids.every((x) => typeof x === 'string' && valid.has(x)))
        throw bad(field, 'Unbekannte Auswahl.');
      return ids.length ? [...new Set(ids as string[])] : undefined;
    }
    case 'person':
    case 'relation':
    case 'mention': {
      const ids = Array.isArray(input) ? input : [input];
      if (!ids.every((x) => typeof x === 'string')) throw bad(field, 'Ungültige Auswahl.');
      return ids.length ? [...new Set(ids as string[])] : undefined;
    }
    default:
      throw bad(field, 'Wird berechnet und kann nicht geändert werden.');
  }
}
