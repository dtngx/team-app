import {
  setupAdminInput,
  setupCodeInput,
  setupDeputyInput,
  setupInstanceInput,
  setupWorkspacesInput,
  type InviteResultDto,
  type SetupDto,
  type WorkspaceKind,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, asc, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { sendFetchResponse } from '../app.js';
import { instance, invitation, membership, outlookTenant, user, workspace } from '../db/schema.js';
import { assertInstanceAdmin, HttpError } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { newId } from '../lib/ids.js';
import { createSetupInvitation, inviteInstanceAdmin } from '../lib/invitations.js';
import { checkSetupCode, INSTANCE_ID, loadInstance } from '../lib/setup.js';
import { current, type Guard } from './types.js';

const invalidCode = () =>
  new HttpError(
    403,
    'setup_code_invalid',
    'Der Einrichtungscode stimmt nicht oder die Instanz ist schon eingerichtet.',
  );

/** Öffentlich: erstes Konto anlegen, solange es noch keines gibt. */
export const publicSetupRoutes =
  ({ db, env, auth }: AppContext): FastifyPluginAsync =>
  async (app) => {
    const microsoft = Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);

    app.post('/check', async (request) => {
      const { code } = setupCodeInput.parse(request.body);
      if (!(await checkSetupCode(db, code))) throw invalidCode();
      return { ok: true };
    });

    /**
     * Erste Admin-Person. Mit Passwort: Konto wird sofort angelegt (Sitzung als Cookie).
     * Ohne Passwort: Einladung für die Anmeldung mit Microsoft; Konto entsteht dort.
     */
    app.post('/admin', async (request, reply) => {
      const input = setupAdminInput.parse(request.body);
      if (!(await checkSetupCode(db, input.code))) throw invalidCode();
      if (!input.password && !microsoft) {
        throw new HttpError(400, 'invalid_input', 'Bitte ein Passwort festlegen.');
      }
      await loadInstance(db);
      await db
        .update(instance)
        .set({ name: input.instanceName })
        .where(eq(instance.id, INSTANCE_ID));
      await createSetupInvitation(db, input.email);
      if (!input.password) return { ok: true, microsoft: true };
      const response = await auth.api.signUpEmail({
        body: { email: input.email, name: input.name, password: input.password },
        asResponse: true,
      });
      if (response.ok) {
        await db.update(instance).set({ setupCode: null }).where(eq(instance.id, INSTANCE_ID));
      }
      return sendFetchResponse(reply, response);
    });
  };

