import {
  atLeast,
  levelRank,
  type PageAccessLevel,
  type PageKind,
  type PageLevel,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { membership, page, pagePermission } from '../db/schema.js';
import { HttpError, type CurrentUser } from './access.js';

/**
 * Rechte an Seiten.
 *
 * Zugriff ergibt sich aus (höchster Wert gewinnt):
 * - Persönliche Seiten: nur die Besitzerin oder der Besitzer (Vollzugriff).
 * - Workspace-Seiten: Admins Vollzugriff, Mitglieder Bearbeiten, außer eine Seite
 *   auf dem Weg nach oben ist eingeschränkt.
 * - Wer eine Seite angelegt hat, hat an ihr Vollzugriff.
 * - Freigaben an Workspaces oder Personen gelten für die Seite und alle Unterseiten.
 */

export type PageRow = {
  id: string;
  workspaceId: string;
  parentId: string | null;
  ownerId: string | null;
  restricted: boolean;
  createdById: string | null;
};
export type GrantRow = { pageId: string; subjectType: string; subjectId: string; level: string };

/**
 * Freigabe an alle Personen der Instanz (alle Workspaces). Wird nur für Snippets gesetzt
 * und erscheint nicht im Freigabe-Dialog der Seiten.
 */
export const INSTANCE_GRANT = { subjectType: 'instance', subjectId: 'alle' } as const;
export type Viewer = { userId: string; roles: Map<string, WorkspaceRole> };

type Resolved = {
  level: PageAccessLevel;
  /** Besitzer, falls die Seite (oder eine darüber) persönlich ist. */
  owner: string | null;
  restricted: boolean;
  /** Höchste Freigabe aus dieser Seite und allen darüber. */
  granted: PageAccessLevel;
};

const max = (a: PageAccessLevel, b: PageAccessLevel) => (levelRank[a] >= levelRank[b] ? a : b);

/** Rechte für viele Seiten auf einmal (alle Vorfahren müssen in `pages` enthalten sein). */
export function resolveLevels(pages: PageRow[], grants: GrantRow[], viewer: Viewer) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const grantsByPage = new Map<string, GrantRow[]>();
  for (const g of grants) {
    const list = grantsByPage.get(g.pageId) ?? [];
    list.push(g);
    grantsByPage.set(g.pageId, list);
  }
  const memo = new Map<string, Resolved>();

  const resolve = (p: PageRow, guard = 0): Resolved => {
    const hit = memo.get(p.id);
    if (hit) return hit;
    const parentRow = p.parentId ? byId.get(p.parentId) : undefined;
    const parent = parentRow && guard < 200 ? resolve(parentRow, guard + 1) : undefined;

    const owner = p.ownerId ?? parent?.owner ?? null;
    const restricted = p.restricted || (parent?.restricted ?? false);
    let granted: PageAccessLevel = parent?.granted ?? 'none';
    for (const g of grantsByPage.get(p.id) ?? []) {
      const applies =
        (g.subjectType === 'user' && g.subjectId === viewer.userId) ||
        (g.subjectType === 'workspace' && viewer.roles.has(g.subjectId)) ||
        g.subjectType === INSTANCE_GRANT.subjectType;
      if (applies) granted = max(granted, g.level as PageLevel);
    }

    let base: PageAccessLevel = 'none';
    if (owner) {
      if (owner === viewer.userId) base = 'full';
    } else {
      const role = viewer.roles.get(p.workspaceId);
      if (role === 'admin') base = 'full';
      else if (role === 'member' && !restricted) base = 'edit';
      if (role && p.createdById === viewer.userId) base = 'full';
    }
    const r: Resolved = { level: max(base, granted), owner, restricted, granted };
    memo.set(p.id, r);
    return r;
  };

  const out = new Map<string, Resolved>();
  for (const p of pages) out.set(p.id, resolve(p));
  return out;
}

export async function loadViewer(db: Db, me: CurrentUser): Promise<Viewer> {
  const rows = await db
    .select({ workspaceId: membership.workspaceId, role: membership.role })
    .from(membership)
    .where(eq(membership.userId, me.id));
  return {
    userId: me.id,
    roles: new Map(rows.map((r) => [r.workspaceId, r.role as WorkspaceRole])),
  };
}

const rowColumns = {
  id: page.id,
  workspaceId: page.workspaceId,
  parentId: page.parentId,
  ownerId: page.ownerId,
  restricted: page.restricted,
  createdById: page.createdById,
};

/** Seite mit allen Vorfahren (erste = Seite selbst, letzte = oberste). */
export async function loadChain(db: Db, pageId: string) {
  const res = await db.execute<{
    id: string;
    workspace_id: string;
    parent_id: string | null;
    owner_id: string | null;
    restricted: boolean;
    created_by_id: string | null;
    kind: string;
    module: string | null;
    title: string;
    icon: string | null;
    deleted_at: string | null;
    depth: number;
  }>(sql`
    with recursive chain as (
      select id, workspace_id, parent_id, owner_id, restricted, created_by_id, kind, module, title, icon, deleted_at, 0 as depth
      from page where id = ${pageId}
      union all
      select p.id, p.workspace_id, p.parent_id, p.owner_id, p.restricted, p.created_by_id, p.kind, p.module, p.title, p.icon, p.deleted_at, c.depth + 1
      from page p join chain c on p.id = c.parent_id
      where c.depth < 200
    )
    select * from chain order by depth`);
  return [...res].map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    parentId: r.parent_id,
    ownerId: r.owner_id,
    restricted: r.restricted,
    createdById: r.created_by_id,
    kind: r.kind as PageKind,
    module: r.module,
    title: r.title,
    icon: r.icon,
    deletedAt: r.deleted_at,
  }));
}

