import { atLeast, type ModuleKey, type TimeProjectDto, type WorkspaceRole } from '@team-app/shared';
import { and, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { dbField, page, workspace } from '../db/schema.js';
import { ensureModule } from './modules.js';
import { loadWorkspacePages, resolveLevels, workspacesWithSharesFor } from './pages.js';

export type ModuleRow = {
  id: string;
  databaseId: string;
  workspaceId: string;
  workspaceName: string;
  title: string;
  icon: string | null;
  /** Werte nach Feldschlüssel (z. B. „nummer“, „status“). */
  values: Record<string, unknown>;
};

/**
 * Einträge eines Moduls, die im Workspace `wsId` für die Person sichtbar sind:
 * alle eigenen plus die aus anderen Büros hierher (oder an die Person) geteilten.
 */
export async function moduleRows(
  db: Db,
  userId: string,
  wsId: string,
  role: WorkspaceRole,
  module: ModuleKey,
): Promise<ModuleRow[]> {
  const own = await ensureModule(db, wsId, module);
  const scoped = { userId, roles: new Map([[wsId, role]]) };
  const others = (await workspacesWithSharesFor(db, scoped)).filter((w) => w !== wsId);
  const { rows, grants } = await loadWorkspacePages(db, [wsId, ...others]);
  const levels = resolveLevels(rows, grants, scoped);
  const dbs = rows.filter(
    (r) => r.kind === 'database' && r.module === module && (r.id === own || r.workspaceId !== wsId),
  );
  const visible = rows.filter((r) => {
    if (r.kind !== 'row') return false;
    const d = dbs.find((x) => x.id === r.parentId);
    if (!d) return false;
    return atLeast(levels.get(d.id)!.level, 'read') || atLeast(levels.get(r.id)!.level, 'read');
  });
  if (!visible.length) return [];

  const ids = visible.map((r) => r.id);
  const props = await db
    .select({ id: page.id, props: page.props })
    .from(page)
    .where(and(inArray(page.id, ids), isNull(page.deletedAt)));
  const keyed = await db
    .select({ id: dbField.id, key: dbField.key })
    .from(dbField)
    .where(
      inArray(
        dbField.databaseId,
        dbs.map((d) => d.id),
      ),
    );
  const keyOf = new Map(keyed.filter((f) => f.key).map((f) => [f.id, f.key!]));
  const names = await db
    .select({ id: workspace.id, name: workspace.name })
    .from(workspace)
    .where(inArray(workspace.id, [...new Set(visible.map((r) => r.workspaceId))]));
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const propsOf = new Map(props.map((p) => [p.id, p.props]));

  return visible.map((r) => {
    const values: Record<string, unknown> = {};
    for (const [fieldId, v] of Object.entries(propsOf.get(r.id) ?? {})) {
      const key = keyOf.get(fieldId);
      if (key) values[key] = v;
    }
    return {
      id: r.id,
      databaseId: r.parentId!,
      workspaceId: r.workspaceId,
      workspaceName: nameOf.get(r.workspaceId) ?? '',
      title: r.title,
      icon: r.icon,
      values,
    };
  });
}

/** Wert eines Auswahlfelds (einzeln gespeichert oder als Liste). */
export const selectValue = (v: unknown) =>
  typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : null;

/** Projekte zur Auswahl (Zeiten, Termine): eigene und hierher geteilte, die die Person lesen darf. */
export async function projectOptions(
  db: Db,
  me: { id: string },
  wsId: string,
  role: WorkspaceRole,
): Promise<TimeProjectDto[]> {
  const rows = await moduleRows(db, me.id, wsId, role, 'projekte');
  return rows.map((p) => ({
    id: p.id,
    title: p.title,
    icon: p.icon,
    nummer: typeof p.values.nummer === 'string' ? p.values.nummer : '',
    workspaceId: p.workspaceId,
    workspaceName: p.workspaceName,
    done: ['abgeschlossen', 'verloren'].includes(selectValue(p.values.status) ?? ''),
  }));
}
