import type { MeDto, WorkspaceKind, WorkspaceRole } from '@team-app/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { membership, workspace } from '../db/schema.js';
import { current, type Guard } from './types.js';

export const meRoutes =
  ({ db }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    app.get('/', async (request): Promise<MeDto> => {
      const me = current(request);
      const rows = await db
        .select({
          id: workspace.id,
          name: workspace.name,
          kind: workspace.kind,
          role: membership.role,
        })
        .from(membership)
        .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
        .where(eq(membership.userId, me.id))
        .orderBy(desc(workspace.kind), asc(workspace.name)); // Parteien zuerst
      return {
        user: { id: me.id, name: me.name, email: me.email, image: me.image },
        instanceRole: me.instanceRole,
        needsTwoFactorSetup: me.needsTwoFactorSetup,
        hasPassword: me.hasPassword,
        twoFactorEnabled: me.twoFactorEnabled,
        workspaces: rows.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind as WorkspaceKind,
          role: r.role as WorkspaceRole,
        })),
      };
    });
  };
