import type { MeDto, WorkspaceKind, WorkspaceRole } from '@team-app/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { membership, user, workspace } from '../db/schema.js';
import { loadInstance } from '../lib/setup.js';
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
      const inst = await loadInstance(db);
      const [row] = await db
        .select({ onboardedAt: user.onboardedAt })
        .from(user)
        .where(eq(user.id, me.id));
      return {
        setupPending: me.instanceRole === 'admin' && !inst.setupCompletedAt,
        needsOnboarding: !row?.onboardedAt,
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
