import {
  costCategoryInput,
  costCategoryPatch,
  costItemInput,
  equalShares,
  splitCents,
  type CostCategoryDto,
  type CostItemDto,
  type CostSetupDto,
  type FileDto,
  type Shares,
} from '@team-app/shared';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import { costCategory, costItem, file, user, workspace } from '../db/schema.js';
import { getRole, HttpError, type CurrentUser } from '../lib/access.js';
import { filePath, MAX_FILE_BYTES } from '../lib/files.js';
import { newId } from '../lib/ids.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const DEFAULTS = [
  'Miete',
  'Nebenkosten',
  'Strom',
  'Internet und Telefon',
  'Reinigung',
  'Büromaterial',
  'Küche und Getränke',
  'Sonstiges',
];

const range = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** Parteien: alle Büro-Workspaces der Instanz, nach Name. */
async function parties(db: Db) {
  return db
    .select({ id: workspace.id, name: workspace.name })
    .from(workspace)
    .where(eq(workspace.kind, 'partei'))
    .orderBy(asc(workspace.name));
}

/** Schlüssel prüfen: nur bekannte Parteien. */
function checkShares(shares: Shares, ids: Set<string>) {
  if (Object.keys(shares).some((k) => !ids.has(k))) {
    throw new HttpError(400, 'invalid', 'Unbekannte Partei im Schlüssel.');
  }
}

