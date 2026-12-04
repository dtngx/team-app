import {
  updateUserInput,
  type AuditDto,
  type InstanceRole,
  type UserAdminDto,
} from '@team-app/shared';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { auditLog, membership, session, user, workspace } from '../db/schema.js';
import { assertInstanceAdmin, HttpError } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { current, type Guard } from './types.js';

/** Verwaltung der ganzen Installation, nur für Instanz-Admins. */
export const adminRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);
    app.addHook('preHandler', async (request) => assertInstanceAdmin(current(request)));

    app.get('/users', async (): Promise<UserAdminDto[]> => {
      const rows = await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          instanceRole: user.instanceRole,
          disabledAt: user.disabledAt,
          twoFactorEnabled: user.twoFactorEnabled,
          workspaces: sql<
            string[]
          >`coalesce(array_agg(${workspace.name} order by ${workspace.name}) filter (where ${workspace.id} is not null), '{}')`,
        })
        .from(user)
        .leftJoin(membership, eq(membership.userId, user.id))
        .leftJoin(workspace, eq(workspace.id, membership.workspaceId))
        .groupBy(user.id)
        .orderBy(asc(user.name));
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        instanceRole: r.instanceRole as InstanceRole,
        disabled: Boolean(r.disabledAt),
        twoFactorEnabled: Boolean(r.twoFactorEnabled),
        workspaces: r.workspaces,
      }));
    });

    app.patch<{ Params: { id: string } }>('/users/:id', async (request) => {
      const me = current(request);
      const input = updateUserInput.parse(request.body);
      const target = request.params.id;
      if (target === me.id && (input.disabled || input.instanceRole === 'user')) {
        throw new HttpError(
          409,
          'self',
          'Die eigene Admin-Rolle oder das eigene Konto lässt sich nicht hier entziehen.',
        );
      }
      if (input.instanceRole === 'user') {
        const [row] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(user)
          .where(and(eq(user.instanceRole, 'admin'), ne(user.id, target)));
        if ((row?.n ?? 0) < 1) {
          throw new HttpError(
            409,
            'last_admin',
            'Es muss mindestens eine Instanz-Admin-Person geben.',
          );
        }
      }
      await db.transaction(async (tx) => {
        if (input.instanceRole) {
          await tx
            .update(user)
            .set({ instanceRole: input.instanceRole })
            .where(eq(user.id, target));
        }
        if (input.disabled !== undefined) {
          await tx
            .update(user)
            .set({ disabledAt: input.disabled ? new Date() : null })
            .where(eq(user.id, target));
          if (input.disabled) await tx.delete(session).where(eq(session.userId, target));
        }
      });
      await audit(db, {
        actorId: me.id,
        action: 'person_geaendert',
        targetId: target,
        details: input,
      });
      return { ok: true };
    });

    app.get('/audit', async (): Promise<AuditDto[]> => {
      const rows = await db
        .select({
          id: auditLog.id,
          at: auditLog.at,
          actor: user.name,
          action: auditLog.action,
          workspace: workspace.name,
          details: auditLog.details,
        })
        .from(auditLog)
        .leftJoin(user, eq(user.id, auditLog.actorId))
        .leftJoin(workspace, eq(workspace.id, auditLog.workspaceId))
        .orderBy(desc(auditLog.at))
        .limit(200);
      return rows.map((r) => ({ ...r, at: r.at.toISOString(), details: r.details ?? null }));
    });
  };
