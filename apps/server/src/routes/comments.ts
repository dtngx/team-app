import {
  atLeast,
  commentCreateInput,
  commentInput,
  type CanvasAnchor,
  mentionPattern,
  type CommentDto,
  type NotificationDto,
  type PageKind,
  type RefOptionDto,
} from '@team-app/shared';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import { membership, notification, page, pageComment, pagePermission, user } from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { levelFor, loadChain, requirePage, type Chain, type Viewer } from '../lib/pages.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const mentionIds = (body: string) => [
  ...new Set([...body.matchAll(mentionPattern)].map((m) => m[1]!)),
];

async function viewerOf(db: Db, userId: string): Promise<Viewer> {
  const rows = await db
    .select({ workspaceId: membership.workspaceId, role: membership.role })
    .from(membership)
    .where(eq(membership.userId, userId));
  return { userId, roles: new Map(rows.map((r) => [r.workspaceId, r.role as 'admin' | 'member'])) };
}

/**
 * Personen, die eine Seite lesen dürfen (für @Erwähnungen): Mitglieder des Workspaces
 * und alle, an die die Seite oder eine darüber geteilt ist.
 */
async function readers(db: Db, chain: Chain) {
  const ws = new Set([chain[0]!.workspaceId]);
  const direct = new Set<string>();
  const grants = await db
    .select()
    .from(pagePermission)
    .where(
      inArray(
        pagePermission.pageId,
        chain.map((c) => c.id),
      ),
    );
  for (const g of grants) (g.subjectType === 'workspace' ? ws : direct).add(g.subjectId);
  const members = await db
    .select({ userId: membership.userId })
    .from(membership)
    .where(inArray(membership.workspaceId, [...ws]));
  const ids = [...new Set([...members.map((m) => m.userId), ...direct])];
  if (!ids.length) return [];
  const people = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(and(inArray(user.id, ids), isNull(user.disabledAt)))
    .orderBy(asc(user.name));
  const out: typeof people = [];
  for (const p of people) {
    const level = await levelFor(db, await viewerOf(db, p.id), chain);
    if (atLeast(level.level, 'read')) out.push(p);
  }
  return out;
}