/** Kosten im gemeinsamen Workspace: alle erfassen und sehen, Schlüssel nur Admins (D5). */
export const costRoutes =
  ({ db, env }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /** Mitglied eines gemeinsamen Workspaces (sonst 404). */
    const shared = async (me: CurrentUser, wsId: string) => {
      const role = await getRole(db, wsId, me.id);
      const [ws] = await db.select().from(workspace).where(eq(workspace.id, wsId));
      if (!role || !ws) throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
      if (ws.kind !== 'gemeinsam') {
        throw new HttpError(400, 'invalid', 'Kosten werden im gemeinsamen Workspace erfasst.');
      }
      return role === 'admin';
    };
    const adminOnly = () =>
      new HttpError(403, 'forbidden', 'Kostenarten und Schlüssel pflegen nur Admins.');

    const listCategories = async (wsId: string): Promise<CostCategoryDto[]> => {
      let rows = await db
        .select()
        .from(costCategory)
        .where(eq(costCategory.workspaceId, wsId))
        .orderBy(asc(costCategory.position));
      if (!rows.length) {
        const shares = equalShares((await parties(db)).map((p) => p.id));
        await db.insert(costCategory).values(
          DEFAULTS.map((name, i) => ({
            id: newId(),
            workspaceId: wsId,
            name,
            shares,
            position: i,
          })),
        );
        rows = await db
          .select()
          .from(costCategory)
          .where(eq(costCategory.workspaceId, wsId))
          .orderBy(asc(costCategory.position));
      }
      return rows.map((c) => ({
        id: c.id,
        name: c.name,
        shares: c.shares,
        active: c.active,
        position: c.position,
      }));
    };

    app.get<IdParams>('/workspaces/:id/costs/setup', async (request): Promise<CostSetupDto> => {
      const isAdmin = await shared(current(request), request.params.id);
      return {
        parties: await parties(db),
        categories: await listCategories(request.params.id),
        isAdmin,
      };
    });

    /* ----------------------------- Kostenarten ----------------------------- */

    app.post<IdParams>('/workspaces/:id/cost-categories', async (request, reply) => {
      const wsId = request.params.id;
      if (!(await shared(current(request), wsId))) throw adminOnly();
      const input = costCategoryInput.parse(request.body);
      const ids = (await parties(db)).map((p) => p.id);
      const shares = input.shares ?? equalShares(ids);
      checkShares(shares, new Set(ids));
      const [last] = await db
        .select({ max: sql<number | null>`max(${costCategory.position})` })
        .from(costCategory)
        .where(eq(costCategory.workspaceId, wsId));
      const id = newId();
      await db.insert(costCategory).values({
        id,
        workspaceId: wsId,
        name: input.name,
        shares,
        position: (last?.max ?? -1) + 1,
      });
      reply.status(201);
      return { id };
    });

    const loadCategory = async (me: CurrentUser, id: string) => {
      const [c] = await db.select().from(costCategory).where(eq(costCategory.id, id));
      if (!c) throw new HttpError(404, 'not_found', 'Kostenart nicht gefunden.');
      if (!(await shared(me, c.workspaceId))) throw adminOnly();
      return c;
    };

    app.patch<IdParams>('/cost-categories/:id', async (request) => {
      const c = await loadCategory(current(request), request.params.id);
      const input = costCategoryPatch.parse(request.body);
      if (input.shares) checkShares(input.shares, new Set((await parties(db)).map((p) => p.id)));
      await db.update(costCategory).set(input).where(eq(costCategory.id, c.id));
      return { ok: true };
    });

    app.delete<IdParams>('/cost-categories/:id', async (request) => {
      const c = await loadCategory(current(request), request.params.id);
      const [used] = await db
        .select({ id: costItem.id })
        .from(costItem)
        .where(eq(costItem.categoryId, c.id))
        .limit(1);
      if (used) {
        await db.update(costCategory).set({ active: false }).where(eq(costCategory.id, c.id));
        return { deactivated: true };
      }
      await db.delete(costCategory).where(eq(costCategory.id, c.id));
      return { deactivated: false };
    });

    /* ------------------------------- Posten ------------------------------- */

    app.get<IdParams>('/workspaces/:id/costs', async (request): Promise<CostItemDto[]> => {
      const me = current(request);
      const wsId = request.params.id;
      const isAdmin = await shared(me, wsId);
      const { from, to } = range.parse(request.query);
      const cats = new Map(
        (await db.select().from(costCategory).where(eq(costCategory.workspaceId, wsId))).map(
          (c) => [c.id, c],
        ),
      );
      const rows = await db
        .select({ i: costItem, creator: user.name, fileName: file.name })
        .from(costItem)
        .leftJoin(user, eq(user.id, costItem.createdBy))
        .leftJoin(file, eq(file.id, costItem.receiptId))
        .where(and(eq(costItem.workspaceId, wsId), gte(costItem.day, from), lte(costItem.day, to)))
        .orderBy(asc(costItem.day), asc(costItem.createdAt));
      return rows.map(({ i, creator, fileName }) => {
        const shares = i.shares ?? (i.categoryId ? cats.get(i.categoryId)?.shares : null) ?? {};
        return {
          id: i.id,
          day: i.day,
          amount: i.amount,
          categoryId: i.categoryId,
          paidBy: i.paidBy,
          shares,
          custom: i.shares !== null,
          split: splitCents(i.amount, shares),
          receipt:
            i.receiptId && fileName
              ? { id: i.receiptId, name: fileName, url: `/api/files/${i.receiptId}` }
              : null,
          note: i.note,
          createdBy: i.createdBy ? { id: i.createdBy, name: creator ?? '–' } : null,
          canEdit: i.createdBy === me.id || isAdmin,
        };
      });
    });

    /** Eingabe prüfen: Kostenart im Workspace, Partei bekannt, Beleg im Workspace. */
    const validate = async (wsId: string, isAdmin: boolean, body: unknown) => {
      const input = costItemInput.parse(body);
      const [cat] = await db
        .select({ id: costCategory.id })
        .from(costCategory)
        .where(and(eq(costCategory.id, input.categoryId), eq(costCategory.workspaceId, wsId)));
      if (!cat) throw new HttpError(400, 'invalid', 'Kostenart nicht gefunden.');
      const ids = new Set((await parties(db)).map((p) => p.id));
      if (!ids.has(input.paidBy)) throw new HttpError(400, 'invalid', 'Partei nicht gefunden.');
      if (input.shares) {
        if (!isAdmin) throw adminOnly();
        checkShares(input.shares, ids);
      }
      if (input.receiptId) {
        const [f] = await db
          .select({ id: file.id })
          .from(file)
          .where(and(eq(file.id, input.receiptId), eq(file.workspaceId, wsId)));
        if (!f) throw new HttpError(400, 'invalid', 'Beleg nicht gefunden.');
      }
      return input;
    };

    app.post<IdParams>('/workspaces/:id/costs', async (request, reply) => {
      const me = current(request);
      const wsId = request.params.id;
      const isAdmin = await shared(me, wsId);
      const input = await validate(wsId, isAdmin, request.body);
      const id = newId();
      await db.insert(costItem).values({
        id,
        workspaceId: wsId,
        day: input.day,
        amount: input.amount,
        categoryId: input.categoryId,
        paidBy: input.paidBy,
        shares: input.shares ?? null,
        receiptId: input.receiptId ?? null,
        note: input.note ?? '',
        createdBy: me.id,
      });
      reply.status(201);
      return { id };
    });

    const editable = async (me: CurrentUser, id: string) => {
      const [i] = await db.select().from(costItem).where(eq(costItem.id, id));
      if (!i) throw new HttpError(404, 'not_found', 'Posten nicht gefunden.');
      const isAdmin = await shared(me, i.workspaceId);
      if (i.createdBy !== me.id && !isAdmin) {
        throw new HttpError(403, 'forbidden', 'Nur eigene Posten, außer als Admin.');
      }
      return { i, isAdmin };
    };

    app.put<IdParams>('/costs/:id', async (request) => {
      const me = current(request);
      const { i, isAdmin } = await editable(me, request.params.id);
      const input = await validate(i.workspaceId, isAdmin, request.body);
      await db
        .update(costItem)
        .set({
          day: input.day,
          amount: input.amount,
          categoryId: input.categoryId,
          paidBy: input.paidBy,
          // Mitglieder können einen abweichenden Schlüssel nicht ändern.
          shares: isAdmin ? (input.shares ?? null) : i.shares,
          receiptId: input.receiptId ?? null,
          note: input.note ?? '',
        })
        .where(eq(costItem.id, i.id));
      return { ok: true };
    });

    app.delete<IdParams>('/costs/:id', async (request) => {
      const { i } = await editable(current(request), request.params.id);
      await db.delete(costItem).where(eq(costItem.id, i.id));
      return { ok: true };
    });

    /** Beleg hochladen (PDF, Bild), gehört zum Workspace. */
    app.post<IdParams>('/workspaces/:id/receipts', async (request, reply): Promise<FileDto> => {
      const me = current(request);
      const wsId = request.params.id;
      await shared(me, wsId);
      const part = await request.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
      if (!part) throw new HttpError(400, 'invalid_input', 'Keine Datei erhalten.');
      const data = await part.toBuffer().catch(() => {
        throw new HttpError(413, 'too_large', 'Die Datei ist größer als 25 MB.');
      });
      const id = newId();
      const path = filePath(env.DATA_DIR, id);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
      const name = (part.filename || 'Beleg').slice(0, 200);
      const mime = (part.mimetype || 'application/octet-stream').slice(0, 100);
      try {
        await db
          .insert(file)
          .values({ id, workspaceId: wsId, name, mime, size: data.length, createdById: me.id });
      } catch (err) {
        await rm(path, { force: true });
        throw err;
      }
      reply.status(201);
      return { id, url: `/api/files/${id}`, name, mime, size: data.length };
    });
  };
