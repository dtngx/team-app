import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { eq } from 'drizzle-orm';
import type { Db } from './db/client.js';
import * as schema from './db/schema.js';
import type { Env } from './env.js';
import { audit } from './lib/audit.js';
import { acceptInvitationForUser, findOpenInvitation } from './lib/invitations.js';

export const APP_NAME = 'Team-App';

export function createAuth(env: Env, db: Db) {
  const microsoftEnabled = Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);

  return betterAuth({
    appName: APP_NAME,
    baseURL: env.PUBLIC_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.PUBLIC_URL],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        twoFactor: schema.twoFactor,
      },
    }),
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
      useSecureCookies: env.PUBLIC_URL.startsWith('https://'),
    },
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
    socialProviders: microsoftEnabled
      ? {
          microsoft: {
            clientId: env.MICROSOFT_CLIENT_ID!,
            clientSecret: env.MICROSOFT_CLIENT_SECRET!,
            tenantId: env.MICROSOFT_TENANT_ID,
            prompt: 'select_account',
          },
        }
      : {},
    account: {
      // Wer schon ein lokales Konto hat, kann später zusätzlich M365 verwenden.
      accountLinking: { enabled: true, trustedProviders: ['microsoft'] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 Tage pro Gerät
      updateAge: 60 * 60 * 24,
    },
    user: {
      additionalFields: {
        instanceRole: { type: 'string', input: false, defaultValue: 'user' },
      },
      // Konten entstehen nur über eine offene Einladung.
      validateUserInfo: async ({ user, source }) => {
        if (source.action !== 'create-user') return;
        const email = typeof user.email === 'string' ? user.email : '';
        const open = email ? await findOpenInvitation(db, email) : undefined;
        if (!open) {
          return {
            error: 'not_invited',
            errorDescription: 'Für diese E-Mail-Adresse liegt keine Einladung vor.',
          };
        }
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (created) => {
            await acceptInvitationForUser(db, created.id, created.email);
          },
        },
      },
      session: {
        create: {
          before: async (s) => {
            const [u] = await db
              .select({ disabledAt: schema.user.disabledAt })
              .from(schema.user)
              .where(eq(schema.user.id, s.userId));
            if (u?.disabledAt) return false;
          },
          after: async (s) => {
            await audit(db, { actorId: s.userId, action: 'anmeldung' });
          },
        },
      },
    },
    plugins: [twoFactor({ issuer: APP_NAME })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
