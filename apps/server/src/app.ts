import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Auth } from './auth.js';
import type { Db } from './db/client.js';
import type { Env } from './env.js';
import { HttpError, loadCurrentUser, toHeaders, type CurrentUser } from './lib/access.js';
import { createCollab } from './lib/collab.js';
import { sweepDrafts } from './lib/drafts.js';
import { createEvents } from './lib/events.js';
import { adminRoutes } from './routes/admin.js';
import { commentRoutes } from './routes/comments.js';
import { snippetRoutes } from './routes/snippets.js';
import { mentionRoutes } from './routes/mentions.js';
import { blockRoutes } from './routes/blocks.js';
import { timeRoutes } from './routes/times.js';
import { calendarRoutes } from './routes/calendar.js';
import { roomRoutes } from './routes/rooms.js';
import { costRoutes } from './routes/costs.js';
import { feedRoutes, publicFeedRoutes } from './routes/feed.js';
import { outlookRoutes } from './routes/outlook.js';
import { createOutlook, type Outlook } from './lib/outlook.js';
import { databaseRoutes } from './routes/databases.js';
import { fileRoutes } from './routes/files.js';
import { invitationRoutes } from './routes/invitations.js';
import { adminSetupRoutes, publicSetupRoutes } from './routes/setup.js';
import { countUsers, loadInstance } from './lib/setup.js';
import { rollOverTasks } from './lib/tasks.js';
import type { ConfigDto } from '@team-app/shared';
import { meRoutes } from './routes/me.js';
import { pageRoutes } from './routes/pages.js';
import { favoriteRoutes } from './routes/favorites.js';
import { workspaceRoutes } from './routes/workspaces.js';

declare module 'fastify' {
  interface FastifyRequest {
    currentUser?: CurrentUser;
  }
  interface FastifyInstance {
    outlook: Outlook;
  }
}

export type AppContext = {
  env: Env;
  db: Db;
  auth: Auth;
  /** Für Tests: Ersatz für Microsoft Graph. */
  graphFetch?: typeof fetch;
};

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

  app.get('/api/config', async (): Promise<ConfigDto> => {
    const inst = await loadInstance(db);
    return {
      microsoft: Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET),
      instanceName: inst.name,
      publicUrl: env.PUBLIC_URL,
      setupNeeded: (await countUsers(db)) === 0,
    };
  });

  await app.register(invitationRoutes(ctx), { prefix: '/api/invitations' });
  await app.register(publicSetupRoutes(ctx), { prefix: '/api/setup' });
  await app.register(adminSetupRoutes(ctx, requireUser()), { prefix: '/api/admin/setup' });
  await app.register(meRoutes(ctx, requireUser({ allowMissingTwoFactor: true })), {
    prefix: '/api/me',
  });
  await app.register(workspaceRoutes(ctx, requireUser()), { prefix: '/api/workspaces' });
  await app.register(adminRoutes(ctx, requireUser()), { prefix: '/api/admin' });

  /* Wiki: Seiten, Dateien und Echtzeit-Bearbeitung */
  const collab = createCollab(db, (msg, err) => app.log.error({ err }, msg));
  await app.register(fastifyMultipart);
  await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024 * 1024 } });
  const events = createEvents(db);
  await app.register(pageRoutes(ctx, requireUser(), collab, events), { prefix: '/api' });
  await app.register(favoriteRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(fileRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(databaseRoutes(ctx, requireUser(), events), { prefix: '/api' });
  await app.register(commentRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(snippetRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(mentionRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(blockRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(timeRoutes(ctx, requireUser()), { prefix: '/api' });
  /* Outlook-Abgleich: alle 5 Minuten, außer in Tests */
  const outlook = createOutlook({
    db,
    env,
    fetch: ctx.graphFetch,
    log: (msg, err) => app.log.error({ err }, msg),
  });
  app.decorate('outlook', outlook);
  if (outlook.enabled && env.NODE_ENV !== 'test') {
    const run = () => void outlook.syncAll().catch(() => {});
    const first = setTimeout(run, 30_000);
    const timer = setInterval(run, 5 * 60_000);
    app.addHook('onClose', async () => (clearTimeout(first), clearInterval(timer)));
  }
  /* Aufgaben: nicht erledigte in die aktuelle Kalenderwoche holen (Start und alle 10 Minuten) */
  if (env.NODE_ENV !== 'test') {
    const roll = () =>
      void rollOverTasks(db)
        .then(async (changed) => {
          for (const c of changed) await events.changed(c.databaseId, 'system');
        })
        .catch((err) => app.log.error({ err }, 'Aufgaben weiterschieben fehlgeschlagen'));
    const first = setTimeout(roll, 5_000);
    const timer = setInterval(roll, 10 * 60_000);
    app.addHook('onClose', async () => (clearTimeout(first), clearInterval(timer)));
  }
  /* Liegen gebliebene, unbearbeitete Entwürfe (z. B. Fenster geschlossen) aufräumen */
  if (env.NODE_ENV !== 'test') {
    const sweep = () =>
      void sweepDrafts(db, collab)
        .then(async (gone) => {
          for (const g of gone) {
            if (g.kind === 'row' && g.parentId) await events.changed(g.parentId, 'system');
          }
        })
        .catch((err) => app.log.error({ err }, 'Entwürfe aufräumen fehlgeschlagen'));
    const timer = setInterval(sweep, 10 * 60_000);
    app.addHook('onClose', async () => clearInterval(timer));
  }
  await app.register(calendarRoutes(ctx, requireUser(), outlook), { prefix: '/api' });
  await app.register(outlookRoutes(ctx, requireUser(), outlook), { prefix: '/api' });
  await app.register(roomRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(costRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(feedRoutes(ctx, requireUser()), { prefix: '/api' });
  await app.register(publicFeedRoutes(ctx), { prefix: '/api' });

  /** Schutz vor fremden Seiten, die eine Verbindung im Namen der Person öffnen. */
  const wsGuard = async (request: FastifyRequest) => {
    if (request.headers.origin !== publicOrigin) {
      throw new HttpError(403, 'forbidden', 'Ungültige Herkunft.');
    }
    await requireUser()(request);
  };

  /* Live-Aktualisierung (Datenbanken) */
  app.get('/api/events', { websocket: true, preValidation: wsGuard }, (socket, request) => {
    const client = events.connect(socket, request.currentUser!);
    socket.on('message', (data: Buffer) => void client.message(data.toString().slice(0, 1000)));
    socket.on('close', () => client.close());
  });

  app.get(
    '/api/collab',
    {
      websocket: true,
      preValidation: wsGuard,
    },
    (socket, request) => {
      const fetchRequest = new Request(new URL(request.url, publicOrigin), {
        headers: toHeaders(request.headers),
      });
      const connection = collab.handleConnection(socket, fetchRequest, {
        user: request.currentUser,
      });
      socket.on('message', (data: Buffer) => connection.handleMessage(new Uint8Array(data)));
      socket.on('pong', () => connection.touch());
      socket.on('close', (code: number, reason: Buffer) =>
        connection.handleClose({ code, reason: reason.toString() } as unknown as Parameters<
          typeof connection.handleClose
        >[0]),
      );
    },
  );
  app.addHook('onClose', async () => {
    collab.flushPendingStores();
    collab.closeConnections();
    events.close();
  });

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
  const headers = toHeaders(request.headers);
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
