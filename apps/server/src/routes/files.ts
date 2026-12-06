import type { FileDto } from '@team-app/shared';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname } from 'node:path';
import type { AppContext } from '../app.js';
import { costItem, file } from '../db/schema.js';
import { getRole, HttpError } from '../lib/access.js';
import {
  filePath,
  INLINE_TYPES,
  MAX_FILE_BYTES,
  MAX_VIDEO_BYTES,
  VIDEO_TYPES,
} from '../lib/files.js';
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
        const part = await request.file({ limits: { fileSize: MAX_VIDEO_BYTES, files: 1 } });
        if (!part) throw new HttpError(400, 'invalid_input', 'Keine Datei erhalten.');
        const mime = (part.mimetype || 'application/octet-stream').slice(0, 100);
        const video = VIDEO_TYPES.has(mime);
        const limit = video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
        const tooLarge = () =>
          new HttpError(
            413,
            'too_large',
            video ? 'Das Video ist größer als 500 MB.' : 'Die Datei ist größer als 25 MB.',
          );
        const id = newId();
        const path = filePath(env.DATA_DIR, id);
        await mkdir(dirname(path), { recursive: true });
        // Direkt auf die Platte schreiben (Videos können groß sein), Größe dabei prüfen.
        let size = 0;
        const counter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            size += chunk.length;
            cb(size > limit ? tooLarge() : null, chunk);
          },
        });
        try {
          await pipeline(part.file, counter, createWriteStream(path));
          if (part.file.truncated) throw tooLarge();
        } catch (err) {
          await rm(path, { force: true });
          throw err instanceof HttpError || !part.file.truncated ? err : tooLarge();
        }
        const name = (part.filename || 'Datei').slice(0, 200);
        try {
          await db.insert(file).values({
            id,
            workspaceId: access.chain[0]!.workspaceId,
            pageId: access.chain[0]!.id,
            name,
            mime,
            size,
            createdById: me.id,
          });
        } catch (err) {
          await rm(path, { force: true });
          throw err;
        }
        reply.status(201);
        return { id, url: `/api/files/${id}`, name, mime, size };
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
      reply.header('Accept-Ranges', 'bytes');
      // Teilbereiche für Videos (Vorspulen, Safari verlangt das).
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ''));
      if (range && (range[1] || range[2])) {
        const total = row.size;
        let start = range[1] ? Number(range[1]) : total - Number(range[2]);
        let end = range[1] && range[2] ? Number(range[2]) : total - 1;
        start = Math.max(0, start);
        end = Math.min(end, total - 1);
        if (start > end || start >= total) {
          return reply.status(416).header('Content-Range', `bytes */${total}`).send();
        }
        reply
          .status(206)
          .header('Content-Range', `bytes ${start}-${end}/${total}`)
          .header('Content-Length', end - start + 1);
        return reply.send(createReadStream(filePath(env.DATA_DIR, row.id), { start, end }));
      }
      return reply.send(createReadStream(filePath(env.DATA_DIR, row.id)));
    });
  };
