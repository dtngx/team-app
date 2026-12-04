import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './client.js';

/** Ordner mit den SQL-Migrationen: neben src/ (Entwicklung) bzw. neben dist/ (Container). */
export const MIGRATIONS_DIR = ['../../drizzle', '../drizzle', '../../../drizzle']
  .map((rel) => fileURLToPath(new URL(rel, import.meta.url)))
  .find((dir) => existsSync(`${dir}/meta/_journal.json`))!;

export async function runMigrations(db: Db) {
  if (!MIGRATIONS_DIR) throw new Error('Migrationsordner nicht gefunden.');
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}
