import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Auth } from './auth.js';
import type { Db } from './db/client.js';
import type { Env } from './env.js';
import { HttpError, loadCurrentUser, type CurrentUser } from './lib/access.js';
import { adminRoutes } from './routes/admin.js';
import { invitationRoutes } from './routes/invitations.js';
import { meRoutes } from './routes/me.js';
import { workspaceRoutes } from './routes/workspaces.js';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser?: CurrentUser;
  }
}

export type AppContext = { env: Env; db: Db; auth: Auth };

/** Auth-Pfade, die nicht direkt von außen erreichbar sein sollen. */
const BLOCKED_AUTH_PATHS = ['/api/auth/sign-up/email', '/api/auth/delete-user'];

export async function buildApp(ctx: AppContext) {
  const { env, db, auth } = ctx;
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: 'info' },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ code: err.code, message: err.message });
    }
    if (err instanceof z.ZodError) {
      return reply.status(400).send({
        code: 'invalid_input',
        message: err.issues[0]?.message ?? 'Ungültige Eingabe.',
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ code: 'bad_request', message: (err as Error).message });
    }
    app.log.error(err);
    return reply.status(500).send({ code: 'server_error', message: 'Unerwarteter Fehler.' });
  });

  /* better-auth über eine Fetch-Brücke einbinden */
  const publicOrigin = new URL(env.PUBLIC_URL).origin;
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
      const path = request.url.split('?')[0] ?? '';
      if (BLOCKED_AUTH_PATHS.includes(path)) {
        return reply.status(404).send({ code: 'not_found', message: 'Nicht verfügbar.' });
      }
      const response = await auth.handler(toFetchRequest(request, publicOrigin));
      return sendFetchResponse(reply, response);
    },
  });

  /** Für alle App-Routen: angemeldet sein, nicht gesperrt, 2FA eingerichtet (lokale Konten). */
  const requireUser = (opts: { allowMissingTwoFactor?: boolean } = {}) =>
    async function (request: FastifyRequest) {
      const user = await loadCurrentUser(db, auth, request.headers);
      if (!user) throw new HttpError(401, 'unauthenticated', 'Bitte anmelden.');
      if (user.needsTwoFactorSetup && !opts.allowMissingTwoFactor) {
        throw new HttpError(
          403,
          'two_factor_required',
          'Bitte zuerst die Zwei-Faktor-Anmeldung einrichten.',
        );
      }
      request.currentUser = user;
    };

  app.get('/api/health', async () => {
    await db.execute('select 1');
    return { ok: true };
  });

  app.get('/api/config', async () => ({
    microsoft: Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET),
  }));

  await app.register(invitationRoutes(ctx), { prefix: '/api/invitations' });
  await app.register(meRoutes(ctx, requireUser({ allowMissingTwoFactor: true })), {
    prefix: '/api/me',
  });
  await app.register(workspaceRoutes(ctx, requireUser()), { prefix: '/api/workspaces' });
  await app.register(adminRoutes(ctx, requireUser()), { prefix: '/api/admin' });

  /* Gebaute Web-Oberfläche ausliefern; unbekannte Pfade landen in der App. */
  if (env.WEB_DIST) {
    await app.register(fastifyStatic, { root: env.WEB_DIST, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.method !== 'GET') {
        return reply.status(404).send({ code: 'not_found', message: 'Nicht gefunden.' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}

function toFetchRequest(request: FastifyRequest, origin: string): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body != null;
  return new Request(new URL(request.url, origin), {
    method: request.method,
    headers,
    body: hasBody ? JSON.stringify(request.body) : undefined,
  });
}

export async function sendFetchResponse(reply: FastifyReply, response: Response) {
  reply.status(response.status);
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') reply.header(key, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) reply.header('set-cookie', cookies);
  return reply.send(response.body ? await response.text() : null);
}