/** Einrichtungsassistent nach dem ersten Konto, nur für Instanz-Admins. */
export const adminSetupRoutes =
  ({ db, env }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);
    app.addHook('preHandler', async (request) => assertInstanceAdmin(current(request)));

    const link = (token: string) => new URL(`/einladung/${token}`, env.PUBLIC_URL).href;

    app.get('/', async (request): Promise<SetupDto> => {
      const me = current(request);
      const inst = await loadInstance(db);
      const rows = await db
        .select({
          id: workspace.id,
          name: workspace.name,
          kind: workspace.kind,
          role: membership.role,
          members: sql<number>`(select count(*)::int from membership m where m.workspace_id = ${workspace.id})`,
          outlook: outlookTenant.tenantId,
        })
        .from(workspace)
        .leftJoin(
          membership,
          and(eq(membership.workspaceId, workspace.id), eq(membership.userId, me.id)),
        )
        .leftJoin(outlookTenant, eq(outlookTenant.workspaceId, workspace.id))
        .orderBy(desc(workspace.kind), asc(workspace.name)); // Parteien zuerst
      const admins = await db
        .select({ email: user.email, name: user.name })
        .from(user)
        .where(and(eq(user.instanceRole, 'admin'), ne(user.id, me.id)));
      const pending = await db
        .select({ email: invitation.email, token: invitation.token })
        .from(invitation)
        .where(
          and(
            eq(invitation.instanceAdmin, true),
            isNull(invitation.acceptedAt),
            gt(invitation.expiresAt, new Date()),
          ),
        );
      const [open] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(invitation)
        .where(
          and(
            eq(invitation.instanceAdmin, false),
            isNull(invitation.acceptedAt),
            gt(invitation.expiresAt, new Date()),
          ),
        );
      const microsoft = Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);
      return {
        invitations: open?.n ?? 0,
        instanceName: inst.name,
        publicUrl: env.PUBLIC_URL,
        completed: Boolean(inst.setupCompletedAt),
        microsoft,
        outlook: microsoft,
        workspaces: rows.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind as WorkspaceKind,
          role: (r.role as WorkspaceRole | null) ?? null,
          members: r.members,
          outlookConnected: Boolean(r.outlook),
        })),
        deputies: [
          ...admins.map((a) => ({ email: a.email, name: a.name, pending: false, link: null })),
          ...pending.map((p) => ({
            email: p.email,
            name: null,
            pending: true,
            link: link(p.token),
          })),
        ],
      };
    });

    app.patch('/', async (request) => {
      const me = current(request);
      const input = setupInstanceInput.parse(request.body);
      await loadInstance(db);
      await db
        .update(instance)
        .set({ name: input.instanceName })
        .where(eq(instance.id, INSTANCE_ID));
      await audit(db, { actorId: me.id, action: 'instanz_geaendert', details: input });
      return { ok: true };
    });

    /** Workspaces anlegen bzw. umbenennen und selbst beitreten. Entfernt nichts. */
    app.put('/workspaces', async (request) => {
      const me = current(request);
      const { items } = setupWorkspacesInput.parse(request.body);
      const names = items.map((i) => i.name.toLowerCase());
      if (new Set(names).size !== names.length) {
        throw new HttpError(400, 'invalid_input', 'Workspace-Namen müssen eindeutig sein.');
      }
      const created: { id: string; kind: WorkspaceKind }[] = [];
      await db.transaction(async (tx) => {
        for (const item of items) {
          let id = item.id;
          if (id) {
            const [row] = await tx.select().from(workspace).where(eq(workspace.id, id));
            if (!row) throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
            if (row.name !== item.name) {
              await tx.update(workspace).set({ name: item.name }).where(eq(workspace.id, id));
            }
          } else {
            id = newId();
            await tx.insert(workspace).values({ id, name: item.name, kind: item.kind });
            created.push({ id, kind: item.kind });
          }
          if (item.join) {
            await tx
              .insert(membership)
              .values({ workspaceId: id, userId: me.id, role: item.join })
              .onConflictDoUpdate({
                target: [membership.workspaceId, membership.userId],
                set: { role: item.join },
              });
          }
        }
      });
      for (const c of created) {
        await audit(db, {
          actorId: me.id,
          action: 'workspace_angelegt',
          workspaceId: c.id,
          details: { kind: c.kind },
        });
      }
      return { ok: true, created: created.length };
    });

    /** Vertretung als Instanz-Admin einladen. */
    app.post('/deputy', async (request): Promise<InviteResultDto> => {
      const me = current(request);
      const input = setupDeputyInput.parse(request.body);
      if (input.email.trim().toLowerCase() === me.email.toLowerCase()) {
        throw new HttpError(400, 'invalid_input', 'Das ist deine eigene Adresse.');
      }
      const result = await inviteInstanceAdmin(db, {
        email: input.email,
        grants: input.workspaceIds.map((workspaceId) => ({ workspaceId, role: 'admin' })),
        invitedBy: me.id,
      });
      if (result.kind === 'member') return { kind: 'member' };
      return { kind: 'invitation', link: link(result.token) };
    });

    app.post('/complete', async (request) => {
      const me = current(request);
      await loadInstance(db);
      await db
        .update(instance)
        .set({ setupCompletedAt: new Date(), setupCode: null })
        .where(eq(instance.id, INSTANCE_ID));
      await db.update(user).set({ onboardedAt: new Date() }).where(eq(user.id, me.id));
      await audit(db, { actorId: me.id, action: 'einrichtung_abgeschlossen' });
      return { ok: true };
    });
  };
