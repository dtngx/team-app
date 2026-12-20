import {
  atLeast,
  commentCreateInput,
  commentInput,
  type CanvasAnchor,
  mentionKeys,
  mentionsToText,
  type CommentDto,
  type MentionSource,
  type NotificationDto,
  type PageKind,
  type RefOptionDto,
} from '@team-app/shared';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import { dbField, notification, page, pageComment, user } from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { notifyMentioned, readers, resolveMentions, viewerOf } from '../lib/mentions.js';
import { levelFor, loadChain, requirePage } from '../lib/pages.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const mentionIds = (body: string) => mentionKeys(body);
/** Nur Personen (für Benachrichtigungen). */
const personIds = (body: string) => mentionIds(body).filter((k) => !k.startsWith('p:'));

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
      const mentioned = await resolveMentions(
        db,
        access.viewer,
        rows.flatMap((r) => mentionIds(r.body)),
      );
      return rows.map((r) => ({
        id: r.id,
        author: r.authorId ? { id: r.authorId, name: r.authorName ?? '–' } : null,
        body: r.body,
        mentions: Object.fromEntries(
          mentionIds(r.body).flatMap((k) => (mentioned[k] ? [[k, mentioned[k]]] : [])),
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

    const notify = (pageId: string, commentId: string, actorId: string, ids: string[]) =>
      notifyMentioned(db, pageId, null, ids, actorId, commentId);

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
      await notify(request.params.id, id, me.id, personIds(body));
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
      await requirePage(db, me, c.pageId, 'comment');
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
        c.id,
        me.id,
        personIds(body).filter((x) => !before.has(x)),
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
          commentId: notification.commentId,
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
          via: notification.via,
          contentText: page.contentText,
          props: page.props,
          parentId: page.parentId,
          commentParentId: pageComment.parentId,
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
      const mentioned = await resolveMentions(db, viewer, [
        ...visible.flatMap((r) => mentionIds(r.body ?? '')),
        ...visible.flatMap((r) => {
          const v = r.via && r.via !== 'doc' ? r.props[r.via] : null;
          return typeof v === 'string' ? mentionIds(v) : [];
        }),
      ]);
      const fieldIds = [
        ...new Set(visible.flatMap((r) => (r.via && r.via !== 'doc' ? [r.via] : []))),
      ];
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
      const myName = `@${me.name}`;
      return visible.map((r) => {
        const source: MentionSource = r.commentId ? 'comment' : r.via === 'doc' ? 'page' : 'cell';
        let text = '';
        if (r.kind === 'task') text = '';
        else if (source === 'comment') text = mentionsToText(r.body ?? '', mentioned);
        else if (source === 'page') {
          // Zeile mit der Erwähnung aus dem Klartext der Seite.
          const lines = r.contentText.split('\n');
          text = lines.find((l) => l.includes(myName)) ?? '';
        } else {
          const v = r.props[r.via!];
          const name = fieldNames.get(r.via!) ?? '';
          text = typeof v === 'string' ? `${name}: ${mentionsToText(v, mentioned)}` : name;
        }
        return {
          id: r.id,
          kind: r.kind === 'task' ? 'task' : 'mention',
          source,
          page: {
            id: r.pageId,
            title: r.title,
            workspaceId: r.workspaceId,
            icon: r.icon,
            kind: r.pageKind as PageKind,
          },
          actor: r.actorId ? { id: r.actorId, name: r.actorName ?? '–' } : null,
          excerpt: text.length > 160 ? `${text.slice(0, 157)}…` : text,
          threadId: r.commentParentId ?? r.commentId ?? null,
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
