import {
  defaultViewConfig,
  type Choice,
  type OptionColor,
  type FieldOptions,
  type FieldType,
  type ModuleKey,
  type ViewConfig,
  type ViewType,
} from '@team-app/shared';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FieldDto } from '@team-app/shared';
import type { Db } from '../db/client.js';
import { dbField, dbView, page } from '../db/schema.js';
import { newId } from './ids.js';

/**
 * Feste Module: je Workspace eine Datenbank mit festen Feldern (nicht löschbar)
 * und beliebigen freien Feldern. Angelegt beim ersten Öffnen.
 */

type FixedField = {
  key: string;
  name: string;
  type: FieldType;
  options?: FieldOptions;
  /** Relation: Ziel-Modul (oder dasselbe) und Gegenfeld dort. */
  relation?: { target: ModuleKey; reverseKey: string; reverseName: string };
  /** In allen Ansichten ausgeblendet (z. B. automatisch gepflegte Felder). */
  hidden?: boolean;
};
type FixedView = {
  name: string;
  type: ViewType;
  config?: Partial<ViewConfig>;
  groupByKey?: string;
  sortKey?: string;
  hiddenKeys?: string[];
  /** Nur Einträge ohne übergeordneten Eintrag (Unteraufgaben ausblenden). */
  topLevel?: boolean;
};

/** Aufgaben gruppiert nach Kalenderwoche (wird bestehenden Aufgaben-Modulen nachgereicht). */
const WEEK_VIEW: FixedView = {
  name: 'Nach Kalenderwoche',
  type: 'table',
  groupByKey: 'kw',
  sortKey: 'faellig',
  hiddenKeys: ['oberaufgabe', 'kw'],
};

const choice = (id: string, name: string, color: OptionColor): Choice => ({ id, name, color });

export const MODULES: Record<
  ModuleKey,
  { title: string; fields: FixedField[]; views: FixedView[] }
