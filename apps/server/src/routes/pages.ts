import {
  atLeast,
  createPageInput,
  movePageInput,
  updateAccessInput,
  updatePageInput,
  type PageAccessDto,
  type PageDto,
  type PageGrantDto,
  type PageLevel,
  type PageNodeDto,
  type PageTreeDto,
  type PageVersionDetailDto,
  type PageVersionDto,
  type RecentPageDto,
  type SearchHitDto,
  type TrashItemDto,
} from '@team-app/shared';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { membership, page, pagePermission, pageVersion, user, workspace } from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import type { Collab } from '../lib/collab.js';
import type { Events } from '../lib/events.js';
import { newId } from '../lib/ids.js';
import {
  descendantIds,
  INSTANCE_GRANT,
  loadChain,
  loadViewer,
  loadWorkspacePages,
  requirePage,
  resolveLevels,
  workspacesWithSharesFor,
  type Viewer,
} from '../lib/pages.js';
import { setupDatabase } from '../lib/database.js';
import { draftColumns, isBlank, keepDraft } from '../lib/drafts.js';
import { TRASH_DAYS } from '../lib/trash.js';
import { current, type Guard } from './types.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type IdParams = { Params: { id: string } };

export const pageRoutes =
  ({ db }: AppContext, guard: Guard, collab: Collab, events: Events): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    const requireMember = (viewer: Viewer, workspaceId: string) => {
      if (!viewer.roles.has(workspaceId)) {
        throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
      }
    };

    const userNames = async (ids: (string | null)[]) => {
      const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
      if (!list.length) return new Map<string, string>();
      const rows = await db
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, list));
      return new Map(rows.map((r) => [r.id, r.name]));
    };

    const nextPosition = async (
      workspaceId: string,
      parentId: string | null,
      ownerId: string | null,
    ) => {
      const [row] = await db
        .select({ max: sql<number | null>`max(${page.position})` })
        .from(page)
        .where(
          and(
            eq(page.workspaceId, workspaceId),
            parentId ? eq(page.parentId, parentId) : isNull(page.parentId),
            parentId ? undefined : ownerId ? eq(page.ownerId, ownerId) : isNull(page.ownerId),
            isNull(page.deletedAt),
          ),
        );
      return (row?.max ?? 0) + 1;
    };

    /* -------------------------- Seitenbaum -------------------------- */

    app.get<IdParams>('/workspaces/:id/pages', async (request): Promise<PageTreeDto> => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      const wsId = request.params.id;
      requireMember(viewer, wsId);

      const own = await loadWorkspacePages(db, [wsId]);
      const levels = resolveLevels(own.rows, own.grants, viewer);
      const sharedIds = new Set(own.grants.map((g) => g.pageId));
      const toNode = (r: (typeof own.rows)[number], lv: ReturnType<typeof levels.get>) => ({
        id: r.id,
        kind: r.kind as PageNodeDto['kind'],
        workspaceId: r.workspaceId,
        parentId: r.parentId,
        title: r.title,
        icon: r.icon,
        position: r.position,
        private: Boolean(lv!.owner),
        restricted: r.restricted,
        shared: sharedIds.has(r.id),
        level: lv!.level as PageLevel,
        updatedAt: r.updatedAt.toISOString(),
      });
      // Einträge von Datenbanken erscheinen nicht im Baum.
      const pages: PageNodeDto[] = own.rows
        // Module (Projekte, Kontakte …) stehen unter „Module“, nicht im Baum.
        .filter(
          (r) =>
            r.kind !== 'row' &&
            r.kind !== 'snippet' &&
            !r.module &&
            atLeast(levels.get(r.id)!.level, 'read'),
        )
        .map((r) => toNode(r, levels.get(r.id)));

      // Geteilt: Seiten anderer Workspaces, freigegeben für diesen Workspace oder mich.
      const otherWs = (await workspacesWithSharesFor(db, viewer)).filter((id) => id !== wsId);
      const other = await loadWorkspacePages(db, otherWs);
      for (const g of other.grants) sharedIds.add(g.pageId);
      const scoped: Viewer = {
        userId: me.id,
        roles: new Map([[wsId, viewer.roles.get(wsId)!]]),
      };
      const otherLevels = resolveLevels(other.rows, other.grants, scoped);
      const wsNames = new Map(
        otherWs.length
          ? (
              await db
                .select({ id: workspace.id, name: workspace.name })
                .from(workspace)
                .where(inArray(workspace.id, otherWs))
            ).map((w) => [w.id, w.name])
          : [],
      );
      const shared = other.rows
        .filter((r) => {
          const lv = otherLevels.get(r.id)!;
          return (
            r.kind !== 'row' &&
            r.kind !== 'snippet' &&
            !r.module &&
            atLeast(lv.level, 'read') &&
            lv.owner !== me.id
          );
        })
        .map((r) => ({
          ...toNode(r, otherLevels.get(r.id)),
          workspaceName: wsNames.get(r.workspaceId) ?? '',
        }));
      return { pages, shared };
    });

    app.get<IdParams>('/workspaces/:id/recent', async (request): Promise<RecentPageDto[]> => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      requireMember(viewer, request.params.id);
      const { rows, grants } = await loadWorkspacePages(db, [request.params.id]);
      const levels = resolveLevels(rows, grants, viewer);
      const visible = rows
        .filter((r) => r.kind !== 'folder' && atLeast(levels.get(r.id)!.level, 'read'))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, 8);
      const extra = visible.length
        ? await db
            .select({ id: page.id, updatedById: page.updatedById })
            .from(page)
            .where(
              inArray(
                page.id,
                visible.map((v) => v.id),
              ),
            )
        : [];
      const by = new Map(extra.map((e) => [e.id, e.updatedById]));
      const names = await userNames(extra.map((e) => e.updatedById));
      return visible.map((r) => ({
        id: r.id,
        title: r.title,
        icon: r.icon,
        workspaceId: r.workspaceId,
        updatedAt: r.updatedAt.toISOString(),
        updatedBy: names.get(by.get(r.id) ?? '') ?? null,
      }));
    });

    /* ---------------------------- Seiten ---------------------------- */

    app.post('/pages', async (request, reply): Promise<PageNodeDto> => {
      const me = current(request);
      const input = createPageInput.parse(request.body);
      const viewer = await loadViewer(db, me);
      requireMember(viewer, input.workspaceId);
      if (input.parentId) {
        const parent = await requirePage(db, me, input.parentId, 'edit');
        if (parent.chain[0]!.kind === 'database') {
          throw new HttpError(400, 'invalid_input', 'Einträge werden in der Datenbank angelegt.');
        }
        if (parent.chain[0]!.kind === 'canvas') {
          throw new HttpError(400, 'invalid_input', 'Ein Canvas hat keine Unterseiten.');
        }
        if (parent.chain[0]!.kind === 'snippet' || input.kind === 'snippet') {
          throw new HttpError(400, 'invalid_input', 'Snippets haben keine Unterseiten.');
        }
        if (parent.chain[0]!.workspaceId !== input.workspaceId) {
          throw new HttpError(
            400,
            'invalid_input',
            'Übergeordnete Seite gehört zu einem anderen Workspace.',
          );
        }
      }
      const ownerId = !input.parentId && input.private ? me.id : null;
      const id = newId();
      const [row] = await db
        .insert(page)
        .values({
          id,
          workspaceId: input.workspaceId,
          parentId: input.parentId,
          ownerId,
          kind: input.kind,
          title: input.title,
          icon: input.icon,
          position: await nextPosition(input.workspaceId, input.parentId, ownerId),
          createdById: me.id,
          updatedById: me.id,
          draft: input.draft && ['page', 'canvas', 'database', 'folder'].includes(input.kind),
        })
        .returning();
      if (input.kind === 'database') await setupDatabase(db, id);
      const access = await requirePage(db, me, id, 'read');
      reply.status(201);
      return {
        id,
        kind: input.kind,
        workspaceId: row!.workspaceId,
        parentId: row!.parentId,
        title: row!.title,
        icon: row!.icon,
        position: row!.position,
        private: Boolean(access.owner),
        restricted: false,
        shared: false,
        level: access.level,
        updatedAt: row!.updatedAt.toISOString(),
      };
    });

    app.get<IdParams>('/pages/:id', async (request): Promise<PageDto> => {
      const me = current(request);
      const access = await requirePage(db, me, request.params.id, 'read');
      const [row] = await db
        .select({
          id: page.id,
          kind: page.kind,
          module: page.module,
          workspaceId: page.workspaceId,
          parentId: page.parentId,
          title: page.title,
          icon: page.icon,
          position: page.position,
          restricted: page.restricted,
          draft: page.draft,
          createdById: page.createdById,
          updatedById: page.updatedById,
          createdAt: page.createdAt,
          updatedAt: page.updatedAt,
          workspaceName: workspace.name,
          shared: sql<boolean>`exists (select 1 from page_permission pp where pp.page_id = ${page.id})`,
        })
        .from(page)
        .innerJoin(workspace, eq(workspace.id, page.workspaceId))
        .where(eq(page.id, request.params.id));
      const names = await userNames([row!.createdById, row!.updatedById]);

      // Brotkrumen nur über Seiten, die die Person sehen darf.
      const chainGrants = await db
        .select()
        .from(pagePermission)
        .where(
          inArray(
            pagePermission.pageId,
            access.chain.map((c) => c.id),
          ),
        );
      const chainLevels = resolveLevels(access.chain, chainGrants, access.viewer);
      const crumbs = access.chain
        .slice(1)
        .reverse()
        .filter((c) => atLeast(chainLevels.get(c.id)!.level, 'read'))
        .map((c) => ({ id: c.id, title: c.title, icon: c.icon }));

      return {
        id: row!.id,
        kind: row!.kind as PageDto['kind'],
        module: row!.module,
        workspaceId: row!.workspaceId,
        parentId: row!.parentId,
        title: row!.title,
        icon: row!.icon,
        position: row!.position,
        private: Boolean(access.owner),
        restricted: row!.restricted,
        shared: row!.shared,
        level: access.level,
        updatedAt: row!.updatedAt.toISOString(),
        createdAt: row!.createdAt.toISOString(),
        workspaceName: row!.workspaceName,
        createdBy: names.get(row!.createdById ?? '') ?? null,
        createdById: row!.createdById ?? null,
        updatedBy: names.get(row!.updatedById ?? '') ?? null,
        crumbs,
        draft: row!.draft && row!.createdById === me.id,
      };
    });

    app.patch<IdParams>('/pages/:id', async (request) => {
      const me = current(request);
      const access = await requirePage(db, me, request.params.id, 'edit');
      const input = updatePageInput.parse(request.body);
      if (input.title === undefined && input.icon === undefined) return { ok: true };
      if (access.chain[0]!.module && input.title !== undefined) {
        throw new HttpError(400, 'module_fixed', 'Module behalten ihren Namen.');
      }
      await db
        .update(page)
        .set({ ...input, draft: false, updatedById: me.id, updatedAt: new Date() })
        .where(eq(page.id, request.params.id));
      const self = access.chain[0]!;
      if (self.kind === 'row' && self.parentId) {
        await events.changed(self.parentId, me.id);
        await events.changed(self.id, me.id);
      }
      return { ok: true };
    });

    app.post<IdParams>('/pages/:id/move', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'edit');
      const self = access.chain[0]!;
      const input = movePageInput.parse(request.body);
      if (self.kind === 'row' || self.module) {
        throw new HttpError(400, 'invalid_move', 'Einträge und Module bleiben an ihrem Platz.');
      }
      let ownerId: string | null = null;
      if (input.parentId) {
        if (input.parentId === id || (await descendantIds(db, id)).includes(input.parentId)) {
          throw new HttpError(400, 'invalid_move', 'Eine Seite kann nicht in sich selbst liegen.');
        }
        const target = await requirePage(db, me, input.parentId, 'edit');
        if (target.chain[0]!.kind === 'database') {
          throw new HttpError(
            400,
            'invalid_move',
            'Seiten können nicht in eine Datenbank verschoben werden.',
          );
        }
        if (target.chain[0]!.kind === 'canvas') {
          throw new HttpError(400, 'invalid_move', 'Ein Canvas hat keine Unterseiten.');
        }
        if (target.chain[0]!.kind === 'snippet' || self.kind === 'snippet') {
          throw new HttpError(400, 'invalid_move', 'Snippets haben keine Unterseiten.');
        }
        if (target.chain[0]!.workspaceId !== self.workspaceId) {
          throw new HttpError(400, 'invalid_move', 'Seiten bleiben in ihrem Workspace.');
        }
      } else {
        ownerId = input.private ? me.id : null;
      }
      // Wechsel zwischen persönlich und Workspace oder an einen anderen Ort braucht Vollzugriff.
      const changesPlace =
        input.parentId !== self.parentId || (!input.parentId && ownerId !== self.ownerId);
      if (changesPlace && !atLeast(access.level, 'full')) {
        throw new HttpError(403, 'forbidden', 'Verschieben braucht Vollzugriff auf die Seite.');
      }
      await db
        .update(page)
        .set({ parentId: input.parentId, ownerId, position: input.position, draft: false })
        .where(eq(page.id, id));
      return { ok: true };
    });

    /**
     * Eigenen Entwurf verwerfen, wenn er ohne jede Bearbeitung verlassen wird: endgültig
     * löschen, ohne Papierkorb. Bleibt stehen, sobald etwas daran geändert wurde oder
     * jemand anderes ihn gerade geöffnet hat.
     */
    app.post<IdParams>('/pages/:id/discard', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'edit');
      const [row] = await db.select(draftColumns).from(page).where(eq(page.id, id));
      if (
        !row ||
        row.createdById !== me.id ||
        collab.openByOthers(id, me.id) ||
        !(await isBlank(db, row, collab))
      ) {
        return { discarded: false };
      }
      await db.delete(page).where(and(eq(page.id, id), eq(page.draft, true)));
      collab.closeConnections(id);
      const self = access.chain[0]!;
      if (self.kind === 'row' && self.parentId) await events.changed(self.parentId, me.id);
      return { discarded: true };
    });

    /** In den Papierkorb (mit allen Unterseiten). */
    app.delete<IdParams>('/pages/:id', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'edit');
      const self = access.chain[0]!;
      if (self.module)
        throw new HttpError(400, 'module_fixed', 'Module können nicht gelöscht werden.');
      // Einträge einer Datenbank darf löschen, wer sie bearbeiten darf.
      if (self.kind !== 'row' && !atLeast(access.level, 'full')) {
        throw new HttpError(403, 'forbidden', 'Löschen braucht Vollzugriff auf die Seite.');
      }
      const ids = [id, ...(await descendantIds(db, id))];
      await db
        .update(page)
        .set({ deletedAt: new Date(), deletedById: me.id })
        .where(and(inArray(page.id, ids), isNull(page.deletedAt)));
      collab.closeConnections(id);
      await audit(db, {
        actorId: me.id,
        action: 'seite_geloescht',
        workspaceId: access.chain[0]!.workspaceId,
        targetId: id,
        details: { titel: access.chain[0]!.title, unterseiten: ids.length - 1 },
      });
      if (self.kind === 'row' && self.parentId) await events.changed(self.parentId, me.id);
      return { ok: true };
    });

    /* --------------------------- Papierkorb -------------------------- */

    app.get<IdParams>('/workspaces/:id/trash', async (request): Promise<TrashItemDto[]> => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      requireMember(viewer, request.params.id);
      const rows = await db
        .select({
          id: page.id,
          workspaceId: page.workspaceId,
          parentId: page.parentId,
          ownerId: page.ownerId,
          restricted: page.restricted,
          createdById: page.createdById,
          kind: page.kind,
          title: page.title,
          icon: page.icon,
          deletedAt: page.deletedAt,
          deletedById: page.deletedById,
        })
        .from(page)
        .where(eq(page.workspaceId, request.params.id));
      const grants = await db
        .select()
        .from(pagePermission)
        .innerJoin(page, eq(page.id, pagePermission.pageId))
        .where(eq(page.workspaceId, request.params.id));
      const levels = resolveLevels(
        rows,
        grants.map((g) => g.page_permission),
        viewer,
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      const items = rows.filter((r) => {
        if (!r.deletedAt) return false;
        if (!atLeast(levels.get(r.id)!.level, r.kind === 'row' ? 'edit' : 'full')) return false;
        const parent = r.parentId ? byId.get(r.parentId) : undefined;
        // Nur die Seite anzeigen, die gelöscht wurde, nicht ihre Unterseiten.
        return !parent?.deletedAt || parent.deletedAt.getTime() !== r.deletedAt.getTime();
      });
      const names = await userNames(items.map((i) => i.deletedById));
      return items
        .sort((a, b) => b.deletedAt!.getTime() - a.deletedAt!.getTime())
        .map((r) => ({
          id: r.id,
          title: r.title,
          icon: r.icon,
          deletedAt: r.deletedAt!.toISOString(),
          deletedBy: names.get(r.deletedById ?? '') ?? null,
          purgeAt: new Date(r.deletedAt!.getTime() + TRASH_DAYS * 86_400_000).toISOString(),
        }));
    });

    app.post<IdParams>('/pages/:id/restore', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'edit', { allowDeleted: true });
      const self = access.chain[0]!;
      if (self.kind !== 'row' && !atLeast(access.level, 'full')) {
        throw new HttpError(403, 'forbidden', 'Wiederherstellen braucht Vollzugriff.');
      }
      if (!self.deletedAt) return { ok: true };
      const deletedAt = new Date(self.deletedAt);
      const ids = [id, ...(await descendantIds(db, id))];
      await db
        .update(page)
        .set({ deletedAt: null, deletedById: null })
        .where(and(inArray(page.id, ids), eq(page.deletedAt, deletedAt)));
      const parent = access.chain[1];
      if (self.kind === 'row') {
        if (parent?.deletedAt) {
          throw new HttpError(409, 'parent_deleted', 'Die Datenbank liegt selbst im Papierkorb.');
        }
        await events.changed(self.parentId!, me.id);
        return { ok: true };
      }
      // Liegt die übergeordnete Seite noch im Papierkorb, kommt die Seite nach oben.
      if (parent?.deletedAt) {
        await db
          .update(page)
          .set({
            parentId: null,
            position: await nextPosition(self.workspaceId, null, access.owner),
          })
          .where(eq(page.id, id));
      }
      return { ok: true };
    });

    app.delete<IdParams>('/pages/:id/permanent', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'full', { allowDeleted: true });
      if (!access.chain[0]!.deletedAt) {
        throw new HttpError(
          409,
          'not_in_trash',
          'Nur Seiten im Papierkorb können endgültig gelöscht werden.',
        );
      }
      await db.delete(page).where(eq(page.id, id));
      await audit(db, {
        actorId: me.id,
        action: 'seite_endgueltig_geloescht',
        workspaceId: access.chain[0]!.workspaceId,
        targetId: id,
        details: { titel: access.chain[0]!.title },
      });
      return { ok: true };
    });

    /* ------------------------ Rechte, Freigaben ----------------------- */

    app.get<IdParams>('/pages/:id/access', async (request): Promise<PageAccessDto> => {
      const me = current(request);
      const access = await requirePage(db, me, request.params.id, 'read');
      const self = access.chain[0]!;
      const grants = (
        await db
          .select()
          .from(pagePermission)
          .where(
            inArray(
              pagePermission.pageId,
              access.chain.map((c) => c.id),
            ),
          )
      ).filter((g) => g.subjectType !== INSTANCE_GRANT.subjectType);

      const wsIds = grants.filter((g) => g.subjectType === 'workspace').map((g) => g.subjectId);
      const userIds = grants.filter((g) => g.subjectType === 'user').map((g) => g.subjectId);
      const [wsRows, userRows, ownWs] = await Promise.all([
        wsIds.length
          ? db
              .select({ id: workspace.id, name: workspace.name })
              .from(workspace)
              .where(inArray(workspace.id, wsIds))
          : [],
        userIds.length
          ? db
              .select({ id: user.id, name: user.name, email: user.email })
              .from(user)
              .where(inArray(user.id, userIds))
          : [],
        db
          .select({ name: workspace.name })
          .from(workspace)
          .where(eq(workspace.id, self.workspaceId)),
      ]);
      const wsName = new Map(wsRows.map((w) => [w.id, w.name]));
      const userInfo = new Map(userRows.map((u) => [u.id, u]));
      const chainById = new Map(access.chain.map((c) => [c.id, c]));

      const list: PageGrantDto[] = grants.map((g) => {
        const from = g.pageId === self.id ? null : chainById.get(g.pageId)!;
        const u = userInfo.get(g.subjectId);
        return {
          subjectType: g.subjectType as 'workspace' | 'user',
          subjectId: g.subjectId,
          name: g.subjectType === 'workspace' ? (wsName.get(g.subjectId) ?? '') : (u?.name ?? ''),
          detail: g.subjectType === 'user' ? (u?.email ?? null) : null,
          level: g.level as PageLevel,
          inheritedFrom: from ? { id: from.id, title: from.title, icon: from.icon } : null,
        };
      });

      // Mögliche Empfänger: alle Workspaces; Personen aus gemeinsamen Workspaces.
      const canManage = atLeast(access.level, 'full');
      const myWs = [...access.viewer.roles.keys()];
      const [allWs, people] = canManage
        ? await Promise.all([
            db
              .select({ id: workspace.id, name: workspace.name })
              .from(workspace)
              .orderBy(workspace.name),
            myWs.length
              ? db
                  .selectDistinct({ id: user.id, name: user.name, email: user.email })
                  .from(membership)
                  .innerJoin(user, eq(user.id, membership.userId))
                  .where(
                    and(
                      inArray(membership.workspaceId, myWs),
                      ne(user.id, me.id),
                      isNull(user.disabledAt),
                    ),
                  )
                  .orderBy(user.name)
              : [],
          ])
        : [[], []];

      return {
        restricted: self.restricted,
        restrictedAbove: access.chain.slice(1).some((c) => c.restricted),
        private: Boolean(access.owner),
        workspaceName: ownWs[0]?.name ?? '',
        grants: list,
        candidates: { workspaces: allWs.filter((w) => w.id !== self.workspaceId), users: people },
      };
    });

    app.put<IdParams>('/pages/:id/access', async (request) => {
      const me = current(request);
      const id = request.params.id;
      const access = await requirePage(db, me, id, 'full');
      const input = updateAccessInput.parse(request.body);
      const self = access.chain[0]!;
      await keepDraft(db, id);

      const grants = new Map(input.grants.map((g) => [`${g.subjectType}:${g.subjectId}`, g]));
      // Wer einschränkt, behält selbst Zugriff.
      if (input.restricted && !access.owner) {
        grants.set(`user:${me.id}`, { subjectType: 'user', subjectId: me.id, level: 'full' });
      }
      const list = [...grants.values()];
      const wsIds = list.filter((g) => g.subjectType === 'workspace').map((g) => g.subjectId);
      const userIds = list.filter((g) => g.subjectType === 'user').map((g) => g.subjectId);
      if (wsIds.length) {
        const found = await db
          .select({ id: workspace.id })
          .from(workspace)
          .where(inArray(workspace.id, wsIds));
        if (found.length !== new Set(wsIds).size)
          throw new HttpError(400, 'invalid_input', 'Unbekannter Workspace.');
      }
      if (userIds.length) {
        // Nur Personen aus gemeinsamen Workspaces (oder bereits freigegebene).
        const before = await db
          .select({ subjectId: pagePermission.subjectId })
          .from(pagePermission)
          .where(and(eq(pagePermission.pageId, id), eq(pagePermission.subjectType, 'user')));
        const known = new Set(before.map((b) => b.subjectId));
        const myWs = [...access.viewer.roles.keys()];
        const reachable = myWs.length
          ? await db
              .selectDistinct({ id: membership.userId })
              .from(membership)
              .where(
                and(inArray(membership.workspaceId, myWs), inArray(membership.userId, userIds)),
              )
          : [];
        for (const r of reachable) known.add(r.id);
        known.add(me.id);
        if (userIds.some((u) => !known.has(u))) {
          throw new HttpError(
            400,
            'invalid_input',
            'Diese Person kann hier nicht hinzugefügt werden.',
          );
        }
      }

      await db.transaction(async (tx) => {
        await tx
          .update(page)
          .set({ restricted: access.owner ? false : input.restricted })
          .where(eq(page.id, id));
        // Freigabe an die ganze Instanz (Snippets) bleibt; sie wird hier nicht verwaltet.
        await tx
          .delete(pagePermission)
          .where(
            and(
              eq(pagePermission.pageId, id),
              ne(pagePermission.subjectType, INSTANCE_GRANT.subjectType),
            ),
          );
        if (list.length) {
          await tx
            .insert(pagePermission)
            .values(list.map((g) => ({ pageId: id, ...g, createdById: me.id })));
        }
      });
      collab.closeConnections(id);
      await audit(db, {
        actorId: me.id,
        action: 'seite_freigabe_geaendert',
        workspaceId: self.workspaceId,
        targetId: id,
        details: { titel: self.title, eingeschraenkt: input.restricted, freigaben: list.length },
      });
      return { ok: true };
    });

    /* ---------------------------- Versionen --------------------------- */

    /* Vorschaubild eines Canvas (PNG, vom Browser erzeugt) */
    app.addContentTypeParser(
      'image/png',
      { parseAs: 'buffer', bodyLimit: 1024 * 1024 },
      (_r, body, done) => done(null, body),
    );
    app.put<IdParams>('/pages/:id/preview', async (request) => {
      const access = await requirePage(db, current(request), request.params.id, 'edit');
      const body = request.body;
      const png = Buffer.isBuffer(body) && body.subarray(0, 8).equals(PNG_MAGIC);
      if (access.chain[0]!.kind !== 'canvas' || !png) {
        throw new HttpError(400, 'invalid_input', 'Nur PNG-Vorschau für einen Canvas.');
      }
      await db.update(page).set({ preview: body }).where(eq(page.id, request.params.id));
      return { ok: true };
    });
    app.get<IdParams>('/pages/:id/preview', async (request, reply) => {
      await requirePage(db, current(request), request.params.id, 'read');
      const [row] = await db
        .select({ preview: page.preview })
        .from(page)
        .where(eq(page.id, request.params.id));
      if (!row?.preview) throw new HttpError(404, 'not_found', 'Keine Vorschau.');
      return reply
        .header('Content-Type', 'image/png')
        .header('Cache-Control', 'private, no-cache')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .send(Buffer.from(row.preview));
    });

    app.get<IdParams>('/pages/:id/versions', async (request): Promise<PageVersionDto[]> => {
      await requirePage(db, current(request), request.params.id, 'read');
      const rows = await db
        .select({
          id: pageVersion.id,
          createdAt: pageVersion.createdAt,
          authorIds: pageVersion.authorIds,
          restoredFrom: pageVersion.restoredFrom,
        })
        .from(pageVersion)
        .where(eq(pageVersion.pageId, request.params.id))
        .orderBy(desc(pageVersion.createdAt))
        .limit(200);
      const names = await userNames(rows.flatMap((r) => r.authorIds));
      return rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        authors: r.authorIds.map((a) => names.get(a) ?? '–'),
        restoredFrom: r.restoredFrom?.toISOString() ?? null,
      }));
    });

    /* Aktuellen Stand als Version sichern, bevor eine ältere wiederhergestellt wird. */
    app.post<IdParams & { Body: { versionId?: unknown } | null }>(
      '/pages/:id/versions',
      async (request) => {
        const me = current(request);
        const access = await requirePage(db, me, request.params.id, 'edit');
        if (access.chain[0]!.kind === 'canvas') {
          throw new HttpError(400, 'invalid_input', 'Ein Canvas hat keine Versionen.');
        }
        // Version, die gleich wiederhergestellt wird (für die Bezeichnung im Verlauf).
        const versionId = request.body?.versionId;
        let restoredFrom: Date | null = null;
        if (typeof versionId === 'string') {
          const [v] = await db
            .select({ createdAt: pageVersion.createdAt })
            .from(pageVersion)
            .where(and(eq(pageVersion.id, versionId), eq(pageVersion.pageId, request.params.id)));
          if (!v) throw new HttpError(404, 'not_found', 'Version nicht gefunden.');
          restoredFrom = v.createdAt;
        }
        const created = await collab.snapshot(request.params.id, me.id, restoredFrom);
        return { ok: true, created };
      },
    );

    app.get<{ Params: { id: string; versionId: string } }>(
      '/pages/:id/versions/:versionId',
      async (request): Promise<PageVersionDetailDto> => {
        await requirePage(db, current(request), request.params.id, 'read');
        const [row] = await db
          .select()
          .from(pageVersion)
          .where(
            and(
              eq(pageVersion.id, request.params.versionId),
              eq(pageVersion.pageId, request.params.id),
            ),
          );
        if (!row) throw new HttpError(404, 'not_found', 'Version nicht gefunden.');
        const names = await userNames(row.authorIds);
        return {
          id: row.id,
          createdAt: row.createdAt.toISOString(),
          authors: row.authorIds.map((a) => names.get(a) ?? '–'),
          restoredFrom: row.restoredFrom?.toISOString() ?? null,
          title: row.title,
          content: row.content,
        };
      },
    );

    /* ------------------------------ Suche ----------------------------- */

    app.get<{ Querystring: { q?: string } }>(
      '/search',
      async (request): Promise<SearchHitDto[]> => {
        const me = current(request);
        const terms = (request.query.q ?? '')
          .toLowerCase()
          .split(/\s+/)
          .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
          .filter(Boolean)
          .slice(0, 8);
        if (!terms.length) return [];
        const viewer = await loadViewer(db, me);
        const wsIds = [
          ...new Set([...viewer.roles.keys(), ...(await workspacesWithSharesFor(db, viewer))]),
        ];
        if (!wsIds.length) return [];

        const tsquery = terms.map((t) => `${t}:*`).join(' & ');
        const like = terms.map(
          (t) => sql`(${page.title} || ' ' || ${page.contentText}) ilike ${'%' + t + '%'}`,
        );
        const doc = sql`to_tsvector('german', ${page.title} || ' ' || ${page.contentText})`;
        const query = sql`to_tsquery('german', ${tsquery})`;
        const hits = await db
          .select({
            id: page.id,
            title: page.title,
            icon: page.icon,
            workspaceId: page.workspaceId,
            workspaceName: workspace.name,
            snippet: sql<string>`ts_headline('german', ${page.contentText}, ${query}, 'MaxWords=18, MinWords=6, StartSel=«, StopSel=», MaxFragments=1')`,
          })
          .from(page)
          .innerJoin(workspace, eq(workspace.id, page.workspaceId))
          .where(
            and(
              inArray(page.workspaceId, wsIds),
              isNull(page.deletedAt),
              sql`(${doc} @@ ${query} or (${sql.join(like, sql` and `)}))`,
            ),
          )
          .orderBy(
            desc(
              sql`ts_rank(${doc}, ${query}) + case when ${page.title} ilike ${'%' + terms[0] + '%'} then 1 else 0 end`,
            ),
            desc(page.updatedAt),
          )
          .limit(60);
        if (!hits.length) return [];

        const { rows, grants } = await loadWorkspacePages(db, [
          ...new Set(hits.map((h) => h.workspaceId)),
        ]);
        const levels = resolveLevels(rows, grants, viewer);
        return hits
          .filter((h) => atLeast(levels.get(h.id)?.level ?? 'none', 'read'))
          .slice(0, 20)
          .map((h) => ({ ...h, snippet: h.snippet.replace(/\s+/g, ' ').trim() }));
      },
    );

    /** Seiten-Titel für Verweise im Editor (nur sichtbare). */
    app.post('/pages/titles', async (request) => {
      const me = current(request);
      const ids = (request.body as { ids?: unknown })?.ids;
      if (!Array.isArray(ids) || ids.length > 200 || !ids.every((i) => typeof i === 'string')) {
        throw new HttpError(400, 'invalid_input', 'Ungültige Eingabe.');
      }
      if (!ids.length) return {};
      const viewer = await loadViewer(db, me);
      const found = await db
        .selectDistinct({ workspaceId: page.workspaceId })
        .from(page)
        .where(and(inArray(page.id, ids as string[]), isNull(page.deletedAt)));
      const { rows, grants } = await loadWorkspacePages(
        db,
        found.map((f) => f.workspaceId),
      );
      const levels = resolveLevels(rows, grants, viewer);
      const wanted = new Set(ids as string[]);
      const out: Record<string, { title: string; icon: string | null; workspaceId: string }> = {};
      for (const r of rows) {
        if (wanted.has(r.id) && atLeast(levels.get(r.id)!.level, 'read')) {
          out[r.id] = { title: r.title, icon: r.icon, workspaceId: r.workspaceId };
        }
      }
      return out;
    });
  };
