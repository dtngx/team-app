import { atLeast, pageKey, type BacklinkDto, type MentionOptionDto } from '@team-app/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { dbField, page, pageMention, workspace } from '../db/schema.js';
import { readers } from '../lib/mentions.js';
import {
  loadViewer,
  loadWorkspacePages,
  requirePage,
  resolveLevels,
  workspacesWithSharesFor,
} from '../lib/pages.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Trifft, wenn ein Wort (oder der ganze Text) mit der Eingabe beginnt. */
const wordStart = (text: string, q: string) =>
  norm(text).startsWith(q) ||
  norm(text)
    .split(/[\s\-_./]+/)
    .some((w) => w.startsWith(q));

/** @-Auswahl (Personen und Seiten) und „Erwähnt in“. */
export const mentionRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /**
     * Treffer für eine @Erwähnung auf einer Seite: Personen, die die Seite lesen dürfen,
     * und Seiten bzw. Einträge, die die Person selbst lesen darf.
     */
    app.get<IdParams & { Querystring: { q?: string } }>(
      '/pages/:id/mention-options',
      async (request): Promise<MentionOptionDto[]> => {
        const me = current(request);
        const access = await requirePage(db, me, request.params.id, 'comment');
        const q = norm((request.query.q ?? '').trim()).slice(0, 80);

        const people = (await readers(db, access.chain))
          .filter((p) => !q || wordStart(p.name, q) || norm(p.email).startsWith(q))
          .slice(0, q ? 6 : 5)
          .map((p): MentionOptionDto => ({
            key: p.id,
            kind: 'person',
            id: p.id,
            name: p.name,
            detail: p.email,
          }));

        const viewer = access.viewer;
        const wsIds = [
          ...new Set([...viewer.roles.keys(), ...(await workspacesWithSharesFor(db, viewer))]),
        ];
        const { rows, grants } = await loadWorkspacePages(db, wsIds);
        const levels = resolveLevels(rows, grants, viewer);
        const byId = new Map(rows.map((r) => [r.id, r]));
        const wsNames = new Map(
          wsIds.length
            ? (
                await db
                  .select({ id: workspace.id, name: workspace.name })
                  .from(workspace)
                  .where(inArray(workspace.id, wsIds))
              ).map((w) => [w.id, w.name])
            : [],
        );
        const hits = rows
          .filter(
            (r) =>
              r.id !== request.params.id &&
              r.kind !== 'canvas' &&
              (r.title || r.kind === 'row') &&
              atLeast(levels.get(r.id)?.level ?? 'none', 'read') &&
              (!q || wordStart(r.title, q)),
          )
          .sort((a, b) => {
            // Treffer am Wortanfang zuerst, dann zuletzt geändert.
            const sa = q && norm(a.title).startsWith(q) ? 0 : 1;
            const sb = q && norm(b.title).startsWith(q) ? 0 : 1;
            return sa - sb || b.updatedAt.getTime() - a.updatedAt.getTime();
          })
          .slice(0, q ? 8 : 5);
        const pages = hits.map((r): MentionOptionDto => {
          const parent = r.parentId ? byId.get(r.parentId) : undefined;
          return {
            key: pageKey(r.id),
            kind: 'page',
            id: r.id,
            name: r.title || 'Ohne Titel',
            icon: r.icon,
            workspaceId: r.workspaceId,
            detail:
              r.kind === 'row' && parent
                ? parent.title
                : r.workspaceId !== access.chain[0]!.workspaceId
                  ? wsNames.get(r.workspaceId)
                  : undefined,
          };
        });
        return [...people, ...pages];
      },
    );

    /** Seiten und Einträge, die diese Seite erwähnen oder verlinken. */
    app.get<IdParams>('/pages/:id/backlinks', async (request): Promise<BacklinkDto[]> => {
      const me = current(request);
      await requirePage(db, me, request.params.id, 'read');
      const links = await db
        .select({ sourceId: pageMention.sourceId, via: pageMention.via })
        .from(pageMention)
        .where(
          and(eq(pageMention.targetKind, 'page'), eq(pageMention.targetId, request.params.id)),
        );
      if (!links.length) return [];
      const sources = await db
        .select({ workspaceId: page.workspaceId })
        .from(page)
        .where(
          and(
            inArray(
              page.id,
              links.map((l) => l.sourceId),
            ),
            isNull(page.deletedAt),
          ),
        );
      const viewer = await loadViewer(db, me);
      const { rows, grants } = await loadWorkspacePages(db, [
        ...new Set(sources.map((s) => s.workspaceId)),
      ]);
      const levels = resolveLevels(rows, grants, viewer);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const fieldIds = [...new Set(links.map((l) => l.via).filter((v) => v !== 'doc'))];
      const fieldNames = new Map(
        fieldIds.length
          ? (
              await db
                .select({ id: dbField.id, name: dbField.name })
                .from(dbField)
                .where(inArray(dbField.id, fieldIds))
            ).map((f) => [f.id, f.name])
          : [],
      );
      const out = new Map<string, BacklinkDto>();
      for (const l of links) {
        const r = byId.get(l.sourceId);
        if (!r || !atLeast(levels.get(r.id)?.level ?? 'none', 'read')) continue;
        const via = l.via === 'doc' ? null : (fieldNames.get(l.via) ?? null);
        const prev = out.get(r.id);
        if (prev) {
          if (via && !prev.via?.includes(via)) prev.via = prev.via ? `${prev.via}, ${via}` : via;
          continue;
        }
        const parent = r.kind === 'row' && r.parentId ? byId.get(r.parentId) : undefined;
        out.set(r.id, {
          id: r.id,
          title: r.title,
          icon: r.icon,
          workspaceId: r.workspaceId,
          database: parent ? parent.title : null,
          via,
          updatedAt: r.updatedAt.toISOString(),
        });
      }
      return [...out.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  };