> = {
  projekte: {
    title: 'Projekte',
    fields: [
      { key: 'hauptbild', name: 'Hauptbild', type: 'image' },
      { key: 'nummer', name: 'Projektnummer', type: 'text' },
      {
        key: 'status',
        name: 'Status',
        type: 'select',
        options: {
          choices: [
            choice('akquise', 'Akquise', 'lila'),
            choice('laufend', 'Laufend', 'blau'),
            choice('pausiert', 'Pausiert', 'gelb'),
            choice('abgeschlossen', 'Abgeschlossen', 'gruen'),
            choice('verloren', 'Nicht beauftragt', 'grau'),
          ],
        },
      },
      {
        key: 'phasen',
        name: 'Leistungsphasen',
        type: 'multiSelect',
        options: {
          choices: Array.from({ length: 9 }, (_, i) => choice(`lp${i + 1}`, `LP ${i + 1}`, 'grau')),
        },
      },
      {
        key: 'bauherr',
        name: 'Bauherr',
        type: 'relation',
        relation: { target: 'kontakte', reverseKey: 'projekte', reverseName: 'Projekte' },
      },
      { key: 'leitung', name: 'Projektleitung', type: 'person' },
      { key: 'team', name: 'Team', type: 'person' },
      { key: 'ort', name: 'Ort', type: 'text' },
      { key: 'beginn', name: 'Beginn', type: 'date' },
      { key: 'ende', name: 'Ende', type: 'date' },
      { key: 'honorar', name: 'Honorar', type: 'number', options: { format: 'euro', decimals: 0 } },
    ],
    views: [
      { name: 'Alle Projekte', type: 'table', sortKey: 'nummer', hiddenKeys: ['team', 'ende'] },
      {
        name: 'Nach Status',
        type: 'board',
        groupByKey: 'status',
        hiddenKeys: ['phasen', 'bauherr', 'team', 'ort', 'beginn', 'ende', 'honorar'],
      },
    ],
  },
  kontakte: {
    title: 'Kontakte',
    fields: [
      { key: 'bild', name: 'Bild', type: 'image' },
      { key: 'vorname', name: 'Vorname', type: 'text' },
      { key: 'nachname', name: 'Nachname', type: 'text' },
      {
        key: 'art',
        name: 'Art',
        type: 'select',
        options: {
          choices: [choice('person', 'Person', 'blau'), choice('firma', 'Firma', 'braun')],
        },
      },
      {
        key: 'kategorie',
        name: 'Kategorie',
        type: 'multiSelect',
        options: {
          choices: [
            choice('bauherr', 'Bauherr', 'blau'),
            choice('fachplaner', 'Fachplaner', 'lila'),
            choice('behoerde', 'Behörde', 'grau'),
            choice('ausfuehrend', 'Ausführende Firma', 'orange'),
            choice('lieferant', 'Lieferant', 'braun'),
            choice('sonstige', 'Sonstige', 'grau'),
          ],
        },
      },
      { key: 'firma', name: 'Firma', type: 'text' },
      { key: 'funktion', name: 'Funktion', type: 'text' },
      { key: 'email', name: 'E-Mail', type: 'email' },
      { key: 'telefon', name: 'Telefon', type: 'phone' },
      { key: 'mobil', name: 'Mobil', type: 'phone' },
      { key: 'adresse', name: 'Adresse', type: 'text' },
      { key: 'website', name: 'Website', type: 'url' },
    ],
    views: [
      {
        name: 'Alle Kontakte',
        type: 'table',
        sortKey: 'nachname',
        // Name entsteht aus Vor-/Nachname bzw. Firma und bleibt im Hintergrund.
        hiddenKeys: ['name', 'mobil', 'adresse', 'website'],
      },
    ],
  },
  aufgaben: {
    title: 'Aufgaben',
    fields: [
      {
        key: 'status',
        name: 'Status',
        type: 'select',
        options: {
          choices: [
            choice('offen', 'Offen', 'grau'),
            choice('arbeit', 'In Arbeit', 'blau'),
            choice('wartet', 'Wartet', 'gelb'),
            choice('erledigt', 'Erledigt', 'gruen'),
          ],
        },
      },
      { key: 'zustaendig', name: 'Zuständig', type: 'person' },
      { key: 'kw', name: 'Kalenderwoche', type: 'week' },
      { key: 'faellig', name: 'Fällig', type: 'date' },
      {
        key: 'prioritaet',
        name: 'Priorität',
        type: 'select',
        options: {
          choices: [
            choice('hoch', 'Hoch', 'rot'),
            choice('mittel', 'Mittel', 'orange'),
            choice('niedrig', 'Niedrig', 'grau'),
          ],
        },
      },
      // Wo die Aufgabe herkommt (z. B. Seite oder Canvas mit der @Erwähnung).
      { key: 'quelle', name: 'Quelle', type: 'mention' },
      {
        key: 'projekt',
        name: 'Projekt',
        type: 'relation',
        relation: { target: 'projekte', reverseKey: 'aufgaben', reverseName: 'Aufgaben' },
      },
      {
        key: 'oberaufgabe',
        name: 'Übergeordnet',
        type: 'relation',
        relation: { target: 'aufgaben', reverseKey: 'unteraufgaben', reverseName: 'Unteraufgaben' },
      },
      // Automatisch gepflegt: Zeitpunkt beim Erledigen, erste geplante Woche.
      {
        key: 'erledigtAm',
        name: 'Erledigt am',
        type: 'date',
        options: { time: true },
        hidden: true,
      },
      { key: 'geplantKw', name: 'Ursprünglich geplant', type: 'week', hidden: true },
    ],
    views: [
      {
        name: 'Alle Aufgaben',
        type: 'table',
        sortKey: 'faellig',
        hiddenKeys: ['oberaufgabe'],
        topLevel: true,
      },
      {
        name: 'Nach Status',
        type: 'board',
        groupByKey: 'status',
        hiddenKeys: ['prioritaet', 'oberaufgabe', 'quelle'],
        topLevel: true,
      },
      WEEK_VIEW,
    ],
  },
};

/** Gegenfelder, die in einem anderen Modul entstehen, dort in Ansichten ausblenden. */
const HIDE_REVERSE = new Set(['aufgaben']);

const emptyConfig: ViewConfig = defaultViewConfig();

