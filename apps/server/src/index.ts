import { buildApp } from './app.js';
import { createAuth } from './auth.js';
import { bootstrap } from './bootstrap.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { loadEnv } from './env.js';
import { upgradeModules } from './lib/modules.js';
import { ensureSetupCode } from './lib/setup.js';
import { purgeTrash } from './lib/trash.js';

const env = loadEnv();
const { db, sql } = createDb(env.DATABASE_URL);

// Datenbank immer auf den neuesten Stand bringen, bevor die App startet.
await runMigrations(db);
// Später ergänzte feste Felder der Module (z. B. Vor-/Nachname) nachziehen.
await upgradeModules(db);
const auth = createAuth(env, db);
const app = await buildApp({ env, db, auth });

const inviteLink = await bootstrap(db, env);
if (inviteLink) {
  app.log.warn(`Ersteinrichtung: Einladung für ${env.BOOTSTRAP_ADMIN_EMAIL} → ${inviteLink}`);
}
const setupCode = await ensureSetupCode(db);
if (setupCode) {
  const url = new URL('/einrichtung', env.PUBLIC_URL);
  url.searchParams.set('code', setupCode);
  app.log.warn(`Ersteinrichtung: ${url.href}  (Einrichtungscode ${setupCode})`);
}

// Papierkorb aufräumen: beim Start und alle 6 Stunden.
const cleanTrash = () =>
  purgeTrash(db, env.DATA_DIR)
    .then((n) => n && app.log.info(`Papierkorb: ${n} Seiten endgültig gelöscht`))
    .catch((err) => app.log.error({ err }, 'Papierkorb aufräumen fehlgeschlagen'));
void cleanTrash();
const trashTimer = setInterval(cleanTrash, 6 * 3600_000);

const shutdown = async () => {
  clearInterval(trashTimer);
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
