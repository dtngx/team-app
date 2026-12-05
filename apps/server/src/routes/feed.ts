import { and, eq, gt, gte, inArray, lt, or } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import type { AppContext } from '../app.js';
import {
  absence,
  booking,
  calendarEvent,
  calendarFeed,
  eventAttendee,
  membership,
  resource,
  user,
} from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { toIcal, type IcalEvent } from '../lib/ical.js';
import { current, type Guard } from './types.js';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const KINDS: Record<string, string> = { urlaub: 'Urlaub', krank: 'Krank', sonstiges: 'Abwesend' };
/** Tag in Berlin als JJJJ-MM-TT. */
const berlinDay = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(d);
const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** Kalender-Abo verwalten (angemeldet). */
export const feedRoutes =
  ({ db, env }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);
    const urlFor = (token: string) => new URL(`/api/ical/${token}.ics`, env.PUBLIC_URL).href;

    app.get('/calendar-feed', async (request) => {
      const me = current(request);
      const [row] = await db.select().from(calendarFeed).where(eq(calendarFeed.userId, me.id));
      // Der Link selbst ist nicht gespeichert; nur ob es ein Abo gibt.
      return { active: Boolean(row), since: row?.createdAt.toISOString() ?? null };
    });

    /** Neuen Link erzeugen; ein alter wird damit ungültig. */
    app.post('/calendar-feed', async (request) => {
      const me = current(request);
      const token = randomBytes(24).toString('base64url');
      await db
        .insert(calendarFeed)
        .values({ userId: me.id, tokenHash: hash(token) })
        .onConflictDoUpdate({
          target: calendarFeed.userId,
          set: { tokenHash: hash(token), createdAt: new Date() },
        });
      return { url: urlFor(token) };
    });

    app.delete('/calendar-feed', async (request) => {
      await db.delete(calendarFeed).where(eq(calendarFeed.userId, current(request).id));
      return { ok: true };
    });
  };

/** Öffentlicher Abruf mit geheimem Link (Outlook, Apple, Google). */
export const publicFeedRoutes =
  ({ db }: AppContext): FastifyPluginAsync =>
  async (app) => {
    app.get<{ Params: { file: string } }>('/ical/:file', async (request, reply) => {
      const token = request.params.file.replace(/\.ics$/, '');
      if (!/^[\w-]{20,64}$/.test(token)) throw new HttpError(404, 'not_found', 'Unbekannt.');
      const [feed] = await db
        .select({ userId: calendarFeed.userId, name: user.name })
        .from(calendarFeed)
        .innerJoin(user, eq(user.id, calendarFeed.userId))
        .where(eq(calendarFeed.tokenHash, hash(token)));
      if (!feed) throw new HttpError(404, 'not_found', 'Unbekannt.');
      const uid = feed.userId;

      const lo = new Date();
      lo.setDate(lo.getDate() - 90);
      const hi = new Date();
      hi.setFullYear(hi.getFullYear() + 1);
      const loDay = berlinDay(lo);
      const hiDay = berlinDay(hi);

      const wsIds = (
        await db
          .select({ id: membership.workspaceId })
          .from(membership)
          .where(eq(membership.userId, uid))
      ).map((m) => m.id);

      const out: IcalEvent[] = [];
      if (wsIds.length) {
        // Termine, bei denen die Person teilnimmt oder die sie angelegt hat.
        const attending = db
          .select({ id: eventAttendee.eventId })
          .from(eventAttendee)
          .where(eq(eventAttendee.userId, uid));
        const events = await db
          .select()
          .from(calendarEvent)
          .where(
            and(
              inArray(calendarEvent.workspaceId, wsIds),
              lt(calendarEvent.startsAt, hi),
              gt(calendarEvent.endsAt, lo),
              or(eq(calendarEvent.createdBy, uid), inArray(calendarEvent.id, attending)),
            ),
          );
        for (const e of events) {
          out.push({
            uid: `termin-${e.id}@team-app`,
            title: e.title,
            start: e.startsAt,
            end: e.endsAt,
            allDay: e.allDay
              ? { from: berlinDay(e.startsAt), toExclusive: berlinDay(e.endsAt) }
              : undefined,
            location: e.location,
            description: e.note,
            updated: e.updatedAt,
          });
        }
        const bookings = await db
          .select({ b: booking, name: resource.name })
          .from(booking)
          .innerJoin(resource, eq(resource.id, booking.resourceId))
          .where(and(eq(booking.userId, uid), lt(booking.startsAt, hi), gt(booking.endsAt, lo)));
        for (const { b, name } of bookings) {
          out.push({
            uid: `buchung-${b.id}@team-app`,
            title: b.purpose ? `${name}: ${b.purpose}` : `${name} gebucht`,
            start: b.startsAt,
            end: b.endsAt,
            location: name,
            updated: b.updatedAt,
          });
        }
      }
      const absences = await db
        .select()
        .from(absence)
        .where(and(eq(absence.userId, uid), gte(absence.toDay, loDay), lt(absence.fromDay, hiDay)));
      for (const a of absences) {
        out.push({
          uid: `abwesenheit-${a.id}@team-app`,
          title: KINDS[a.kind] ?? 'Abwesend',
          start: new Date(`${a.fromDay}T00:00:00Z`),
          end: new Date(`${nextDay(a.toDay)}T00:00:00Z`),
          allDay: { from: a.fromDay, toExclusive: nextDay(a.toDay) },
          description: a.note,
          updated: a.updatedAt,
        });
      }

      reply
        .header('Content-Type', 'text/calendar; charset=utf-8')
        .header('Cache-Control', 'private, max-age=300')
        .header('Content-Disposition', 'inline; filename="team-app.ics"');
      return toIcal(`Team-App ${feed.name}`, out);
    });
  };