async function find(db: Db, workspaceId: string, module: ModuleKey) {
  const [row] = await db
    .select({ id: page.id })
    .from(page)
    .where(and(eq(page.workspaceId, workspaceId), eq(page.module, module), isNull(page.deletedAt)));
  return row?.id;
}

/** Datenbank eines Moduls holen oder anlegen. */
export async function ensureModule(
  db: Db,
  workspaceId: string,
  module: ModuleKey,
): Promise<string> {
  const existing = await find(db, workspaceId, module);
  if (existing) {
    await upgradeModule(db, existing, module);
    return existing;
  }
  const def = MODULES[module];
  // Zielmodule der Relationen zuerst (z. B. Kontakte vor Projekten).
  const targets = new Map<ModuleKey, string>();
  for (const f of def.fields) {
    const target = f.relation?.target;
    if (target && target !== module && !targets.has(target)) {
      targets.set(target, await ensureModule(db, workspaceId, target));
    }
  }
  const id = newId();
  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(page)
        .values({ id, workspaceId, kind: 'database', module, title: def.title, position: 0 });
      const ids = new Map<string, string>();
      const fields: FixedField[] = [{ key: 'name', name: 'Name', type: 'title' }, ...def.fields];
      for (const f of fields) ids.set(f.key, newId());
      // Gegenfelder im selben Modul (z. B. Unteraufgaben) kommen ans Ende.
      let position = 0;
      for (const f of fields) {
        const fieldId = ids.get(f.key)!;
        let options: FieldOptions = f.options ?? {};
        if (f.relation) {
          const target = f.relation.target === module ? id : targets.get(f.relation.target)!;
          const reverseId = newId();
          options = { databaseId: target, reverseFieldId: reverseId };
          const [last] = await tx
            .select({ max: sql<number | null>`max(${dbField.position})` })
            .from(dbField)
            .where(eq(dbField.databaseId, target));
          await tx.insert(dbField).values({
            id: reverseId,
            databaseId: target,
            name: f.relation.reverseName,
            type: 'relation',
            key: f.relation.reverseKey,
            options: { databaseId: id, reverseFieldId: fieldId },
            // Im selben Modul direkt nach dem Namen (Fortschritt der Unteraufgaben).
            position: target === id ? 1 : (last?.max ?? 0) + 1,
          });
          if (target !== id && HIDE_REVERSE.has(f.relation.reverseKey)) {
            await tx.execute(sql`
              update db_view set config = jsonb_set(config, '{hidden}',
                coalesce(config->'hidden', '[]'::jsonb) || jsonb_build_array(${reverseId}::text))
              where database_id = ${target}`);
          }
        }
        await tx.insert(dbField).values({
          id: fieldId,
          databaseId: id,
          name: f.name,
          type: f.type,
          key: f.key,
          options,
          // Platz 1 bleibt für ein Gegenfeld im selben Modul.
          position: position === 0 ? position++ : ++position,
        });
      }
      for (const [i, v] of def.views.entries()) {
        const config: ViewConfig = {
          ...emptyConfig,
          ...v.config,
          groupBy: v.groupByKey ? (ids.get(v.groupByKey) ?? null) : null,
          // Danach immer nach Name (z. B. Firmen ohne Nachname).
          sorts: [
            ...(v.sortKey ? [{ fieldId: ids.get(v.sortKey)!, dir: 'asc' as const }] : []),
            { fieldId: ids.get('name')!, dir: 'asc' as const },
          ],
          hidden: [...(v.hiddenKeys ?? []), ...def.fields.filter((f) => f.hidden).map((f) => f.key)]
            .map((k) => ids.get(k)!)
            .filter(Boolean),
          filters: v.topLevel
            ? [{ fieldId: ids.get('oberaufgabe')!, op: 'leer', value: null }]
            : [],
        };
        await tx
          .insert(dbView)
          .values({ id: newId(), databaseId: id, name: v.name, type: v.type, config, position: i });
      }
    });
  } catch (e) {
    // Gleichzeitig angelegt: die vorhandene nehmen.
    const again = await find(db, workspaceId, module);
    if (again) return again;
    throw e;
  }
  return id;
}

/* --------------------- Nachträglich ergänzte feste Felder --------------------- */