export type Chain = Awaited<ReturnType<typeof loadChain>>;

/** Recht der Person an einer Seite; `chain` enthält die Seite und alle Vorfahren. */
export async function levelFor(db: Db, viewer: Viewer, chain: Chain) {
  const grants = chain.length
    ? await db
        .select()
        .from(pagePermission)
        .where(
          inArray(
            pagePermission.pageId,
            chain.map((c) => c.id),
          ),
        )
    : [];
  const resolved = resolveLevels(chain, grants, viewer);
  return resolved.get(chain[0]!.id)!;
}

/**
 * Seite laden und Mindestrecht prüfen. Fehlt das Leserecht, gibt es 404,
 * damit nicht erkennbar ist, ob die Seite existiert.
 */
export async function requirePage(
  db: Db,
  me: CurrentUser,
  pageId: string,
  min: PageLevel,
  opts: { allowDeleted?: boolean } = {},
) {
  const chain = await loadChain(db, pageId);
  const notFound = new HttpError(404, 'not_found', 'Seite nicht gefunden.');
  if (!chain.length) throw notFound;
  if (!opts.allowDeleted && chain[0]!.deletedAt) throw notFound;
  const viewer = await loadViewer(db, me);
  const resolved = await levelFor(db, viewer, chain);
  if (!atLeast(resolved.level, 'read')) throw notFound;
  if (!atLeast(resolved.level, min)) {
    throw new HttpError(403, 'forbidden', 'Dafür fehlt dir das Recht an dieser Seite.');
  }
  return { chain, viewer, ...resolved, level: resolved.level as PageLevel };
}

/**
 * Alle Seiten, die für die Rechte der gegebenen Seiten gebraucht werden:
 * komplette (nicht gelöschte) Workspaces.
 */
export async function loadWorkspacePages(db: Db, workspaceIds: string[]) {
  if (!workspaceIds.length) return { rows: [], grants: [] };
  const rows = await db
    .select({
      ...rowColumns,
      kind: page.kind,
      module: page.module,
      title: page.title,
      icon: page.icon,
      position: page.position,
      updatedAt: page.updatedAt,
    })
    .from(page)
    .where(and(inArray(page.workspaceId, workspaceIds), isNull(page.deletedAt)));
  const grants = rows.length
    ? await db
        .select()
        .from(pagePermission)
        .where(
          inArray(
            pagePermission.pageId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  return { rows, grants };
}

/** Workspaces, in denen etwas mit der Person oder ihren Workspaces geteilt ist. */
export async function workspacesWithSharesFor(db: Db, viewer: Viewer) {
  const subjects = [
    and(eq(pagePermission.subjectType, 'user'), eq(pagePermission.subjectId, viewer.userId)),
  ];
  if (viewer.roles.size) {
    subjects.push(
      and(
        eq(pagePermission.subjectType, 'workspace'),
        inArray(pagePermission.subjectId, [...viewer.roles.keys()]),
      ),
    );
  }
  const rows = await db
    .selectDistinct({ workspaceId: page.workspaceId })
    .from(pagePermission)
    .innerJoin(page, eq(page.id, pagePermission.pageId))
    .where(and(or(...subjects), isNull(page.deletedAt)));
  return rows.map((r) => r.workspaceId);
}

/** Alle Nachfahren einer Seite (ohne die Seite selbst). */
export async function descendantIds(db: Db, pageId: string) {
  const res = await db.execute<{ id: string }>(sql`
    with recursive sub as (
      select id from page where parent_id = ${pageId}
      union all
      select p.id from page p join sub s on p.parent_id = s.id
    )
    select id from sub`);
  return [...res].map((r) => r.id);
}

/**
 * Zugriff auf eine Datenbank: Recht an der Datenbank selbst und an jedem Eintrag.
 * Einträge können einzeln geteilt sein; dann ist die Datenbank auch ohne eigenes
 * Leserecht sichtbar, aber nur mit diesen Einträgen.
 */
export async function databaseAccess(db: Db, viewer: Viewer, databaseId: string) {
  const chain = await loadChain(db, databaseId);
  const head = chain[0];
  if (!head || head.deletedAt || head.kind !== 'database') return null;
  const rows = await db
    .select(rowColumns)
    .from(page)
    .where(and(eq(page.parentId, databaseId), eq(page.kind, 'row'), isNull(page.deletedAt)));
  const ids = [...chain.map((c) => c.id), ...rows.map((r) => r.id)];
  const grants = await db.select().from(pagePermission).where(inArray(pagePermission.pageId, ids));
  const levels = resolveLevels([...chain, ...rows], grants, viewer);
  const level = levels.get(databaseId)!.level;
  const rowLevels = new Map(rows.map((r) => [r.id, levels.get(r.id)!.level]));
  const readable =
    atLeast(level, 'read') || [...rowLevels.values()].some((l) => atLeast(l, 'read'));
  if (!readable) return null;
  return { chain, level, rowLevels };
}
