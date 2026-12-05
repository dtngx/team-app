import type {
  Choice,
  OptionColor,
  FieldOptions,
  FieldType,
  ModuleKey,
  ViewConfig,
  ViewType,
} from '@team-app/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { dbField, dbView, page } from '../db/schema.js';
import { newId } from './ids.js';

/**
 * Feste Module: je Workspace eine Datenbank mit festen Feldern (nicht löschbar)
 * und beliebigen freien Feldern. Angelegt beim ersten Öffnen.
 */

type FixedField = { key: string; name: string; type: FieldType; options?: FieldOptions };
type FixedView = {
  name: string;
  type: ViewType;
  config?: Partial<ViewConfig>;
  groupByKey?: string;
  sortKey?: string;
  hiddenKeys?: string[];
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
      { key: 'bauherr', name: 'Bauherr', type: 'relation' },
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
};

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
  // Projekte verknüpfen Bauherren aus den Kontakten.
  const kontakte = module === 'projekte' ? await ensureModule(db, workspaceId, 'kontakte') : null;
  const def = MODULES[module];
  const id = newId();
  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(page)
        .values({ id, workspaceId, kind: 'database', module, title: def.title, position: 0 });
      const ids = new Map<string, string>();
      for (const [i, f] of [
        { key: 'name', name: 'Name', type: 'title' as FieldType },
        ...def.fields,
      ].entries()) {
        const fieldId = newId();
        ids.set(f.key, fieldId);
        let options: FieldOptions = (f as FixedField).options ?? {};
        if (f.type === 'relation' && kontakte) {
          // Gegenfeld „Projekte“ in den Kontakten
          const reverseId = newId();
          options = { databaseId: kontakte, reverseFieldId: reverseId };
          await tx.insert(dbField).values({
            id: reverseId,
            databaseId: kontakte,
            name: 'Projekte',
            type: 'relation',
            key: 'projekte',
            options: { databaseId: id, reverseFieldId: fieldId },
            position: 100,
          });
        }
        await tx.insert(dbField).values({
          id: fieldId,
          databaseId: id,
          name: f.name,
          type: f.type,
          key: f.key,
          options,
          position: i,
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
