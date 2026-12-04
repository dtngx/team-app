import { and, inArray, isNotNull, lt } from 'drizzle-orm';
import { rm } from 'node:fs/promises';
import type { Db } from '../db/client.js';
import { file, page } from '../db/schema.js';
import { filePath } from './files.js';

/** Tage, die gelöschte Seiten im Papierkorb bleiben. */
export const TRASH_DAYS = 30;

/** Seiten, die länger als 30 Tage im Papierkorb liegen, endgültig löschen (samt Dateien). */
export async function purgeTrash(db: Db, dataDir: string, now = new Date()) {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * 86_400_000);
  const old = await db
    .select({ id: page.id })
    .from(page)
    .where(and(isNotNull(page.deletedAt), lt(page.deletedAt, cutoff)));
  if (!old.length) return 0;
  const ids = old.map((o) => o.id);
  const files = await db.select({ id: file.id }).from(file).where(inArray(file.pageId, ids));
  await db.delete(page).where(inArray(page.id, ids));
  if (files.length) {
    await db.delete(file).where(
      inArray(
        file.id,
        files.map((f) => f.id),
      ),
    );
    await Promise.all(files.map((f) => rm(filePath(dataDir, f.id), { force: true })));
  }
  return ids.length;
}
