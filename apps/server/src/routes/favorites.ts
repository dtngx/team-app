import { atLeast, favoriteInput, type FavoriteDto, type PageKind } from '@team-app/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { page, pageFavorite, workspace } from '../db/schema.js';
import { loadViewer, loadWorkspacePages, requirePage, resolveLevels } from '../lib/pages.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

/**
 * Persönliche Favoriten in der Seitenleiste. Jede Person sieht nur ihre eigenen, und nur
 * Seiten, die sie (noch) lesen darf; Seiten im Papierkorb fallen heraus.
 */
export const favoriteRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    app.get('/favorites', async (request): Promise<FavoriteDto[]> => {
      const me = current(request);
      const favs = await db
        .select({
          pageId: pageFavorite.pageId,
          position: pageFavorite.position,
          workspaceId: page.workspaceId,
        })
        .from(pageFavorite)
        .innerJoin(page, eq(page.id, pageFavorite.pageId))
        .where(eq(pageFavorite.userId, me.id));
      if (!favs.length) return [];
      const viewer = await loadViewer(db, me);
      const wsIds = [...new Set(favs.map((f) => f.workspaceId))];
      // Rechte brauchen die Vorfahren: ganze Workspaces laden (wie im Seitenbaum).
      const { rows, grants } = await loadWorkspacePages(db, wsIds);
      const levels = resolveLevels(rows, grants, viewer);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const names = new Map(
        (
          await db
            .select({ id: workspace.id, name: workspace.name })
            .from(workspace)
            .where(inArray(workspace.id, wsIds))
        ).map((w) => [w.id, w.name]),
      );
      return favs
        .filter((f) => {
          const r = byId.get(f.pageId);
          return r && atLeast(levels.get(r.id)!.level, 'read');
        })
        .map((f) => {
          const r = byId.get(f.pageId)!;
          return {
            pageId: r.id,
            kind: r.kind as PageKind,
            module: r.module,
            workspaceId: r.workspaceId,
            workspaceName: names.get(r.workspaceId) ?? '',
            title: r.title,
            icon: r.icon,
            position: f.position,
          };
        })
        .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
    });

    /** Anheften oder (mit position) umsortieren. */
    app.put<IdParams>('/favorites/:id', async (request) => {
      const me = current(request);
      const input = favoriteInput.parse(request.body ?? {});
      await requirePage(db, me, request.params.id, 'read');
      let position = input.position;
      if (position === undefined) {
        const [row] = await db
          .select({ max: sql<number | null>`max(${pageFavorite.position})` })
          .from(pageFavorite)
          .where(eq(pageFavorite.userId, me.id));
        position = (row?.max ?? 0) + 1;
      }
      await db
        .insert(pageFavorite)
        .values({ userId: me.id, pageId: request.params.id, position })
        .onConflictDoUpdate({
          target: [pageFavorite.userId, pageFavorite.pageId],
          set: input.position === undefined ? { userId: me.id } : { position },
        });
      return { ok: true };
    });

    app.delete<IdParams>('/favorites/:id', async (request) => {
      const me = current(request);
      await db
        .delete(pageFavorite)
        .where(and(eq(pageFavorite.userId, me.id), eq(pageFavorite.pageId, request.params.id)));
      return { ok: true };
    });
  };
