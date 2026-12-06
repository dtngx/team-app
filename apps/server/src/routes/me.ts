import {
  personColor,
  updateMeInput,
  type MeDto,
  type WorkspaceKind,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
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
          accent: workspace.accent,
          role: membership.role,
        })
        .from(membership)
        .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
        .where(eq(membership.userId, me.id))
        .orderBy(desc(workspace.kind), asc(workspace.name)); // Parteien zuerst
      const inst = await loadInstance(db);
      const [row] = await db
        .select({ onboardedAt: user.onboardedAt, color: user.color })
        .from(user)
        .where(eq(user.id, me.id));
      return {
        setupPending: me.instanceRole === 'admin' && !inst.setupCompletedAt,
        needsOnboarding: !row?.onboardedAt,
        user: {
          id: me.id,
          name: me.name,
          email: me.email,
          image: me.image,
          color: row?.color ?? null,
        },
        instanceRole: me.instanceRole,
        needsTwoFactorSetup: me.needsTwoFactorSetup,
        hasPassword: me.hasPassword,
        twoFactorEnabled: me.twoFactorEnabled,
        workspaces: rows.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind as WorkspaceKind,
          accent: r.accent,
          role: r.role as WorkspaceRole,
        })),
      };
    });

    /** Eigene Einstellungen ändern (Personenfarbe). */
    app.patch('/', async (request) => {
      const me = current(request);
      const input = updateMeInput.parse(request.body);
      const color = input.color ? personColor(input.color) : null;
      await db.update(user).set({ color }).where(eq(user.id, me.id));
      return { color };
    });

    /**
     * Selbst gewählte Farben der Personen aus gemeinsamen Workspaces (ID → #rrggbb).
     * Personen ohne eigene Farbe fehlen; die Oberfläche nimmt dann die automatische.
     */
    app.get('/colors', async (request): Promise<Record<string, string>> => {
      const me = current(request);
      const mine = db
        .select({ id: membership.workspaceId })
        .from(membership)
        .where(eq(membership.userId, me.id));
      const rows = await db
        .selectDistinct({ id: user.id, color: user.color })
        .from(user)
        .innerJoin(membership, eq(membership.userId, user.id))
        .where(and(isNotNull(user.color), inArray(membership.workspaceId, mine)));
      const out: Record<string, string> = {};
      for (const r of rows) if (r.color) out[r.id] = r.color;
      const [self] = await db.select({ color: user.color }).from(user).where(eq(user.id, me.id));
      if (self?.color) out[me.id] = self.color;
      return out;
    });
  };
