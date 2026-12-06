import type { OutlookMeDto, OutlookPersonStatus, OutlookWorkspaceDto } from '@team-app/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { membership, outlookMailbox, outlookTenant, user, workspace } from '../db/schema.js';
import { assertCanAdmin, HttpError } from '../lib/access.js';
import { GraphError, type Outlook } from '../lib/outlook.js';
import { loadInstance } from '../lib/setup.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };

const callbackQuery = z.object({
  tenant: z.string().optional(),
  state: z.string().default(''),
  admin_consent: z.string().optional(),
  error: z.string().optional(),
});

/** Outlook-Abgleich: Verbindung je Workspace (Admins) und eigener Status. */
export const outlookRoutes =
  ({ db }: AppContext, guard: Guard, outlook: Outlook): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    const off = () =>
      new HttpError(400, 'outlook_off', 'Microsoft 365 ist auf diesem Server nicht eingerichtet.');

    /** Nur Büro-Workspaces werden mit einem Tenant verbunden. */
    const partei = async (wsId: string) => {
      const [ws] = await db.select().from(workspace).where(eq(workspace.id, wsId));
      if (!ws) throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
      if (ws.kind !== 'partei') {
        throw new HttpError(400, 'invalid', 'Outlook wird im Workspace eines Büros verbunden.');
      }
    };

    const status = async (wsId: string): Promise<OutlookWorkspaceDto> => {
      const [conn] = await db
        .select({ t: outlookTenant, by: user.name })
        .from(outlookTenant)
        .leftJoin(user, eq(user.id, outlookTenant.connectedBy))
        .where(eq(outlookTenant.workspaceId, wsId));
      const people = await db
        .select({ id: user.id, name: user.name, email: user.email, box: outlookMailbox })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .leftJoin(outlookMailbox, eq(outlookMailbox.userId, user.id))
        .where(eq(membership.workspaceId, wsId))
        .orderBy(asc(user.name));
      return {
        enabled: outlook.enabled,
        connection: conn
          ? { tenantId: conn.t.tenantId, since: conn.t.createdAt.toISOString(), by: conn.by }
          : null,
        people: people.map(({ id, name, email, box }) => {
          const s: OutlookPersonStatus = !box
            ? 'missing'
            : box.paused
              ? 'paused'
              : box.error
                ? 'error'
                : 'ok';
          return {
            id,
            name,
            email,
            status: s,
            lastSyncAt: box?.lastSyncAt?.toISOString() ?? null,
            error: box?.error ?? null,
          };
        }),
      };
    };

    app.get<IdParams>('/workspaces/:id/outlook', async (request) => {
      await assertCanAdmin(db, current(request), request.params.id);
      await partei(request.params.id);
      return status(request.params.id);
    });

    /** Link zur Admin-Zustimmung bei Microsoft. */
    app.post<IdParams>('/workspaces/:id/outlook/connect', async (request) => {
      const me = current(request);
      await assertCanAdmin(db, me, request.params.id);
      await partei(request.params.id);
      if (!outlook.enabled) throw off();
      return { url: outlook.consentUrl(request.params.id, me.id) };
    });

    app.post<IdParams>('/workspaces/:id/outlook/sync', async (request) => {
      await assertCanAdmin(db, current(request), request.params.id);
      const [conn] = await db
        .select()
        .from(outlookTenant)
        .where(eq(outlookTenant.workspaceId, request.params.id));
      if (!conn) throw new HttpError(400, 'invalid', 'Outlook ist nicht verbunden.');
      await outlook.syncAll(conn.tenantId);
      return status(request.params.id);
    });

    app.delete<IdParams>('/workspaces/:id/outlook', async (request) => {
      await assertCanAdmin(db, current(request), request.params.id);
      await outlook.disconnect(request.params.id);
      return { ok: true };
    });

    /** Rückkehr von Microsoft nach der Admin-Zustimmung. */
    app.get('/outlook/callback', async (request, reply) => {
      const me = current(request);
      const q = callbackQuery.parse(request.query);
      const wsId = outlook.readState(q.state, me.id);
      if (!wsId) return reply.redirect('/?outlook=fehler');
      // Während der Ersteinrichtung zurück in den Assistenten.
      const inSetup = !(await loadInstance(db)).setupCompletedAt;
      const back = (result: string) =>
        reply.redirect(
          inSetup
            ? `/einrichtung?schritt=microsoft&outlook=${result}`
            : `/w/${encodeURIComponent(wsId)}/einstellungen?outlook=${result}`,
        );
      if (q.error || q.admin_consent !== 'True' || !q.tenant) return back('abgelehnt');
      try {
        await assertCanAdmin(db, me, wsId);
        await outlook.connect(q.tenant, wsId, me.id);
      } catch (err) {
        if (err instanceof GraphError && err.code === 'tenant_taken') return back('vergeben');
        request.log.error({ err }, 'Outlook verbinden fehlgeschlagen');
        return back('fehler');
      }
      return back('verbunden');
    });

    /* ------------------------------ Eigenes Postfach ------------------------------ */

    const mine = async (userId: string): Promise<OutlookMeDto> => {
      const [box] = await db.select().from(outlookMailbox).where(eq(outlookMailbox.userId, userId));
      return {
        enabled: outlook.enabled,
        mailbox: box
          ? {
              address: box.address,
              paused: box.paused,
              lastSyncAt: box.lastSyncAt?.toISOString() ?? null,
              error: box.error,
            }
          : null,
      };
    };

    app.get('/me/outlook', async (request) => mine(current(request).id));

    app.patch('/me/outlook', async (request) => {
      const me = current(request);
      const { paused } = z.object({ paused: z.boolean() }).parse(request.body);
      await db
        .update(outlookMailbox)
        .set(paused ? { paused } : { paused, deltaLink: null, deltaSince: null, error: null })
        .where(eq(outlookMailbox.userId, me.id));
      if (!paused) await outlook.syncUser(me.id);
      return mine(me.id);
    });

    app.post('/me/outlook/sync', async (request) => {
      const me = current(request);
      await outlook.syncUser(me.id);
      return mine(me.id);
    });
  };