const upgraded = new Set<string>();

/** Alle Modul-Datenbanken nachziehen (beim Start). */
export async function upgradeModules(db: Db) {
  const rows = await db
    .select({ id: page.id, module: page.module })
    .from(page)
    .where(and(eq(page.kind, 'database'), isNotNull(page.module)));
  for (const r of rows) {
    if (r.module && r.module in MODULES) await upgradeModule(db, r.id, r.module as ModuleKey);
  }
}

/**
 * Feste Felder, die nach dem Anlegen eines Moduls dazugekommen sind (z. B. Vor- und
 * Nachname bei Kontakten), in bestehenden Datenbanken ergänzen. Neue Felder kommen
 * hinter ihren Vorgänger, in Ansichten mit eigener Reihenfolge ebenso.
 */
async function upgradeModule(db: Db, id: string, module: ModuleKey) {
  if (upgraded.has(id)) return;
  const def = MODULES[module];
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
    const existing = await tx
      .select({ id: dbField.id, key: dbField.key, position: dbField.position })
      .from(dbField)
      .where(eq(dbField.databaseId, id));
    const byKey = new Map(existing.filter((f) => f.key).map((f) => [f.key!, f]));
    const added: { key: string; id: string; after: string | undefined; hidden?: boolean }[] = [];
    let prevKey = 'name';
    for (const f of def.fields) {
      if (byKey.has(f.key)) {
        prevKey = f.key;
        continue;
      }
      // Relationen brauchen ein Gegenfeld; die gibt es nur beim Anlegen.
      if (f.relation) continue;
      const prevPos = byKey.get(prevKey)?.position ?? 0;
      const later = existing.map((x) => x.position).filter((p) => p > prevPos);
      const position = later.length ? (prevPos + Math.min(...later)) / 2 : prevPos + 1;
      const row = { id: newId(), key: f.key, position };
      await tx.insert(dbField).values({
        id: row.id,
        databaseId: id,
        name: f.name,
        type: f.type,
        key: f.key,
        options: f.options ?? {},
        position,
      });
      existing.push(row);
      byKey.set(f.key, row);
      added.push({ key: f.key, id: row.id, after: byKey.get(prevKey)?.id, hidden: f.hidden });
      prevKey = f.key;
    }
    if (added.length) {
      const views = await tx
        .select({ id: dbView.id, config: dbView.config })
        .from(dbView)
        .where(eq(dbView.databaseId, id));
      const hide = added.filter((a) => a.hidden).map((a) => a.id);
      for (const v of views) {
        const config = v.config as ViewConfig;
        if (!config.order?.length && !hide.length) continue;
        const order = [...(config.order ?? [])];
        if (order.length) {
          for (const a of added) order.splice(a.after ? order.indexOf(a.after) + 1 : 0, 0, a.id);
        }
        const hidden = [...new Set([...(config.hidden ?? []), ...hide])];
        await tx
          .update(dbView)
          .set({ config: { ...config, order, hidden } })
          .where(eq(dbView.id, v.id));
      }
    }
    // Aufgaben: Ansicht nach Kalenderwoche nachreichen, wenn die KW neu dazukam.
    if (module === 'aufgaben' && added.some((a) => a.key === 'kw')) {
      const keyId = (k: string) => byKey.get(k)?.id;
      const [last] = await tx
        .select({ max: sql<number | null>`max(${dbView.position})` })
        .from(dbView)
        .where(eq(dbView.databaseId, id));
      const config: ViewConfig = {
        ...emptyConfig,
        groupBy: keyId('kw') ?? null,
        sorts: [keyId('faellig'), keyId('name')]
          .filter((x): x is string => Boolean(x))
          .map((fieldId) => ({ fieldId, dir: 'asc' as const })),
        hidden: [...(WEEK_VIEW.hiddenKeys ?? []), 'erledigtAm', 'geplantKw']
          .map(keyId)
          .filter((x): x is string => Boolean(x)),
      };
      await tx.insert(dbView).values({
        id: newId(),
        databaseId: id,
        name: WEEK_VIEW.name,
        type: WEEK_VIEW.type,
        config,
        position: (last?.max ?? 0) + 1,
      });
    }
    if (module === 'kontakte' && added.some((a) => a.key === 'vorname')) {
      await splitContactNames(tx as unknown as Db, id, byKey);
    }
  });
  upgraded.add(id);
}

