import {
  activityInput,
  timeEntryInput,
  timeEntryPatch,
  type ActivityDto,
  type TimeEntryDto,
  type TimeProjectDto,
  type TimeSummaryDto,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import { activity, timeEntry, user } from '../db/schema.js';
import { getRole, HttpError, type CurrentUser } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { ensureModule } from '../lib/modules.js';
import { moduleRows, selectValue } from '../lib/moduleRows.js';
import { current, type Guard } from './types.js';

type WsParams = { Params: { id: string } };
type IdParams = { Params: { id: string } };

const DEFAULT_ACTIVITIES = [
  'Entwurf',
  'Genehmigungsplanung',
  'Ausführungsplanung',
  'Ausschreibung und Vergabe',
  'Bauüberwachung',
  'Besprechung',
  'Fahrt',
  'Sonstiges',
];

const range = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  user: z.string().max(64).optional(),
});

const notFound = () => new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
const forbidden = () => new HttpError(403, 'forbidden', 'Nur eigene Zeiten, außer als Admin.');

async function role(db: Db, me: CurrentUser, wsId: string): Promise<WorkspaceRole> {
  const r = await getRole(db, wsId, me.id);
  if (!r) throw notFound();
  return r;
}

/** Projekte zur Auswahl: eigene und hierher geteilte, die die Person lesen darf. */
async function projectsFor(db: Db, me: CurrentUser, wsId: string, r: WorkspaceRole) {
  const rows = await moduleRows(db, me.id, wsId, r, 'projekte');
  return rows.map((p): TimeProjectDto => ({
    id: p.id,
    title: p.title,
    icon: p.icon,
    nummer: typeof p.values.nummer === 'string' ? p.values.nummer : '',
    workspaceId: p.workspaceId,
    workspaceName: p.workspaceName,
    done: ['abgeschlossen', 'verloren'].includes(selectValue(p.values.status) ?? ''),
  }));
}

const toDto = (e: typeof timeEntry.$inferSelect): TimeEntryDto => ({
  id: e.id,
  userId: e.userId,
  projectId: e.projectId,
  activityId: e.activityId,
  day: e.day,
  minutes: e.minutes,
  note: e.note,
});

