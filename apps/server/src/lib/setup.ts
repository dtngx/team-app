import { randomInt, timingSafeEqual } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { instance, user } from '../db/schema.js';

export const INSTANCE_ID = 'main';

/** Ohne leicht verwechselbare Zeichen (0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Einrichtungscode wie "K7PX-3MQA-W9TD" (60 Bit). */
export function newSetupCode(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

const normalize = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

export async function loadInstance(db: Db) {
  const [row] = await db.select().from(instance).where(eq(instance.id, INSTANCE_ID));
  if (row) return row;
  const [created] = await db
    .insert(instance)
    .values({ id: INSTANCE_ID })
    .onConflictDoNothing()
    .returning();
  return created ?? (await db.select().from(instance).where(eq(instance.id, INSTANCE_ID)))[0]!;
}

export async function countUsers(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(user);
  return row?.n ?? 0;
}

/**
 * Beim Start: Gibt es noch kein Konto, einen Einrichtungscode bereitstellen
 * (bleibt über Neustarts gleich). Sonst den Code verwerfen.
 */
export async function ensureSetupCode(db: Db): Promise<string | null> {
  const row = await loadInstance(db);
  if ((await countUsers(db)) > 0) {
    if (row.setupCode) {
      await db.update(instance).set({ setupCode: null }).where(eq(instance.id, INSTANCE_ID));
    }
    return null;
  }
  if (row.setupCode) return row.setupCode;
  const code = newSetupCode();
  await db.update(instance).set({ setupCode: code }).where(eq(instance.id, INSTANCE_ID));
  return code;
}

/** Code prüfen; gültig nur, solange es kein Konto gibt. */
export async function checkSetupCode(db: Db, input: string): Promise<boolean> {
  const row = await loadInstance(db);
  if (!row.setupCode || (await countUsers(db)) > 0) return false;
  const a = Buffer.from(normalize(row.setupCode));
  const b = Buffer.from(normalize(input));
  return a.length === b.length && timingSafeEqual(a, b);
}