/**
 * Bestehende Kontakte: Name einer Person in Vor- und Nachname aufteilen (letztes Wort
 * = Nachname), bei Firmen den Namen ins Feld Firma übernehmen, wenn es leer ist.
 * Der Name selbst bleibt unverändert.
 */
async function splitContactNames(db: Db, id: string, byKey: Map<string, { id: string }>) {
  const f = (k: string) => byKey.get(k)?.id;
  const [art, vorname, nachname, firma] = ['art', 'vorname', 'nachname', 'firma'].map(f);
  if (!art || !vorname || !nachname || !firma) return;
  const rows = await db
    .select({ id: page.id, title: page.title, props: page.props })
    .from(page)
    .where(and(eq(page.parentId, id), eq(page.kind, 'row')));
  for (const r of rows) {
    const props = (r.props ?? {}) as Record<string, unknown>;
    const title = r.title.trim();
    if (!title || props[vorname] || props[nachname]) continue;
    const set: Record<string, string> = {};
    if (props[art] === 'person') {
      const words = title.split(/\s+/);
      const last = words.pop()!;
      if (words.length) set[vorname] = words.join(' ');
      set[nachname] = last;
    } else if (props[art] === 'firma' && !props[firma]) {
      set[firma] = title;
    } else continue;
    await db
      .update(page)
      .set({ props: sql`${page.props} || ${JSON.stringify(set)}::jsonb` })
      .where(eq(page.id, r.id));
  }
}

/** Rechtsformen und Ämter: so benannte Kontakte sind Firmen bzw. Stellen, keine Personen. */
const FIRM_WORDS =
  /(^|\s)(gmbh|mbh|ag|kg|ohg|gbr|ug|se|e\.\s?v\.?|co\.?|kgaa|partg|partgmbb|ltd\.?|inc\.?|stadt|gemeinde|landkreis|architekten|ingenieure|planung|bau)(\s|$|[.,&])|(amt|ämter|ministerium|verwaltung|werke|gesellschaft|genossenschaft|bank|kasse|büro|buero)(\s|$|[.,&])/i;

/**
 * Kontakte, neu nur mit Namen angelegt (z. B. aus einem Verknüpfungsfeld): Person in
 * Vor- und Nachname aufteilen (letztes Wort = Nachname), Firmen und Ämter ins Feld
 * Firma. Ändert nichts, wenn eines der Felder schon einen Wert hat.
 */
export function contactFromTitle(
  fields: FieldDto[],
  title: string,
  set: Record<string, unknown>,
): void {
  const idOf = (k: string) => fields.find((x) => x.locked && x.key === k)?.id;
  const [art, vorname, nachname, firma] = ['art', 'vorname', 'nachname', 'firma'].map(idOf);
  const name = title.trim().replace(/\s+/g, ' ');
  if (!name || !vorname || !nachname || !firma) return;
  if (set[vorname] || set[nachname] || set[firma]) return;
  if (FIRM_WORDS.test(name)) {
    set[firma] = name;
    if (art && !set[art]) set[art] = 'firma';
    return;
  }
  const words = name.split(' ');
  const last = words.pop()!;
  if (words.length) set[vorname] = words.join(' ');
  set[nachname] = last;
  if (art && !set[art]) set[art] = 'person';
}

/**
 * Kontakte: Anzeigename aus Vor- und Nachname, ohne beide die Firma. null, wenn die
 * Datenbank keine Felder Vor-/Nachname hat.
 */
export function contactName(fields: FieldDto[], props: Record<string, unknown>): string | null {
  const idOf = (k: string) => fields.find((x) => x.locked && x.key === k)?.id;
  const v = idOf('vorname');
  const n = idOf('nachname');
  if (!v || !n) return null;
  const str = (fid: string | undefined) => {
    const x = fid ? props[fid] : undefined;
    return typeof x === 'string' ? x.trim() : '';
  };
  return [str(v), str(n)].filter(Boolean).join(' ') || str(idOf('firma'));
}