async function names(db: Db, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Kommentare an Seiten und Erwähnungen mit Benachrichtigung. */
export const commentRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    app.get<IdParams>('/pages/:id/comments', async (request): Promise<CommentDto[]> => {
      const me = current(request);
      const access = await requirePage(db, me, request.params.id, 'read');
      const rows = await db
        .select({
          id: pageComment.id,
          body: pageComment.body,
          createdAt: pageComment.createdAt,
          editedAt: pageComment.editedAt,
          parentId: pageComment.parentId,
          anchor: pageComment.anchor,
          authorId: pageComment.authorId,
          authorName: user.name,
        })
        .from(pageComment)
        .leftJoin(user, eq(user.id, pageComment.authorId))
        .where(eq(pageComment.pageId, request.params.id))
        .orderBy(asc(pageComment.createdAt));
      const mentioned = await names(db, [...new Set(rows.flatMap((r) => mentionIds(r.body)))]);
      return rows.map((r) => ({
        id: r.id,
        author: r.authorId ? { id: r.authorId, name: r.authorName ?? '–' } : null,
        body: r.body,
        mentions: Object.fromEntries(
          mentionIds(r.body).map((id) => [id, mentioned.get(id) ?? 'Unbekannt']),
        ),
        parentId: r.parentId,
        anchor: (r.anchor as CanvasAnchor | null) ?? null,
        createdAt: r.createdAt.toISOString(),
        editedAt: r.editedAt?.toISOString() ?? null,
        canEdit: r.authorId === me.id,
        canDelete: r.authorId === me.id || atLeast(access.level, 'full'),
      }));
    });

    /** Personen, die erwähnt werden können (dürfen die Seite lesen). */
    app.get<IdParams>('/pages/:id/mentionable', async (request): Promise<RefOptionDto[]> => {
      const access = await requirePage(db, current(request), request.params.id, 'comment');
      return (await readers(db, access.chain)).map((p) => ({
        id: p.id,
        name: p.name,
        detail: p.email,
      }));
    });

    /** Erwähnte Personen benachrichtigen, sofern sie die Seite lesen dürfen. */
    const notify = async (
      pageId: string,
      chain: Chain,
      commentId: string,
      actorId: string,
      ids: string[],
    ) => {
      const targets = ids.filter((id) => id !== actorId);
      if (!targets.length) return;
      const allowed = new Set((await readers(db, chain)).map((p) => p.id));
      const values = targets
        .filter((id) => allowed.has(id))
        .map((userId) => ({ id: newId(), userId, kind: 'mention', pageId, commentId, actorId }));
      if (values.length) await db.insert(notification).values(values);
    };

    app.post<IdParams>('/pages/:id/comments', async (request, reply) => {
      const me = current(request);
      const access = await requirePage(db, me, request.params.id, 'comment');
      const { body, parentId, anchor } = commentCreateInput.parse(request.body);
      if (parentId) {
        const [parent] = await db
          .select({ pageId: pageComment.pageId, parentId: pageComment.parentId })
          .from(pageComment)
          .where(eq(pageComment.id, parentId));
        if (!parent || parent.pageId !== request.params.id || parent.parentId) {
          throw new HttpError(400, 'bad_parent', 'Antwort passt nicht zu diesem Kommentar.');
        }
      }
      if (anchor && (parentId || access.chain[0]!.kind !== 'canvas')) {
        throw new HttpError(400, 'bad_anchor', 'Ein Ort ist nur im Canvas möglich.');
      }
      const id = newId();
      await db.insert(pageComment).values({
        id,
        pageId: request.params.id,
        authorId: me.id,
        body,
        parentId: parentId ?? null,
        anchor: anchor ?? null,
      });
      await notify(request.params.id, access.chain, id, me.id, mentionIds(body));
      reply.status(201);
      return { id };
    });

    const loadComment = async (id: string) => {
      const [c] = await db.select().from(pageComment).where(eq(pageComment.id, id));
      if (!c) throw new HttpError(404, 'not_found', 'Kommentar nicht gefunden.');
      return c;
    };

    app.patch<IdParams>('/comments/:id', async (request) => {
      const me = current(request);
      const c = await loadComment(request.params.id);
      const access = await requirePage(db, me, c.pageId, 'comment');
      if (c.authorId !== me.id) {
        throw new HttpError(403, 'forbidden', 'Nur eigene Kommentare lassen sich bearbeiten.');
      }
      const { body } = commentInput.parse(request.body);
      await db
        .update(pageComment)
        .set({ body, editedAt: new Date() })
        .where(eq(pageComment.id, c.id));
      // Nur neu Erwähnte benachrichtigen.
      const before = new Set(mentionIds(c.body));
      await notify(
        c.pageId,
        access.chain,
        c.id,
        me.id,
        mentionIds(body).filter((x) => !before.has(x)),
      );
      return { ok: true };
    });

    app.delete<IdParams>('/comments/:id', async (request) => {
      const me = current(request);
      const c = await loadComment(request.params.id);
      const access = await requirePage(db, me, c.pageId, 'read');
      if (c.authorId !== me.id && !atLeast(access.level, 'full')) {
        throw new HttpError(403, 'forbidden', 'Dafür fehlt dir das Recht.');
      }
      await db.delete(pageComment).where(eq(pageComment.id, c.id));
      return { ok: true };
    });

    /* ------------------------ Benachrichtigungen ------------------------ */

    app.get('/notifications', async (request): Promise<NotificationDto[]> => {
      const me = current(request);
      const rows = await db
        .select({
          id: notification.id,
          kind: notification.kind,
          createdAt: notification.createdAt,
          readAt: notification.readAt,
          pageId: page.id,
          title: page.title,
          icon: page.icon,
          pageKind: page.kind,
          workspaceId: page.workspaceId,
          actorId: notification.actorId,
          actorName: user.name,
          body: pageComment.body,
          commentId: pageComment.id,
          parentId: pageComment.parentId,
        })
        .from(notification)
        .innerJoin(page, eq(page.id, notification.pageId))
        .leftJoin(user, eq(user.id, notification.actorId))
        .leftJoin(pageComment, eq(pageComment.id, notification.commentId))
        .where(and(eq(notification.userId, me.id), isNull(page.deletedAt)))
        .orderBy(desc(notification.createdAt))
        .limit(50);
      // Nur, was die Person (noch) lesen darf.
      const viewer = await viewerOf(db, me.id);
      const visible: typeof rows = [];
      for (const r of rows) {
        const chain = await loadChain(db, r.pageId);
        if (chain.length && atLeast((await levelFor(db, viewer, chain)).level, 'read'))
          visible.push(r);
      }
      const mentioned = await names(db, [
        ...new Set(visible.flatMap((r) => mentionIds(r.body ?? ''))),
      ]);
      return visible.map((r) => {
        const text = (r.body ?? '').replace(
          mentionPattern,
          (_, id: string) => `@${mentioned.get(id) ?? 'Unbekannt'}`,
        );
        return {
          id: r.id,
          kind: 'mention',
          page: {
            id: r.pageId,
            title: r.title,
            workspaceId: r.workspaceId,
            icon: r.icon,
            kind: r.pageKind as PageKind,
          },
          actor: r.actorId ? { id: r.actorId, name: r.actorName ?? '–' } : null,
          excerpt: text.length > 160 ? `${text.slice(0, 157)}…` : text,
          threadId: r.parentId ?? r.commentId ?? null,
          createdAt: r.createdAt.toISOString(),
          read: r.readAt !== null,
        };
      });
    });

    /** Als gelesen markieren: bestimmte oder alle. */
    app.post('/notifications/read', async (request) => {
      const me = current(request);
      const ids = (request.body as { ids?: unknown } | undefined)?.ids;
      const only = Array.isArray(ids)
        ? ids.filter((x): x is string => typeof x === 'string')
        : null;
      await db
        .update(notification)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notification.userId, me.id),
            isNull(notification.readAt),
            ...(only ? [inArray(notification.id, only.length ? only : [''])] : []),
          ),
        );
      return { ok: true };
    });
  };
