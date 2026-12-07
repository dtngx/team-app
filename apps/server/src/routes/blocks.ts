import {
  atLeast,
  type ContactCardDto,
  type LinkPreviewDto,
  type ModuleKey,
  type ProjectCardDto,
  type ProjectOptionDto,
} from '@team-app/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { dbField, page } from '../db/schema.js';
import { HttpError, type CurrentUser } from '../lib/access.js';
import { collectMentionKeys, createComputer, loadGraph, loadUserNames } from '../lib/database.js';
import { resolveMentions } from '../lib/mentions.js';
import { fetchLinkPreview } from '../lib/link-preview.js';
import {
  loadViewer,
  loadWorkspacePages,
  requirePage,
  resolveLevels,
  workspacesWithSharesFor,
} from '../lib/pages.js';
import type { Db } from '../db/client.js';
import { current, type Guard } from './types.js';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const CONTACT_KEYS = ['art', 'firma', 'funktion', 'email', 'telefon', 'mobil', 'bild'] as const;

/** Werte der festen Kontaktfelder (nach Schlüssel) für Einträge einer oder mehrerer Kontakt-Datenbanken. */
async function contactCards(
  db: Db,
  rows: {
    id: string;
    workspaceId: string;
    parentId: string | null;
    title: string;
    icon: string | null;
  }[],
): Promise<ContactCardDto[]> {
  if (!rows.length) return [];
  const dbIds = [...new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x))];
  const fields = dbIds.length
    ? await db
        .select({ id: dbField.id, databaseId: dbField.databaseId, key: dbField.key })
        .from(dbField)
        .where(inArray(dbField.databaseId, dbIds))
    : [];
  const props = new Map(
    (
      await db
        .select({ id: page.id, props: page.props })
        .from(page)
        .where(
          inArray(
            page.id,
            rows.map((r) => r.id),
          ),
        )
    ).map((p) => [p.id, p.props]),
  );
  return rows.map((r) => {
    const values = props.get(r.id) ?? {};
    const pick = (key: (typeof CONTACT_KEYS)[number]) => {
      const f = fields.find((x) => x.databaseId === r.parentId && x.key === key);
      const v = f ? values[f.id] : undefined;
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
      return null;
    };
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.title || 'Ohne Namen',
      icon: r.icon,
      databaseId: r.parentId,
      image: pick('bild') && `/api/files/${pick('bild')}`,
      art: pick('art'),
      firma: pick('firma'),
      funktion: pick('funktion'),
      email: pick('email'),
      telefon: pick('telefon'),
      mobil: pick('mobil'),
    };
  });
}

/** Feste Projektfelder auf der Karte im Projekt-Block, in dieser Reihenfolge. */
const PROJECT_CARD_KEYS = ['status', 'leitung', 'bauherr', 'ort', 'beginn', 'ende'];

/** Hauptbild und Projektnummer für Projekte (Auswahlliste). */
async function projectOptions(
  db: Db,
  rows: { id: string; workspaceId: string; parentId: string | null; title: string }[],
): Promise<ProjectOptionDto[]> {
  if (!rows.length) return [];
  const dbIds = [...new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x))];
  const fields = dbIds.length
    ? await db
        .select({ id: dbField.id, databaseId: dbField.databaseId, key: dbField.key })
        .from(dbField)
        .where(inArray(dbField.databaseId, dbIds))
    : [];
  const props = new Map(
    (
      await db
        .select({ id: page.id, props: page.props })
        .from(page)
        .where(
          inArray(
            page.id,
            rows.map((r) => r.id),
          ),
        )
    ).map((p) => [p.id, p.props]),
  );
  return rows.map((r) => {
    const values = props.get(r.id) ?? {};
    const pick = (key: string) => {
      const f = fields.find((x) => x.databaseId === r.parentId && x.key === key);
      const v = f ? values[f.id] : undefined;
      return typeof v === 'string' && v.trim() ? v.trim() : null;
    };
    const bild = pick('hauptbild');
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.title || 'Ohne Namen',
      databaseId: r.parentId,
      image: bild && `/api/files/${bild}`,
      nummer: pick('nummer'),
    };
  });
}

/** Lesbare Einträge eines Moduls (Kontakte, Projekte) zur Auswahl, nach Suchtext. */
async function moduleRowOptions(
  db: Db,
  me: CurrentUser,
  pageId: string,
  module: ModuleKey,
  query: string,
) {
  const access = await requirePage(db, me, pageId, 'read');
  const q = norm(query.trim()).slice(0, 80);
  const viewer = access.viewer;
  const wsIds = [
    ...new Set([...viewer.roles.keys(), ...(await workspacesWithSharesFor(db, viewer))]),
  ];
  const { rows, grants } = await loadWorkspacePages(db, wsIds);
  const levels = resolveLevels(rows, grants, viewer);
  const dbs = new Set(rows.filter((r) => r.module === module).map((r) => r.id));
  return rows
    .filter(
      (r) =>
        r.kind === 'row' &&
        r.parentId &&
        dbs.has(r.parentId) &&
        atLeast(levels.get(r.id)?.level ?? 'none', 'read') &&
        (!q || norm(r.title).includes(q)),
    )
    .sort((a, b) => {
      const sa = q && norm(a.title).startsWith(q) ? 0 : 1;
      const sb = q && norm(b.title).startsWith(q) ? 0 : 1;
      return sa - sb || a.title.localeCompare(b.title, 'de');
    })
    .slice(0, 12);
}

