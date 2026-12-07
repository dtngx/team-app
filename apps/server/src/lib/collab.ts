import { Hocuspocus } from '@hocuspocus/server';
import { isDeepStrictEqual } from 'node:util';
import { atLeast } from '@team-app/shared';
import { desc, eq } from 'drizzle-orm';
import * as Y from 'yjs';
import type { Db } from '../db/client.js';
import { page, pageVersion } from '../db/schema.js';
import type { CurrentUser } from './access.js';
import { newId } from './ids.js';
import { docMentionKeys, syncMentions } from './mentions.js';
import { requirePage } from './pages.js';
import { canvasText, jsonToText, ydocToJson } from './ydoc.js';

/** Abstand, in dem beim Bearbeiten automatisch eine Version entsteht. */
export const VERSION_INTERVAL_MS = 10 * 60 * 1000;

export type CollabContext = { user?: CurrentUser };

/**
 * Echtzeit-Bearbeitung von Seiten (Yjs über WebSocket).
 * Dokumentname = Seiten-ID. Speichern spätestens alle 10 s, Versionen alle 10 Minuten
 * und wenn die letzte Person die Seite verlässt.
 */
export function createCollab(db: Db, log: (msg: string, err?: unknown) => void) {
  /** Wer seit der letzten Version an einer Seite gearbeitet hat. */
  const authors = new Map<string, Set<string>>();

  const hocuspocus = new Hocuspocus<CollabContext>({
    name: 'team-app',
    quiet: true,
    debounce: 2000,
    maxDebounce: 10000,
    unloadImmediately: true,

    async onAuthenticate({ context, documentName, connectionConfig }) {
      if (!context.user) throw new Error('unauthenticated');
      const access = await requirePage(db, context.user, documentName, 'read');
      connectionConfig.readOnly = !atLeast(access.level, 'edit');
      return context;
    },

    async onLoadDocument({ document, documentName }) {
      const [row] = await db
        .select({ ydoc: page.ydoc })
        .from(page)
        .where(eq(page.id, documentName));
      if (row?.ydoc) Y.applyUpdate(document, row.ydoc);
      return document;
    },

    async onChange({ documentName, context }) {
      const userId = context?.user?.id;
      if (!userId) return;
      const set = authors.get(documentName) ?? new Set<string>();
      set.add(userId);
      authors.set(documentName, set);
    },

    async onStoreDocument({ document, documentName, lastContext, clientsCount }) {
      try {
        const [meta] = await db
          .select({ kind: page.kind })
          .from(page)
          .where(eq(page.id, documentName));
        const canvas = meta?.kind === 'canvas';
        const json = ydocToJson(document);
        const set = authors.get(documentName);
        const lastAuthor = set ? [...set].at(-1) : lastContext?.user?.id;
        await db
          .update(page)
          .set({
            ydoc: Y.encodeStateAsUpdate(document),
            contentText: canvas ? canvasText(document) : jsonToText(json),
            updatedAt: new Date(),
            ...(lastAuthor ? { updatedById: lastAuthor } : {}),
          })
          .where(eq(page.id, documentName));
        // Erwähnungen und Seitenlinks merken; neu Erwähnte benachrichtigen.
        await syncMentions(db, documentName, 'doc', docMentionKeys(json), lastAuthor ?? null);

        // Canvas: keine Versionen (die Versionsansicht kennt nur Seiteninhalt).
        if (canvas) {
          authors.delete(documentName);
          return;
        }
        if (!set?.size) return;
        const [last] = await db
          .select({ createdAt: pageVersion.createdAt })
          .from(pageVersion)
          .where(eq(pageVersion.pageId, documentName))
          .orderBy(desc(pageVersion.createdAt))
          .limit(1);
        const due =
          !last ||
          Date.now() - last.createdAt.getTime() >= VERSION_INTERVAL_MS ||
          clientsCount === 0;
        if (!due) return;
        const [p] = await db
          .select({ title: page.title })
          .from(page)
          .where(eq(page.id, documentName));
        await db.insert(pageVersion).values({
          id: newId(),
          pageId: documentName,
          title: p?.title ?? '',
          content: json,
          authorIds: [...set],
        });
        authors.delete(documentName);
      } catch (err) {
        log(`Seite ${documentName} konnte nicht gespeichert werden`, err);
        throw err;
      }
    },
  });

  /**
   * Aktuellen Stand einer Seite als Version sichern (z. B. vor dem Wiederherstellen).
   * Nimmt den Live-Stand, falls die Seite gerade bearbeitet wird, sonst den gespeicherten.
   * Ist der Stand gleich der letzten Version, entsteht keine neue; die letzte wird dann
   * mit `restoredFrom` gekennzeichnet.
   */
  async function snapshot(
    pageId: string,
    actorId: string,
    restoredFrom: Date | null = null,
  ): Promise<boolean> {
    const [row] = await db
      .select({ title: page.title, ydoc: page.ydoc, kind: page.kind })
      .from(page)
      .where(eq(page.id, pageId));
    if (!row || row.kind === 'canvas') return false;
    let doc: Y.Doc | undefined = hocuspocus.documents.get(pageId);
    if (!doc) {
      doc = new Y.Doc();
      if (row.ydoc) Y.applyUpdate(doc, row.ydoc);
    }
    const json = ydocToJson(doc);
    const [last] = await db
      .select({ id: pageVersion.id, title: pageVersion.title, content: pageVersion.content })
      .from(pageVersion)
      .where(eq(pageVersion.pageId, pageId))
      .orderBy(desc(pageVersion.createdAt))
      .limit(1);
    if (last && last.title === row.title && isDeepStrictEqual(last.content, json)) {
      if (restoredFrom) {
        await db.update(pageVersion).set({ restoredFrom }).where(eq(pageVersion.id, last.id));
      }
      return false;
    }
    const set = authors.get(pageId);
    await db.insert(pageVersion).values({
      id: newId(),
      pageId,
      title: row.title,
      content: json,
      authorIds: set?.size ? [...set] : [actorId],
      restoredFrom,
    });
    authors.delete(pageId);
    return true;
  }

  /** Hat außer `userId` gerade noch jemand die Seite geöffnet? */
  function openByOthers(pageId: string, userId: string): boolean {
    const doc = hocuspocus.documents.get(pageId);
    if (!doc) return false;
    for (const conn of doc.connections.keys()) {
      if ((conn.context as CollabContext | undefined)?.user?.id !== userId) return true;
    }
    return false;
  }

  return Object.assign(hocuspocus, { snapshot, openByOthers });
}

export type Collab = ReturnType<typeof createCollab>;
