import { registerInput, type InvitationInfoDto } from '@team-app/shared';
import { inArray } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppContext } from '../app.js';
import { sendFetchResponse } from '../app.js';
import { workspace } from '../db/schema.js';
import { HttpError } from '../lib/access.js';
import { findInvitationByToken } from '../lib/invitations.js';

/** Öffentliche Routen rund um Einladungslinks. */
export const invitationRoutes =
  ({ db, auth }: AppContext): FastifyPluginAsync =>
  async (app) => {
    const load = async (token: string) => {
      const inv = await findInvitationByToken(db, token);
      if (!inv) {
        throw new HttpError(
          404,
          'invitation_invalid',
          'Die Einladung ist ungültig oder abgelaufen.',
        );
      }
      return inv;
    };

    app.get<{ Params: { token: string } }>(
      '/:token',
      async (request): Promise<InvitationInfoDto> => {
        const inv = await load(request.params.token);
        const ids = inv.grants.map((g) => g.workspaceId);
        const names = ids.length
          ? await db
              .select({ name: workspace.name })
              .from(workspace)
              .where(inArray(workspace.id, ids))
          : [];
        return {
          email: inv.email,
          workspaces: names.map((n) => n.name),
          expiresAt: inv.expiresAt.toISOString(),
        };
      },
    );

    /** Lokales Konto mit Passwort über einen gültigen Einladungslink anlegen. */
    app.post<{ Params: { token: string } }>('/:token/register', async (request, reply) => {
      const inv = await load(request.params.token);
      const body = registerInput.parse(request.body);
      const response = await auth.api.signUpEmail({
        body: { email: inv.email, name: body.name, password: body.password },
        asResponse: true,
      });
      return sendFetchResponse(reply, response);
    });
  };