/** Eintrag eines Moduls laden (nur mit Leserecht), sonst 404. */
async function requireModuleRow(
  db: Db,
  me: CurrentUser,
  id: string,
  module: ModuleKey,
  msg: string,
) {
  await requirePage(db, me, id, 'read');
  const [row] = await db
    .select({
      id: page.id,
      workspaceId: page.workspaceId,
      parentId: page.parentId,
      title: page.title,
      icon: page.icon,
      kind: page.kind,
    })
    .from(page)
    .where(and(eq(page.id, id), isNull(page.deletedAt)));
  if (!row || row.kind !== 'row' || !row.parentId) throw new HttpError(404, 'not_found', msg);
  const [parent] = await db
    .select({ module: page.module })
    .from(page)
    .where(eq(page.id, row.parentId));
  if (parent?.module !== module) throw new HttpError(404, 'not_found', msg);
  return row as typeof row & { parentId: string };
}

async function canReadPage(db: Db, me: CurrentUser, id: string) {
  try {
    await requirePage(db, me, id, 'read');
    return true;
  } catch {
    return false;
  }
}

/** Daten für Link-, Kontakt-, Projekt- und Video-Blöcke im Seiteneditor. */
export const blockRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /** Vorschau (Titel, Beschreibung, Bild) einer Webseite. Nur öffentliche Adressen. */
    app.get<{ Querystring: { url?: string } }>(
      '/link-preview',
      async (request): Promise<LinkPreviewDto> => {
        const url = (request.query.url ?? '').trim();
        if (!url || url.length > 2000) throw new HttpError(400, 'invalid_input', 'Adresse fehlt.');
        return fetchLinkPreview(url);
      },
    );

    /** Kontakte zur Auswahl im Kontakt-Block: alle lesbaren Einträge der Kontakt-Module. */
    app.get<{ Params: { id: string }; Querystring: { q?: string } }>(
      '/pages/:id/contact-options',
      async (request): Promise<ContactCardDto[]> => {
        const hits = await moduleRowOptions(
          db,
          current(request),
          request.params.id,
          'kontakte',
          request.query.q ?? '',
        );
        return contactCards(db, hits);
      },
    );

    /** Ein Kontakt für die Karte im Kontakt-Block (nur mit Leserecht). */
    app.get<{ Params: { id: string } }>(
      '/contacts/:id',
      async (request): Promise<ContactCardDto> => {
        const row = await requireModuleRow(
          db,
          current(request),
          request.params.id,
          'kontakte',
          'Kontakt nicht gefunden.',
        );
        const [card] = await contactCards(db, [row]);
        return card!;
      },
    );

    /** Projekte zur Auswahl im Projekt-Block: alle lesbaren Einträge der Projekt-Module. */
    app.get<{ Params: { id: string }; Querystring: { q?: string } }>(
      '/pages/:id/project-options',
      async (request): Promise<ProjectOptionDto[]> => {
        const hits = await moduleRowOptions(
          db,
          current(request),
          request.params.id,
          'projekte',
          request.query.q ?? '',
        );
        return projectOptions(db, hits);
      },
    );

    /** Ein Projekt für die Karte im Projekt-Block: Hauptbild, Name, wichtige Felder. */
    app.get<{ Params: { id: string } }>(
      '/projects/:id',
      async (request): Promise<ProjectCardDto> => {
        const me = current(request);
        const row = await requireModuleRow(
          db,
          me,
          request.params.id,
          'projekte',
          'Projekt nicht gefunden.',
        );
        const [base] = await projectOptions(db, [row]);
        // Zellen wie in der Datenbank berechnen (Personen, Verknüpfungen mit Leserecht).
        const graph = await loadGraph(db, row.parentId, (target) => canReadPage(db, me, target));
        const data = graph.get(row.parentId);
        const rec = data?.rows.find((r) => r.id === row.id);
        if (!data || !rec) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
        const names = await loadUserNames(db, graph);
        const viewer = await loadViewer(db, me);
        const refs = await resolveMentions(db, viewer, collectMentionKeys(graph));
        const computer = createComputer(graph, names, refs);
        const fields = PROJECT_CARD_KEYS.map((k) => data.fields.find((f) => f.key === k)).filter(
          (f): f is NonNullable<typeof f> => !!f,
        );
        const cells = Object.fromEntries(fields.map((f) => [f.id, computer.cell(data, rec, f)]));
        return { ...base!, fields, cells };
      },
    );
  };
