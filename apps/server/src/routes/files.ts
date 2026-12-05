import type { FileDto } from '@team-app/shared';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AppContext } from '../app.js';
import { costItem, file } from '../db/schema.js';
import { getRole, HttpError } from '../lib/access.js';
import { filePath, INLINE_TYPES, MAX_FILE_BYTES } from '../lib/files.js';
import { newId } from '../lib/ids.js';
import { requirePage } from '../lib/pages.js';
import { current, type Guard } from './types.js';

export const fileRoutes =
  ({ db, env }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /** Datei zu einer Seite hochladen (Bild im Editor, Anhang). */
    app.post<{ Params: { id: string } }>(
      '/pages/:id/files',
      async (request, reply): Promise<FileDto> => {
        const me = current(request);
        const access = await requirePage(db, me, request.params.id, 'edit');
        const part = await request.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
        if (!part) throw new HttpError(400, 'invalid_input', 'Keine Datei erhalten.');
        const data = await part.toBuffer().catch(() => {
          throw new HttpError(413, 'too_large', 'Die Datei ist größer als 25 MB.');
        });
        const id = newId();
        const path = filePath(env.DATA_DIR, id);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, data);
        const name = (part.filename || 'Datei').slice(0, 200);
        const mime = (part.mimetype || 'application/octet-stream').slice(0, 100);
        try {
          await db.insert(file).values({
            id,
            workspaceId: access.chain[0]!.workspaceId,
            pageId: access.chain[0]!.id,
            name,
            mime,
            size: data.length,
            createdById: me.id,
          });
        } catch (err) {
          await rm(path, { force: true });
          throw err;
        }
        reply.status(201);
        return { id, url: `/api/files/${id}`, name, mime, size: data.length };
      },
    );

    app.get<{ Params: { id: string } }>('/files/:id', async (request, reply) => {
      const me = current(request);
      const [row] = await db.select().from(file).where(eq(file.id, request.params.id));
      if (!row) throw new HttpError(404, 'not_found', 'Datei nicht gefunden.');
      // Seitendateien nach Seitenrecht. Ohne Seite nur Belege von Kostenposten (für
      // Mitglieder des Workspaces) oder eigene, noch nicht zugeordnete Uploads.
      if (row.pageId) await requirePage(db, me, row.pageId, 'read');
      else {
        const [receipt] = await db
          .select({ id: costItem.id })
          .from(costItem)
          .where(eq(costItem.receiptId, row.id))
          .limit(1);
        const allowed =
          (await getRole(db, row.workspaceId, me.id)) && (receipt || row.createdById === me.id);
        if (!allowed) throw new HttpError(404, 'not_found', 'Datei nicht gefunden.');
      }
      const inline = INLINE_TYPES.has(row.mime);
      reply
        .header('Content-Type', inline ? row.mime : 'application/octet-stream')
        .header('Content-Length', row.size)
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header(
          'Content-Disposition',
          `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        );
      return reply.send(createReadStream(filePath(env.DATA_DIR, row.id)));
    });
  };
