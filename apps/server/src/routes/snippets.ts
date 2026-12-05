import { atLeast, snippetCreateInput, snippetShareInput, type SnippetDto } from '@team-app/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import * as Y from 'yjs';
import type { AppContext } from '../app.js';
import { page, pagePermission, user } from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { loadViewer, requirePage, resolveLevels } from '../lib/pages.js';
import { jsonToText, jsonToYdoc, ydocToJson, type PmNode } from '../lib/ydoc.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

/** Klartext in Absätze (ProseMirror-JSON). */
const textToJson = (text: string): PmNode => ({
  type: 'doc',
  content: text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' },
    ),
});

/**
 * Snippets: wiederverwendbare Bausteine. Technisch Seiten der Art „snippet“ (gleicher Editor,
 * gleiche Rechte): persönlich (nur für mich) oder mit dem Workspace geteilt (alle Mitglieder
 * können sie nutzen und bearbeiten).
 */
export const snippetRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /** Alle Snippets, die ich nutzen darf (eigene und geteilte meiner Workspaces). */
    app.get('/snippets', async (request): Promise<SnippetDto[]> => {
      const me = current(request);
      const viewer = await loadViewer(db, me);
      const wsIds = [...viewer.roles.keys()];
      if (!wsIds.length) return [];
      const rows = await db
        .select({
          id: page.id,
          workspaceId: page.workspaceId,
          parentId: page.parentId,
          ownerId: page.ownerId,
          restricted: page.restricted,
          createdById: page.createdById,
          title: page.title,
          contentText: page.contentText,
          updatedAt: page.updatedAt,
          ownerName: user.name,
        })
        .from(page)
        .leftJoin(user, eq(user.id, page.createdById))
        .where(
          and(eq(page.kind, 'snippet'), inArray(page.workspaceId, wsIds), isNull(page.deletedAt)),
        );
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
      const levels = resolveLevels(rows, grants, viewer);
      return rows
        .filter((r) => atLeast(levels.get(r.id)!.level, 'read'))
        .map((r) => ({
          id: r.id,
          title: r.title,
          workspaceId: r.workspaceId,
          shared: r.ownerId === null,
          owner: r.createdById ? { id: r.createdById, name: r.ownerName ?? '–' } : null,
          text: r.contentText.slice(0, 2000),
          updatedAt: r.updatedAt.toISOString(),
          canEdit: atLeast(levels.get(r.id)!.level, 'edit'),
        }))
        .sort((a, b) => a.title.localeCompare(b.title, 'de'));
    });

    /** Inhalt zum Einfügen: ProseMirror-JSON und Klartext. */
    app.get<IdParams>('/snippets/:id/content', async (request) => {
      const access = await requirePage(db, current(request), request.params.id, 'read');
      if (access.chain[0]!.kind !== 'snippet') {
        throw new HttpError(404, 'not_found', 'Snippet nicht gefunden.');
      }
      const [row] = await db
        .select({ ydoc: page.ydoc, text: page.contentText })
        .from(page)
        .where(eq(page.id, request.params.id));
      const doc = new Y.Doc();
      if (row?.ydoc) Y.applyUpdate(doc, row.ydoc);
      const json = ydocToJson(doc);
      doc.destroy();
      return { json, text: row?.text ?? '' };
    });

    /** Neues Snippet, optional gleich mit Inhalt (aus einer Markierung oder als Text). */
    app.post('/snippets', async (request, reply) => {
      const me = current(request);
      const input = snippetCreateInput.parse(request.body);
      const viewer = await loadViewer(db, me);
      if (!viewer.roles.has(input.workspaceId)) {
        throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
      }
      const json: PmNode = input.content
        ? ((input.content.type === 'doc'
            ? input.content
            : { type: 'doc', content: [input.content] }) as PmNode)
        : textToJson(input.text ?? '');
      const doc = jsonToYdoc(json);
      const id = newId();
      await db.insert(page).values({
        id,
        workspaceId: input.workspaceId,
        ownerId: input.shared ? null : me.id,
        kind: 'snippet',
        title: input.title,
        ydoc: Y.encodeStateAsUpdate(doc),
        contentText: jsonToText(ydocToJson(doc)),
        createdById: me.id,
        updatedById: me.id,
      });
      doc.destroy();
      reply.status(201);
      return { id };
    });

    /** Teilen oder wieder privat machen (wer es angelegt hat oder Vollzugriff hat). */
    app.patch<IdParams>('/snippets/:id/share', async (request) => {
      const me = current(request);
      const { shared } = snippetShareInput.parse(request.body);
      const access = await requirePage(db, me, request.params.id, 'read');
      const self = access.chain[0]!;
      if (self.kind !== 'snippet') throw new HttpError(404, 'not_found', 'Snippet nicht gefunden.');
      if (self.createdById !== me.id && !atLeast(access.level, 'full')) {
        throw new HttpError(403, 'forbidden', 'Nur wer das Snippet angelegt hat, kann es teilen.');
      }
      await db
        .update(page)
        .set({ ownerId: shared ? null : (self.createdById ?? me.id), updatedAt: new Date() })
        .where(eq(page.id, self.id));
      return { ok: true };
    });
  };
