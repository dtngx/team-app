import type {
  Choice,
  OptionColor,
  FieldOptions,
  FieldType,
  ModuleKey,
  ViewConfig,
  ViewType,
} from '@team-app/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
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

const choice = (id: string, name: string, color: OptionColor): Choice => ({ id, name, color });

export const MODULES: Record<
  ModuleKey,
  { title: string; fields: FixedField[]; views: FixedView[] }
> = {
  projekte: {
    title: 'Projekte',
    fields: [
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
        sortKey: '',
        hiddenKeys: ['mobil', 'adresse', 'website'],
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
        hiddenKeys: ['prioritaet', 'oberaufgabe'],
        topLevel: true,
      },
    ],
  },
};

/** Gegenfelder, die in einem anderen Modul entstehen, dort in Ansichten ausblenden. */
const HIDE_REVERSE = new Set(['aufgaben']);

const emptyConfig: ViewConfig = {
  filters: [],
  sorts: [],
  groupBy: null,
  hidden: [],
  order: [],
  widths: {},
};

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
  if (existing) return existing;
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
          sorts: v.sortKey
            ? [{ fieldId: ids.get(v.sortKey)!, dir: 'asc' }]
            : [{ fieldId: ids.get('name')!, dir: 'asc' }],
          hidden: (v.hiddenKeys ?? []).map((k) => ids.get(k)!).filter(Boolean),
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
