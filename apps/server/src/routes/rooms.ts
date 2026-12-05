import {
  bookingInput,
  resourceInput,
  resourcePatch,
  type BookingDto,
  type ResourceDto,
  type ResourceKind,
} from '@team-app/shared';
import { and, asc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { Db } from '../db/client.js';
import { booking, membership, resource, user, workspace } from '../db/schema.js';
import { HttpError, type CurrentUser } from '../lib/access.js';
import { newId } from '../lib/ids.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

/** Vorgabe für gemeinsame Workspaces (Büro E2). */
const DEFAULTS: { name: string; kind: ResourceKind }[] = [
  { name: 'Besprechungsraum groß', kind: 'raum' },
  { name: 'Besprechungsraum klein', kind: 'raum' },
  { name: 'Plotter', kind: 'geraet' },
  { name: '3D-Drucker', kind: 'geraet' },
];

const range = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const timeFmt = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Berlin',
});

/** Mitgliedschaften der Person mit Rolle, Name und Art des Workspaces. */
async function memberships(db: Db, userId: string) {
  return db
    .select({
      id: workspace.id,
      name: workspace.name,
      kind: workspace.kind,
      role: membership.role,
    })
    .from(membership)
    .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
    .where(eq(membership.userId, userId));
}

/** Räume und Geräte: Ressourcen pflegen, buchen mit Konfliktprüfung. */
export const roomRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    const notFound = () => new HttpError(404, 'not_found', 'Ressource nicht gefunden.');

    /** Ressource laden und Mitgliedschaft prüfen. */
    const loadResource = async (me: CurrentUser, id: string) => {
      const [r] = await db.select().from(resource).where(eq(resource.id, id));
      if (!r) throw notFound();
      const ms = await memberships(db, me.id);
      const m = ms.find((x) => x.id === r.workspaceId);
      if (!m) throw notFound();
      return { r, admin: m.role === 'admin', ms };
    };

    /** Alle Ressourcen aus den Workspaces der Person (gemeinsame bekommen Vorgaben). */
    app.get('/resources', async (request): Promise<ResourceDto[]> => {
      const me = current(request);
      const ms = await memberships(db, me.id);
      if (!ms.length) return [];
      const ids = ms.map((m) => m.id);
      const existing = await db
        .select({ workspaceId: resource.workspaceId })
        .from(resource)
        .where(inArray(resource.workspaceId, ids));
      const seeded = new Set(existing.map((e) => e.workspaceId));
      const missing = ms.filter((m) => m.kind === 'gemeinsam' && !seeded.has(m.id));
      if (missing.length) {
        await db.insert(resource).values(
          missing.flatMap((m) =>
            DEFAULTS.map((d, i) => ({
              id: newId(),
              workspaceId: m.id,
              name: d.name,
              kind: d.kind,
              location: m.name,
              position: i,
            })),
          ),
        );
      }
      const rows = await db
        .select()
        .from(resource)
        .where(inArray(resource.workspaceId, ids))
        .orderBy(asc(resource.position), asc(resource.name));
      const byId = new Map(ms.map((m) => [m.id, m]));
      return rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        workspaceName: byId.get(r.workspaceId)?.name ?? '',
        name: r.name,
        kind: r.kind as ResourceKind,
        location: r.location,
        active: r.active,
        position: r.position,
        canManage: byId.get(r.workspaceId)?.role === 'admin',
      }));
    });

    app.post<IdParams>('/workspaces/:id/resources', async (request, reply) => {
      const me = current(request);
      const ms = await memberships(db, me.id);
      const m = ms.find((x) => x.id === request.params.id);
      if (!m) throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
      if (m.role !== 'admin') {
        throw new HttpError(403, 'forbidden', 'Räume und Geräte pflegen nur Admins.');
      }
      const input = resourceInput.parse(request.body);
      const [last] = await db
        .select({ max: sql<number | null>`max(${resource.position})` })
        .from(resource)
        .where(eq(resource.workspaceId, m.id));
      const id = newId();
      await db.insert(resource).values({
        id,
        workspaceId: m.id,
        name: input.name,
        kind: input.kind,
        location: input.location ?? '',
        position: (last?.max ?? -1) + 1,
      });
      reply.status(201);
      return { id };
    });

    const requireManage = async (me: CurrentUser, id: string) => {
      const x = await loadResource(me, id);
      if (!x.admin) throw new HttpError(403, 'forbidden', 'Räume und Geräte pflegen nur Admins.');
      return x.r;
    };

    app.patch<IdParams>('/resources/:id', async (request) => {
      const r = await requireManage(current(request), request.params.id);
      const input = resourcePatch.parse(request.body);
      await db.update(resource).set(input).where(eq(resource.id, r.id));
      return { ok: true };
    });

    /** Entfernen; mit Buchungen nur deaktivieren. */
    app.delete<IdParams>('/resources/:id', async (request) => {
      const r = await requireManage(current(request), request.params.id);
      const [used] = await db
        .select({ id: booking.id })
        .from(booking)
        .where(eq(booking.resourceId, r.id))
        .limit(1);
      if (used) {
        await db.update(resource).set({ active: false }).where(eq(resource.id, r.id));
        return { deactivated: true };
      }
      await db.delete(resource).where(eq(resource.id, r.id));
      return { deactivated: false };
    });

    /* ------------------------------ Buchungen ------------------------------ */

    app.get('/bookings', async (request): Promise<BookingDto[]> => {
      const me = current(request);
      const { from, to } = range.parse(request.query);
      const ms = await memberships(db, me.id);
      if (!ms.length) return [];
      const admin = new Set(ms.filter((m) => m.role === 'admin').map((m) => m.id));
      const lo = new Date(`${from}T00:00:00Z`);
      lo.setUTCDate(lo.getUTCDate() - 1);
      const hi = new Date(`${to}T00:00:00Z`);
      hi.setUTCDate(hi.getUTCDate() + 2);
      const rows = await db
        .select({
          b: booking,
          resWs: resource.workspaceId,
          userName: user.name,
          partyName: workspace.name,
        })
        .from(booking)
        .innerJoin(resource, eq(resource.id, booking.resourceId))
        .innerJoin(user, eq(user.id, booking.userId))
        .leftJoin(workspace, eq(workspace.id, booking.partyId))
        .where(
          and(
            inArray(
              resource.workspaceId,
              ms.map((m) => m.id),
            ),
            lt(booking.startsAt, hi),
            gt(booking.endsAt, lo),
          ),
        )
        .orderBy(asc(booking.startsAt));
      return rows.map(({ b, resWs, userName, partyName }) => ({
        id: b.id,
        resourceId: b.resourceId,
        start: b.startsAt.toISOString(),
        end: b.endsAt.toISOString(),
        purpose: b.purpose,
        user: { id: b.userId, name: userName },
        party: b.partyId && partyName ? { id: b.partyId, name: partyName } : null,
        canEdit: b.userId === me.id || admin.has(resWs),
      }));
    });

    /**
     * Speichern mit Konfliktprüfung: Die Ressource wird für die Dauer der
     * Prüfung gesperrt, damit zwei gleichzeitige Buchungen sich nicht überholen.
     */
    const save = async (
      resourceId: string,
      values: { start: Date; end: Date; purpose: string; partyId: string | null },
      write: (tx: Db) => Promise<void>,
      ignore?: string,
    ) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`select 1 from ${resource} where ${resource.id} = ${resourceId} for update`,
        );
        const [clash] = await tx
          .select({ start: booking.startsAt, end: booking.endsAt, name: user.name })
          .from(booking)
          .innerJoin(user, eq(user.id, booking.userId))
          .where(
            and(
              eq(booking.resourceId, resourceId),
              lt(booking.startsAt, values.end),
              gt(booking.endsAt, values.start),
              ...(ignore ? [ne(booking.id, ignore)] : []),
            ),
          )
          .limit(1);
        if (clash) {
          throw new HttpError(
            409,
            'conflict',
            `Schon gebucht: ${clash.name}, ${timeFmt.format(clash.start)}–${timeFmt.format(clash.end)} Uhr.`,
          );
        }
        await write(tx as unknown as Db);
      });

    /** Büro der Buchung: angegeben (eigene Partei) oder die erste eigene Partei. */
    const partyFor = (
      ms: Awaited<ReturnType<typeof memberships>>,
      partyId: string | null | undefined,
    ) => {
      const parties = ms.filter((m) => m.kind === 'partei');
      if (partyId) {
        if (!parties.some((p) => p.id === partyId)) {
          throw new HttpError(400, 'invalid', 'Büro nicht verfügbar.');
        }
        return partyId;
      }
      return parties[0]?.id ?? null;
    };

    app.post<IdParams>('/resources/:id/bookings', async (request, reply) => {
      const me = current(request);
      const { r, ms } = await loadResource(me, request.params.id);
      if (!r.active) throw new HttpError(400, 'invalid', 'Diese Ressource ist nicht buchbar.');
      const input = bookingInput.parse(request.body);
      const id = newId();
      const values = {
        start: new Date(input.start),
        end: new Date(input.end),
        purpose: input.purpose ?? '',
        partyId: partyFor(ms, input.partyId),
      };
      await save(r.id, values, async (tx) => {
        await tx.insert(booking).values({
          id,
          resourceId: r.id,
          userId: me.id,
          partyId: values.partyId,
          startsAt: values.start,
          endsAt: values.end,
          purpose: values.purpose,
        });
      });
      reply.status(201);
      return { id };
    });

    const editableBooking = async (me: CurrentUser, id: string) => {
      const [b] = await db.select().from(booking).where(eq(booking.id, id));
      if (!b) throw new HttpError(404, 'not_found', 'Buchung nicht gefunden.');
      const x = await loadResource(me, b.resourceId);
      if (b.userId !== me.id && !x.admin) {
        throw new HttpError(403, 'forbidden', 'Nur eigene Buchungen, außer als Admin.');
      }
      return { b, ms: x.ms };
    };

    app.put<IdParams>('/bookings/:id', async (request) => {
      const me = current(request);
      const { b, ms } = await editableBooking(me, request.params.id);
      const input = bookingInput.parse(request.body);
      const values = {
        start: new Date(input.start),
        end: new Date(input.end),
        purpose: input.purpose ?? '',
        // Admins ändern fremde Buchungen, ohne das Büro zu wechseln.
        partyId: b.userId === me.id ? partyFor(ms, input.partyId) : b.partyId,
      };
      await save(
        b.resourceId,
        values,
        async (tx) => {
          await tx
            .update(booking)
            .set({
              startsAt: values.start,
              endsAt: values.end,
              purpose: values.purpose,
              partyId: values.partyId,
            })
            .where(eq(booking.id, b.id));
        },
        b.id,
      );
      return { ok: true };
    });

    app.delete<IdParams>('/bookings/:id', async (request) => {
      const { b } = await editableBooking(current(request), request.params.id);
      await db.delete(booking).where(eq(booking.id, b.id));
      return { ok: true };
    });
  };
