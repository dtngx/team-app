import {
  absenceInput,
  eventInput,
  type AbsenceDto,
  type AbsenceKind,
  type CalendarDto,
  type EventDto,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, asc, eq, gt, gte, inArray, lt, lte } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import {
  absence,
  calendarEvent,
  eventAttendee,
  membership,
  outlookLink,
  user,
} from '../db/schema.js';
import { getRole, HttpError, type CurrentUser } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { projectOptions } from '../lib/moduleRows.js';
import type { Outlook } from '../lib/outlook.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const range = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const notFound = (what = 'Workspace') => new HttpError(404, 'not_found', `${what} nicht gefunden.`);

async function role(db: Db, me: CurrentUser, wsId: string): Promise<WorkspaceRole> {
  const r = await getRole(db, wsId, me.id);
  if (!r) throw notFound();
  return r;
}

async function memberIds(db: Db, wsId: string) {
  const rows = await db
    .select({ userId: membership.userId })
    .from(membership)
    .where(eq(membership.workspaceId, wsId));
  return new Set(rows.map((r) => r.userId));
}

/** Kalender: Termine je Workspace und Abwesenheiten der Mitglieder. */
export const calendarRoutes =
  ({ db }: AppContext, guard: Guard, outlook: Outlook): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    /** Termine und Abwesenheiten, die den Zeitraum [from, to] berühren. */
    app.get<IdParams>('/workspaces/:id/calendar', async (request): Promise<CalendarDto> => {
      const me = current(request);
      const wsId = request.params.id;
      const r = await role(db, me, wsId);
      const { from, to } = range.parse(request.query);
      // Großzügig um einen Tag erweitert (Zeitzonen); das Raster filtert genau.
      const lo = new Date(`${from}T00:00:00Z`);
      lo.setUTCDate(lo.getUTCDate() - 1);
      const hi = new Date(`${to}T00:00:00Z`);
      hi.setUTCDate(hi.getUTCDate() + 2);

      const events = await db
        .select({
          e: calendarEvent,
          creatorName: user.name,
        })
        .from(calendarEvent)
        .leftJoin(user, eq(user.id, calendarEvent.createdBy))
        .where(
          and(
            eq(calendarEvent.workspaceId, wsId),
            lt(calendarEvent.startsAt, hi),
            gt(calendarEvent.endsAt, lo),
          ),
        )
        .orderBy(asc(calendarEvent.startsAt));

      const ids = events.map((x) => x.e.id);
      const attendees = ids.length
        ? await db
            .select({ eventId: eventAttendee.eventId, id: user.id, name: user.name })
            .from(eventAttendee)
            .innerJoin(user, eq(user.id, eventAttendee.userId))
            .where(inArray(eventAttendee.eventId, ids))
            .orderBy(asc(user.name))
        : [];
      const synced = new Set(
        ids.length
          ? (
              await db
                .selectDistinct({ id: outlookLink.eventId })
                .from(outlookLink)
                .where(inArray(outlookLink.eventId, ids))
            ).map((l) => l.id)
          : [],
      );
      const projects = events.some((x) => x.e.projectId)
        ? new Map((await projectOptions(db, me, wsId, r)).map((p) => [p.id, p]))
        : new Map();

      const members = [...(await memberIds(db, wsId))];
      const mine = await db
        .select({ workspaceId: membership.workspaceId, role: membership.role })
        .from(membership)
        .where(eq(membership.userId, me.id));
      const myWs = new Set(mine.map((m) => m.workspaceId));
      const myAdmin = new Set(mine.filter((m) => m.role === 'admin').map((m) => m.workspaceId));
      const absences = members.length
        ? await db
            .select({ a: absence, name: user.name })
            .from(absence)
            .innerJoin(user, eq(user.id, absence.userId))
            .where(
              and(
                inArray(absence.userId, members),
                lte(absence.fromDay, to),
                gte(absence.toDay, from),
              ),
            )
            .orderBy(asc(absence.fromDay), asc(user.name))
        : [];

      return {
        events: events.map(({ e, creatorName }): EventDto => {
          const p = e.projectId ? projects.get(e.projectId) : undefined;
          return {
            id: e.id,
            workspaceId: e.workspaceId,
            title: e.title,
            start: e.startsAt.toISOString(),
            end: e.endsAt.toISOString(),
            allDay: e.allDay,
            location: e.location,
            note: e.note,
            project: p ? { id: p.id, title: p.title, icon: p.icon, nummer: p.nummer } : null,
            attendees: attendees
              .filter((a) => a.eventId === e.id)
              .map((a) => ({ id: a.id, name: a.name })),
            createdBy: e.createdBy ? { id: e.createdBy, name: creatorName ?? '–' } : null,
            canEdit: !e.readOnly && (e.createdBy === me.id || r === 'admin'),
            outlook: synced.has(e.id),
            readOnly: e.readOnly,
          };
        }),
        absences: absences.map(({ a, name }): AbsenceDto => {
          const sees = myWs.has(a.workspaceId);
          return {
            id: a.id,
            userId: a.userId,
            userName: name,
            kind: sees ? (a.kind as AbsenceKind) : null,
            from: a.fromDay,
            to: a.toDay,
            note: sees ? a.note : '',
            canEdit: a.userId === me.id || myAdmin.has(a.workspaceId),
          };
        }),
      };
    });

    /* ------------------------------ Termine ------------------------------ */

    /** Projekt und Teilnehmende prüfen. */
    const checkRefs = async (
      me: CurrentUser,
      wsId: string,
      r: WorkspaceRole,
      projectId: string | null | undefined,
      people: string[] | undefined,
    ) => {
      if (projectId) {
        const ok = (await projectOptions(db, me, wsId, r)).some((p) => p.id === projectId);
        if (!ok) throw new HttpError(400, 'invalid', 'Projekt nicht verfügbar.');
      }
      if (people?.length) {
        const members = await memberIds(db, wsId);
        if (people.some((id) => !members.has(id))) {
          throw new HttpError(400, 'invalid', 'Teilnehmende müssen Mitglieder sein.');
        }
      }
    };

    const setAttendees = async (eventId: string, people: string[]) => {
      await db.delete(eventAttendee).where(eq(eventAttendee.eventId, eventId));
      const unique = [...new Set(people)];
      if (unique.length) {
        await db.insert(eventAttendee).values(unique.map((userId) => ({ eventId, userId })));
      }
    };

    app.post<IdParams>('/workspaces/:id/events', async (request, reply) => {
      const me = current(request);
      const wsId = request.params.id;
      const r = await role(db, me, wsId);
      const input = eventInput.parse(request.body);
      await checkRefs(me, wsId, r, input.projectId, input.attendees);
      const id = newId();
      await db.insert(calendarEvent).values({
        id,
        workspaceId: wsId,
        title: input.title,
        startsAt: new Date(input.start),
        endsAt: new Date(input.end),
        allDay: input.allDay ?? false,
        location: input.location ?? '',
        note: input.note ?? '',
        projectId: input.projectId ?? null,
        createdBy: me.id,
      });
      await setAttendees(id, input.attendees ?? []);
      outlook.pushEvent(id);
      reply.status(201);
      return { id };
    });

    /** Termin laden; ändern nur Ersteller oder Admins (sonst 403, Fremde 404). */
    const editable = async (me: CurrentUser, id: string) => {
      const [e] = await db.select().from(calendarEvent).where(eq(calendarEvent.id, id));
      if (!e) throw notFound('Termin');
      const r = await getRole(db, e.workspaceId, me.id);
      if (!r) throw notFound('Termin');
      if (e.createdBy !== me.id && r !== 'admin') {
        throw new HttpError(403, 'forbidden', 'Nur eigene Termine, außer als Admin.');
      }
      if (e.readOnly) {
        throw new HttpError(403, 'forbidden', 'Dieser Termin wird in Outlook geändert.');
      }
      return { e, r };
    };

    app.put<IdParams>('/events/:id', async (request) => {
      const me = current(request);
      const { e, r } = await editable(me, request.params.id);
      const input = eventInput.parse(request.body);
      await checkRefs(me, e.workspaceId, r, input.projectId, input.attendees);
      await db
        .update(calendarEvent)
        .set({
          title: input.title,
          startsAt: new Date(input.start),
          endsAt: new Date(input.end),
          allDay: input.allDay ?? false,
          location: input.location ?? '',
          note: input.note ?? '',
          projectId: input.projectId ?? null,
        })
        .where(eq(calendarEvent.id, e.id));
      if (input.attendees) await setAttendees(e.id, input.attendees);
      outlook.pushEvent(e.id);
      return { ok: true };
    });

    app.delete<IdParams>('/events/:id', async (request) => {
      const { e } = await editable(current(request), request.params.id);
      const afterDelete = await outlook.beforeDelete(e.id);
      await db.delete(calendarEvent).where(eq(calendarEvent.id, e.id));
      afterDelete();
      return { ok: true };
    });

    /* --------------------------- Abwesenheiten --------------------------- */

    app.post<IdParams>('/workspaces/:id/absences', async (request, reply) => {
      const me = current(request);
      const wsId = request.params.id;
      const r = await role(db, me, wsId);
      const input = absenceInput.parse(request.body);
      const userId = input.userId ?? me.id;
      if (userId !== me.id) {
        if (r !== 'admin') {
          throw new HttpError(403, 'forbidden', 'Abwesenheiten anderer tragen nur Admins ein.');
        }
        if (!(await memberIds(db, wsId)).has(userId)) {
          throw new HttpError(400, 'invalid', 'Person ist kein Mitglied.');
        }
      }
      const id = newId();
      await db.insert(absence).values({
        id,
        userId,
        workspaceId: wsId,
        kind: input.kind,
        fromDay: input.from,
        toDay: input.to,
        note: input.note ?? '',
        createdBy: me.id,
      });
      reply.status(201);
      return { id };
    });

    const editableAbsence = async (me: CurrentUser, id: string) => {
      const [a] = await db.select().from(absence).where(eq(absence.id, id));
      if (!a) throw notFound('Abwesenheit');
      if (a.userId === me.id) return a;
      const r = await getRole(db, a.workspaceId, me.id);
      if (r === 'admin') return a;
      throw r
        ? new HttpError(403, 'forbidden', 'Nur eigene Abwesenheiten.')
        : notFound('Abwesenheit');
    };

    app.put<IdParams>('/absences/:id', async (request) => {
      const a = await editableAbsence(current(request), request.params.id);
      const input = absenceInput.parse(request.body);
      await db
        .update(absence)
        .set({ kind: input.kind, fromDay: input.from, toDay: input.to, note: input.note ?? '' })
        .where(eq(absence.id, a.id));
      return { ok: true };
    });

    app.delete<IdParams>('/absences/:id', async (request) => {
      const a = await editableAbsence(current(request), request.params.id);
      await db.delete(absence).where(eq(absence.id, a.id));
      return { ok: true };
    });
  };
