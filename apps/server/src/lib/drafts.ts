import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import * as Y from 'yjs';
import type { Db } from '../db/client.js';
import { page } from '../db/schema.js';
import { CANVAS_ELEMENTS, ydocToJson, type PmNode } from './ydoc.js';

/**
 * Entwürfe: Seiten und Einträge, die über „Neu“ angelegt und sofort geöffnet werden,
 * tragen `draft`. Wer sie ohne jede Bearbeitung wieder verlässt, hinterlässt keinen
 * leeren Eintrag „Ohne Titel“: Sie werden dann endgültig gelöscht (nicht in den Papierkorb).
 *
 * Jede Änderung über die API (Titel, Symbol, Felder, Verschieben, Freigabe, Felder und
 * Ansichten einer Datenbank) nimmt `draft` zurück. Inhalt, Kommentare, Dateien,
 * Unterseiten und Verweise prüft {@link isBlank} direkt.
 */

/** Seiteninhalt leer: nur leere Absätze. */
function blankDoc(json: PmNode): boolean {
  return (json.content ?? []).every(
    (n) => n.type === 'paragraph' && !(n.content ?? []).some((c) => c.type !== 'text' || c.text),
  );
}

/** Canvas leer: keine (nicht gelöschten) Elemente. */
function blankCanvas(doc: Y.Doc): boolean {
  for (const el of doc.getMap<{ isDeleted?: boolean }>(CANVAS_ELEMENTS).values()) {
    if (!el?.isDeleted) return false;
  }
  return true;
}

type Live = { documents: Map<string, Y.Doc> };

/** Ist der Inhalt (live, falls geöffnet, sonst gespeichert) leer? */
function blankContent(kind: string, stored: Uint8Array | null, live?: Y.Doc): boolean {
  let doc = live;
  if (!doc) {
    if (!stored) return true;
    doc = new Y.Doc();
    Y.applyUpdate(doc, stored);
  }
  return kind === 'canvas' ? blankCanvas(doc) : blankDoc(ydocToJson(doc));
}

/** Nichts hängt am Entwurf: keine Unterseiten, Kommentare, Dateien, Verweise, Zeiten, Termine. */
async function hasNoAttachments(db: Db, id: string) {
  const res = await db.execute<{ used: boolean }>(sql`
    select (
      exists (select 1 from page where parent_id = ${id})
      or exists (select 1 from page_comment where page_id = ${id})
      or exists (select 1 from file where page_id = ${id})
      or exists (select 1 from page_mention where target_kind = 'page' and target_id = ${id})
      or exists (select 1 from page_favorite where page_id = ${id})
      or exists (select 1 from time_entry where project_id = ${id})
      or exists (select 1 from calendar_event where project_id = ${id})
    ) as used`);
  return ![...res][0]?.used;
}

export type DraftRow = {
  id: string;
  kind: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  draft: boolean;
  ydoc: Uint8Array | null;
  deletedAt: Date | null;
};

/** Entwurf noch völlig unbearbeitet? */
export async function isBlank(db: Db, row: DraftRow, live?: Live): Promise<boolean> {
  if (!row.draft || row.deletedAt || row.title.trim() || row.icon) return false;
  if (!blankContent(row.kind, row.ydoc, live?.documents.get(row.id))) return false;
  return hasNoAttachments(db, row.id);
}

/** Entwurf als bearbeitet markieren (nach jeder Änderung über die API). */
export async function keepDraft(db: Db, id: string) {
  await db
    .update(page)
    .set({ draft: false })
    .where(and(eq(page.id, id), eq(page.draft, true)));
}

export const draftColumns = {
  id: page.id,
  kind: page.kind,
  parentId: page.parentId,
  title: page.title,
  icon: page.icon,
  draft: page.draft,
  ydoc: page.ydoc,
  deletedAt: page.deletedAt,
  createdById: page.createdById,
};

/** Wie lange ein liegen gebliebener Entwurf (z. B. Fenster geschlossen) bleibt. */
export const DRAFT_TTL_MS = 60 * 60 * 1000;

/**
 * Liegen gebliebene, unbearbeitete Entwürfe aufräumen (älter als eine Stunde und
 * gerade nicht geöffnet). Liefert die gelöschten Einträge (für Live-Meldungen).
 */
export async function sweepDrafts(db: Db, live?: Live, now = new Date()) {
  const cutoff = new Date(now.getTime() - DRAFT_TTL_MS);
  const rows = await db
    .select(draftColumns)
    .from(page)
    .where(and(eq(page.draft, true), lt(page.createdAt, cutoff)));
  const gone: { id: string; kind: string; parentId: string | null }[] = [];
  for (const r of rows) {
    if (live?.documents.has(r.id)) continue;
    if (await isBlank(db, r, live)) gone.push(r);
  }
  if (gone.length) {
    await db.delete(page).where(
      inArray(
        page.id,
        gone.map((g) => g.id),
      ),
    );
  }
  // Übrige alte Entwürfe gelten als behalten.
  const kept = rows.filter((r) => !gone.some((g) => g.id === r.id) && !live?.documents.has(r.id));
  if (kept.length) {
    await db
      .update(page)
      .set({ draft: false })
      .where(
        inArray(
          page.id,
          kept.map((k) => k.id),
        ),
      );
  }
  return gone;
}