/** Projektzeiten: Tätigkeiten, Erfassung, Auswertung. */
export const timeRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /* --------------------------- Tätigkeiten --------------------------- */

    const listActivities = async (wsId: string) => {
      let rows = await db
        .select()
        .from(activity)
        .where(eq(activity.workspaceId, wsId))
        .orderBy(asc(activity.position), asc(activity.createdAt));
      if (!rows.length) {
        // Erste Nutzung: übliche Tätigkeiten eines Architekturbüros, frei änderbar.
        await db
          .insert(activity)
          .values(
            DEFAULT_ACTIVITIES.map((name, i) => ({
              id: newId(),
              workspaceId: wsId,
              name,
              position: i,
            })),
          );
        rows = await db
          .select()
          .from(activity)
          .where(eq(activity.workspaceId, wsId))
          .orderBy(asc(activity.position));
      }
      return rows.map((a): ActivityDto => ({
        id: a.id,
        name: a.name,
        active: a.active,
        position: a.position,
      }));
    };

    app.get<WsParams>('/workspaces/:id/activities', async (request) => {
      await role(db, current(request), request.params.id);
      return listActivities(request.params.id);
    });

    const requireAdmin = async (me: CurrentUser, wsId: string) => {
      if ((await role(db, me, wsId)) !== 'admin') {
        throw new HttpError(403, 'forbidden', 'Tätigkeiten pflegen nur Admins.');
      }
    };

    app.post<WsParams>('/workspaces/:id/activities', async (request, reply) => {
      const wsId = request.params.id;
      await requireAdmin(current(request), wsId);
      const input = activityInput.parse(request.body);
      const [last] = await db
        .select({ max: sql<number | null>`max(${activity.position})` })
        .from(activity)
        .where(eq(activity.workspaceId, wsId));
      const id = newId();
      await db.insert(activity).values({
        id,
        workspaceId: wsId,
        name: input.name,
        position: input.position ?? (last?.max ?? 0) + 1,
      });
      reply.status(201);
      return { id };
    });

    const loadActivity = async (id: string) => {
      const [a] = await db.select().from(activity).where(eq(activity.id, id));
      if (!a) throw new HttpError(404, 'not_found', 'Tätigkeit nicht gefunden.');
      return a;
    };

    app.patch<IdParams>('/activities/:id', async (request) => {
      const a = await loadActivity(request.params.id);
      await requireAdmin(current(request), a.workspaceId);
      const input = activityInput.partial().parse(request.body);
      await db.update(activity).set(input).where(eq(activity.id, a.id));
      return { ok: true };
    });

    /** Löschen nur ohne erfasste Zeiten; sonst deaktivieren. */
    app.delete<IdParams>('/activities/:id', async (request) => {
      const a = await loadActivity(request.params.id);
      await requireAdmin(current(request), a.workspaceId);
      const [used] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(timeEntry)
        .where(eq(timeEntry.activityId, a.id));
      if (used && used.n > 0) {
        await db.update(activity).set({ active: false }).where(eq(activity.id, a.id));
        return { ok: true, deactivated: true };
      }
      await db.delete(activity).where(eq(activity.id, a.id));
      return { ok: true, deactivated: false };
    });

    /* ----------------------------- Projekte ----------------------------- */

    app.get<WsParams>('/workspaces/:id/times/projects', async (request) => {
      const me = current(request);
      const r = await role(db, me, request.params.id);
      return projectsFor(db, me, request.params.id, r);
    });

    /* ------------------------------ Zeiten ------------------------------ */

    app.get<WsParams & { Querystring: unknown }>('/workspaces/:id/times', async (request) => {
      const me = current(request);
      const wsId = request.params.id;
      const r = await role(db, me, wsId);
      const q = range.parse(request.query);
      const who = q.user ?? me.id;
      if (who !== me.id && r !== 'admin') throw forbidden();
      const rows = await db
        .select()
        .from(timeEntry)
        .where(
          and(
            eq(timeEntry.workspaceId, wsId),
            eq(timeEntry.userId, who),
            gte(timeEntry.day, q.from),
            lte(timeEntry.day, q.to),
          ),
        )
        .orderBy(asc(timeEntry.day), asc(timeEntry.createdAt));
      return rows.map(toDto);
    });

    const checkRefs = async (
      me: CurrentUser,
      wsId: string,
      r: WorkspaceRole,
      projectId?: string,
      activityId?: string | null,
    ) => {
      if (projectId) {
        const projects = await projectsFor(db, me, wsId, r);
        if (!projects.some((p) => p.id === projectId)) {
          throw new HttpError(400, 'invalid_input', 'Projekt nicht gefunden.');
        }
      }
      if (activityId) {
        const a = await loadActivity(activityId).catch(() => null);
        if (!a || a.workspaceId !== wsId) {
          throw new HttpError(400, 'invalid_input', 'Tätigkeit nicht gefunden.');
        }
      }
    };

    app.post<WsParams>('/workspaces/:id/times', async (request, reply) => {
      const me = current(request);
      const wsId = request.params.id;
      const r = await role(db, me, wsId);
      const input = timeEntryInput.parse(request.body);
      await checkRefs(me, wsId, r, input.projectId, input.activityId);
      const id = newId();
      await db.insert(timeEntry).values({
        id,
        workspaceId: wsId,
        userId: me.id,
        projectId: input.projectId,
        activityId: input.activityId ?? null,
        day: input.day,
        minutes: input.minutes,
        note: input.note ?? '',
      });
      reply.status(201);
      return { id };
    });

    /** Eigener Eintrag oder Admin des Workspaces. */
    const editable = async (me: CurrentUser, id: string) => {
      const [e] = await db.select().from(timeEntry).where(eq(timeEntry.id, id));
      if (!e) throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
      const r = await getRole(db, e.workspaceId, me.id);
      if (!r || (e.userId !== me.id && r !== 'admin')) {
        throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
      }
      return { e, r };
    };

    app.patch<IdParams>('/times/:id', async (request) => {
      const me = current(request);
      const { e, r } = await editable(me, request.params.id);
      const input = timeEntryPatch.parse(request.body);
      await checkRefs(me, e.workspaceId, r, input.projectId, input.activityId);
      await db.update(timeEntry).set(input).where(eq(timeEntry.id, e.id));
      return { ok: true };
    });

    app.delete<IdParams>('/times/:id', async (request) => {
      const { e } = await editable(current(request), request.params.id);
      await db.delete(timeEntry).where(eq(timeEntry.id, e.id));
      return { ok: true };
    });

    /* ---------------------------- Auswertung ---------------------------- */

    app.get<WsParams & { Querystring: unknown }>(
      '/workspaces/:id/times/summary',
      async (request): Promise<TimeSummaryDto> => {
        const me = current(request);
        const wsId = request.params.id;
        const r = await role(db, me, wsId);
        const q = range.parse(request.query);
        const admin = r === 'admin';
        const inRange = and(gte(timeEntry.day, q.from), lte(timeEntry.day, q.to));
        const own = await db
          .select({
            projectId: timeEntry.projectId,
            activityId: timeEntry.activityId,
            userId: timeEntry.userId,
            minutes: sql<number>`sum(${timeEntry.minutes})::int`,
          })
          .from(timeEntry)
          .where(and(eq(timeEntry.workspaceId, wsId), inRange))
          .groupBy(timeEntry.projectId, timeEntry.activityId, timeEntry.userId);

        // Zeiten anderer Büros auf eigene, geteilte Projekte: nur als Summe.
        const ownDb = await ensureModule(db, wsId, 'projekte');
        const foreign = await db
          .select({
            projectId: timeEntry.projectId,
            minutes: sql<number>`sum(${timeEntry.minutes})::int`,
          })
          .from(timeEntry)
          .where(
            and(
              ne(timeEntry.workspaceId, wsId),
              inRange,
              sql`${timeEntry.projectId} in (select id from page where parent_id = ${ownDb})`,
            ),
          )
          .groupBy(timeEntry.projectId);

        const map = new Map<string, TimeSummaryDto['projects'][number]>();
        const get = (id: string) => {
          let p = map.get(id);
          if (!p) {
            p = { projectId: id, minutes: 0, byActivity: {}, ...(admin ? { byUser: {} } : {}) };
            map.set(id, p);
          }
          return p;
        };
        for (const row of own) {
          const p = get(row.projectId);
          p.minutes += row.minutes;
          const a = row.activityId ?? '';
          p.byActivity[a] = (p.byActivity[a] ?? 0) + row.minutes;
          if (p.byUser) p.byUser[row.userId] = (p.byUser[row.userId] ?? 0) + row.minutes;
        }
        for (const row of foreign) {
          const p = get(row.projectId);
          p.minutes += row.minutes;
          p.byActivity['extern'] = (p.byActivity['extern'] ?? 0) + row.minutes;
        }
        const projects = [...map.values()].sort((a, b) => b.minutes - a.minutes);
        let users: Record<string, string> | undefined;
        if (admin) {
          const ids = [...new Set(own.map((o) => o.userId))];
          const rows = ids.length
            ? await db
                .select({ id: user.id, name: user.name })
                .from(user)
                .where(inArray(user.id, ids))
            : [];
          users = Object.fromEntries(rows.map((u) => [u.id, u.name]));
        }
        return {
          from: q.from,
          to: q.to,
          total: projects.reduce((s, p) => s + p.minutes, 0),
          projects,
          ...(users ? { users } : {}),
        };
      },
    );
  };
