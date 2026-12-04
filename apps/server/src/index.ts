import { buildApp } from './app.js';
import { createAuth } from './auth.js';
import { bootstrap } from './bootstrap.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { loadEnv } from './env.js';

const env = loadEnv();
const { db, sql } = createDb(env.DATABASE_URL);

// Datenbank immer auf den neuesten Stand bringen, bevor die App startet.
await runMigrations(db);
const auth = createAuth(env, db);
const app = await buildApp({ env, db, auth });

const inviteLink = await bootstrap(db, env);
if (inviteLink) {
  app.log.warn(`Ersteinrichtung: Einladung für ${env.BOOTSTRAP_ADMIN_EMAIL} → ${inviteLink}`);
}

const shutdown = async () => {
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
