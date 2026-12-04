import { loadEnv } from '../env.js';
import { createDb } from './client.js';
import { runMigrations } from './migrate.js';

const env = loadEnv();
const { db, sql } = createDb(env.DATABASE_URL);
await runMigrations(db);
await sql.end();
console.log('Migrationen ausgeführt.');
