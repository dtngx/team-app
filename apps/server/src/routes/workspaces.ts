import {
  createWorkspaceInput,
  inviteInput,
  updateMemberInput,
  updateWorkspaceInput,
  type InviteResultDto,
  type MemberDto,
  type PendingInvitationDto,
  type WorkspaceKind,
  type WorkspaceRole,
} from '@team-app/shared';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { invitation, membership, user, workspace } from '../db/schema.js';
import { assertCanAdmin, assertCanView, assertInstanceAdmin, HttpError } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { newId } from '../lib/ids.js';
import { inviteToWorkspace } from '../lib/invitations.js';
import { current, type Guard } from './types.js';

type IdParams = { Params: { id: string } };
type MemberParams = { Params: { id: string; userId: string } };

export const workspaceRoutes =
  ({ db, env }: AppContext, guard: Guard): FastifyPluginAsync =>
  async (app) => {
    app.addHook('preHandler', guard);

    const countAdmins = async (workspaceId: string) => {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(membership)
        .where(and(eq(membership.workspaceId, workspaceId), eq(membership.role, 'admin')));
      return row?.n ?? 0;
    };

    const memberRole = async (workspaceId: string, userId: string) => {
      const [row] = await db
        .select({ role: membership.role })
        .from(membership)
        .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId)));
      if (!row) throw new HttpError(404, 'not_found', 'Mitglied nicht gefunden.');
      return row.role as WorkspaceRole;
    };

    /** Workspaces der Person; Instanz-Admins sehen alle. */
    app.get('/', async (request) => {
      const me = current(request);
      const rows = await db
        .select({
          id: workspace.id,
          name: workspace.name,
          kind: workspace.kind,
          accent: workspace.accent,
          role: membership.role,
          members: sql<number>`(select count(*)::int from membership m where m.workspace_id = ${workspace.id})`,
        })
        .from(workspace)
        .leftJoin(
          membership,
          and(eq(membership.workspaceId, workspace.id), eq(membership.userId, me.id)),
        )
        .where(me.instanceRole === 'admin' ? undefined : sql`${membership.userId} is not null`)
        .orderBy(asc(workspace.kind), asc(workspace.name));
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind as WorkspaceKind,
        accent: r.accent,
        role: (r.role as WorkspaceRole | null) ?? null,
        members: r.members,
      }));
    });

    app.post('/', async (request, reply) => {
      const me = current(request);
      assertInstanceAdmin(me);
      const input = createWorkspaceInput.parse(request.body);
      const id = newId();
      await db.insert(workspace).values({ id, ...input });
      await audit(db, {
        actorId: me.id,
        action: 'workspace_angelegt',
        workspaceId: id,
        details: input,
      });
      return reply.status(201).send({ id, ...input });
    });

    app.patch<IdParams>('/:id', async (request) => {
      const me = current(request);
      await assertCanAdmin(db, me, request.params.id);
      const input = updateWorkspaceInput.parse(request.body);
      if (input.name === undefined && input.accent === undefined) return { ok: true };
      await db.update(workspace).set(input).where(eq(workspace.id, request.params.id));
      await audit(db, {
        actorId: me.id,
        action: 'workspace_geaendert',
        workspaceId: request.params.id,
        details: input,
      });
      return { ok: true };
    });

    app.get<IdParams>('/:id/members', async (request): Promise<MemberDto[]> => {
      await assertCanView(db, current(request), request.params.id);
      const rows = await db
        .select({
          userId: user.id,
          name: user.name,
          email: user.email,
          role: membership.role,
          since: membership.createdAt,
        })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(eq(membership.workspaceId, request.params.id))
        .orderBy(asc(user.name));
      return rows.map((r) => ({
        ...r,
        role: r.role as WorkspaceRole,
        since: r.since.toISOString(),
      }));
    });

    app.post<IdParams>('/:id/members', async (request): Promise<InviteResultDto> => {
      const me = current(request);
      await assertCanAdmin(db, me, request.params.id);
      const input = inviteInput.parse(request.body);
      const result = await inviteToWorkspace(db, {
        email: input.email,
        role: input.role,
        workspaceId: request.params.id,
        invitedBy: me.id,
      });
      if (result.kind === 'member') return { kind: 'member' };
      return {
        kind: 'invitation',
        link: new URL(`/einladung/${result.token}`, env.PUBLIC_URL).href,
      };
    });

    app.patch<MemberParams>('/:id/members/:userId', async (request) => {
      const me = current(request);
      const { id, userId } = request.params;
      await assertCanAdmin(db, me, id);
      const input = updateMemberInput.parse(request.body);
      const before = await memberRole(id, userId);
      if (before === 'admin' && input.role !== 'admin' && (await countAdmins(id)) <= 1) {
        throw new HttpError(
          409,
          'last_admin',
          'Jeder Workspace braucht mindestens eine Admin-Person.',
        );
      }
      await db
        .update(membership)
        .set({ role: input.role })
        .where(and(eq(membership.workspaceId, id), eq(membership.userId, userId)));
      await audit(db, {
        actorId: me.id,
        action: 'rolle_geaendert',
        workspaceId: id,
        targetId: userId,
        details: { von: before, zu: input.role },
      });
      return { ok: true };
    });

    app.delete<MemberParams>('/:id/members/:userId', async (request) => {
      const me = current(request);
      const { id, userId } = request.params;
      if (userId !== me.id) await assertCanAdmin(db, me, id);
      const before = await memberRole(id, userId);
      if (before === 'admin' && (await countAdmins(id)) <= 1) {
        throw new HttpError(
          409,
          'last_admin',
          'Jeder Workspace braucht mindestens eine Admin-Person.',
        );
      }
      await db
        .delete(membership)
        .where(and(eq(membership.workspaceId, id), eq(membership.userId, userId)));
      await audit(db, {
        actorId: me.id,
        action: 'mitglied_entfernt',
        workspaceId: id,
        targetId: userId,
      });
      return { ok: true };
    });

    app.get<IdParams>('/:id/invitations', async (request): Promise<PendingInvitationDto[]> => {
      await assertCanAdmin(db, current(request), request.params.id);
      const rows = await db
        .select()
        .from(invitation)
        .where(and(isNull(invitation.acceptedAt), gt(invitation.expiresAt, new Date())))
        .orderBy(asc(invitation.email));
      return rows.flatMap((r) => {
        const grant = r.grants.find((g) => g.workspaceId === request.params.id);
        return grant
          ? [{ id: r.id, email: r.email, role: grant.role, expiresAt: r.expiresAt.toISOString() }]
          : [];
      });
    });

    app.delete<{ Params: { id: string; invitationId: string } }>(
      '/:id/invitations/:invitationId',
      async (request) => {
        const me = current(request);
        const { id, invitationId } = request.params;
        await assertCanAdmin(db, me, id);
        const [inv] = await db.select().from(invitation).where(eq(invitation.id, invitationId));
        if (!inv || inv.acceptedAt)
          throw new HttpError(404, 'not_found', 'Einladung nicht gefunden.');
        const grants = inv.grants.filter((g) => g.workspaceId !== id);
        if (grants.length === 0 && !inv.instanceAdmin) {
          await db.delete(invitation).where(eq(invitation.id, inv.id));
        } else {
          await db.update(invitation).set({ grants }).where(eq(invitation.id, inv.id));
        }
        await audit(db, {
          actorId: me.id,
          action: 'einladung_zurueckgezogen',
          workspaceId: id,
          details: { email: inv.email },
        });
        return { ok: true };
      },
    );
  };
