import { atLeast, mentionKeys, parseMentionKey, pageKey, type MentionRef } from '@team-app/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { membership, notification, page, pageMention, pagePermission, user } from '../db/schema.js';
import { newId } from './ids.js';
import {
  levelFor,
  loadChain,
  loadWorkspacePages,
  resolveLevels,
  type Chain,
  type Viewer,
} from './pages.js';

/* @Erwähnungen: Personen und Seiten in Kommentaren, Seiteninhalten und Feldern. */

export async function viewerOf(db: Db, userId: string): Promise<Viewer> {
  const rows = await db
    .select({ workspaceId: membership.workspaceId, role: membership.role })
    .from(membership)
    .where(eq(membership.userId, userId));
  return { userId, roles: new Map(rows.map((r) => [r.workspaceId, r.role as 'admin' | 'member'])) };
}

/**
 * Personen, die eine Seite lesen dürfen (für @Erwähnungen): Mitglieder des Workspaces
 * und alle, an die die Seite oder eine darüber geteilt ist.
 */
export async function readers(db: Db, chain: Chain) {
  const ws = new Set([chain[0]!.workspaceId]);
  const direct = new Set<string>();
  const grants = await db
    .select()
    .from(pagePermission)
    .where(
      inArray(
        pagePermission.pageId,
        chain.map((c) => c.id),
      ),
    );
  for (const g of grants) (g.subjectType === 'workspace' ? ws : direct).add(g.subjectId);
  const members = await db
    .select({ userId: membership.userId })
    .from(membership)
    .where(inArray(membership.workspaceId, [...ws]));
  const ids = [...new Set([...members.map((m) => m.userId), ...direct])];
  if (!ids.length) return [];
  const people = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(and(inArray(user.id, ids), isNull(user.disabledAt)))
    .orderBy(asc(user.name));
  const out: typeof people = [];
  for (const p of people) {
    const level = await levelFor(db, await viewerOf(db, p.id), chain);
    if (atLeast(level.level, 'read')) out.push(p);
  }
  return out;
}

/** Seiten, die die Person lesen darf, mit Titel, Icon und Workspace. */
export async function readablePages(db: Db, viewer: Viewer, ids: string[]) {
  const out = new Map<string, { title: string; icon: string | null; workspaceId: string }>();
  if (!ids.length) return out;
  const found = await db
    .selectDistinct({ workspaceId: page.workspaceId })
    .from(page)
    .where(and(inArray(page.id, ids), isNull(page.deletedAt)));
  if (!found.length) return out;
  const { rows, grants } = await loadWorkspacePages(
    db,
    found.map((f) => f.workspaceId),
  );
  const levels = resolveLevels(rows, grants, viewer);
  const wanted = new Set(ids);
  for (const r of rows) {
    if (wanted.has(r.id) && atLeast(levels.get(r.id)?.level ?? 'none', 'read')) {
      out.set(r.id, { title: r.title, icon: r.icon, workspaceId: r.workspaceId });
    }
  }
  return out;
}

/**
 * Erwähnungen (Schlüssel wie im Text) für eine Person auflösen. Seiten ohne
 * Leserecht erscheinen ohne Titel als „hidden“.
 */
export async function resolveMentions(
  db: Db,
  viewer: Viewer,
  keys: Iterable<string>,
): Promise<Record<string, MentionRef>> {
  const people: string[] = [];
  const pages: string[] = [];
  for (const k of new Set(keys)) {
    const { kind, id } = parseMentionKey(k);
    (kind === 'page' ? pages : people).push(id);
  }
  const out: Record<string, MentionRef> = {};
  if (people.length) {
    const rows = await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(inArray(user.id, people));
    const names = new Map(rows.map((r) => [r.id, r.name]));
    for (const id of people) {
      out[id] = {
        key: id,
        kind: 'person',
        id,
        name: names.get(id) ?? 'Unbekannt',
        ...(names.has(id) ? {} : { hidden: true }),
      };
    }
  }
  if (pages.length) {
    const visible = await readablePages(db, viewer, pages);
    for (const id of pages) {
      const p = visible.get(id);
      out[pageKey(id)] = p
        ? {
            key: pageKey(id),
            kind: 'page',
            id,
            name: p.title || 'Ohne Titel',
            icon: p.icon,
            workspaceId: p.workspaceId,
          }
        : { key: pageKey(id), kind: 'page', id, name: 'Kein Zugriff', hidden: true };
    }
  }
  return out;
}

/* ------------------------- Seiteninhalt (Editor) ------------------------- */

type PmNode = { type: string; attrs?: Record<string, unknown>; content?: PmNode[] };

/** Erwähnungen und [[Seitenlinks]] im Editor-Inhalt als Schlüssel. */
export function docMentionKeys(doc: PmNode): string[] {
  const out = new Set<string>();
  const walk = (n: PmNode) => {
    const id = n.attrs?.id;
    if (typeof id === 'string' && id) {
      if (n.type === 'mention') out.add(n.attrs?.kind === 'page' ? pageKey(id) : id);
      // Link zu Seite, Kontakt- und Projekt-Block: Ziel zeigt „Erwähnt in“.
      if (n.type === 'pageLink' || n.type === 'contactCard' || n.type === 'projectCard')
        out.add(pageKey(id));
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return [...out];
}

/** Erwähnungen in einem Feldwert (Text mit @[…] oder Liste von Schlüsseln). */
export function valueMentionKeys(type: string, value: unknown): string[] {
  if (type === 'text' && typeof value === 'string') return mentionKeys(value);
  if (type === 'mention' && Array.isArray(value))
    return value.filter((x): x is string => typeof x === 'string');
  return [];
}

/**
 * Gespeicherte Verweise einer Quelle (Seite + Inhalt bzw. Feld) abgleichen.
 * Neu erwähnte Personen, die die Seite lesen dürfen, bekommen eine Benachrichtigung.
 */
export async function syncMentions(
  db: Db,
  sourceId: string,
  via: string,
  keys: string[],
  actorId: string | null,
) {
  const before = await db
    .select({ targetKind: pageMention.targetKind, targetId: pageMention.targetId })
    .from(pageMention)
    .where(and(eq(pageMention.sourceId, sourceId), eq(pageMention.via, via)));
  const has = new Set(
    before.map((b) => (b.targetKind === 'page' ? pageKey(b.targetId) : b.targetId)),
  );
  const want = new Set(keys.filter((k) => k !== pageKey(sourceId)));
  const added = [...want].filter((k) => !has.has(k));
  const removed = [...has].filter((k) => !want.has(k));
  if (!added.length && !removed.length) return;

  for (const k of removed) {
    const { kind, id } = parseMentionKey(k);
    await db
      .delete(pageMention)
      .where(
        and(
          eq(pageMention.sourceId, sourceId),
          eq(pageMention.via, via),
          eq(pageMention.targetKind, kind),
          eq(pageMention.targetId, id),
        ),
      );
  }
  if (!added.length) return;

  const parsed = added.map(parseMentionKey);
  // Nur Ziele, die es gibt (Personen und Seiten).
  const userIds = parsed.filter((p) => p.kind === 'person').map((p) => p.id);
  const pageIds = parsed.filter((p) => p.kind === 'page').map((p) => p.id);
  const users = userIds.length
    ? new Set(
        (await db.select({ id: user.id }).from(user).where(inArray(user.id, userIds))).map(
          (u) => u.id,
        ),
      )
    : new Set<string>();
  const pages = pageIds.length
    ? new Set(
        (await db.select({ id: page.id }).from(page).where(inArray(page.id, pageIds))).map(
          (p) => p.id,
        ),
      )
    : new Set<string>();
  const values = parsed
    .filter((p) => (p.kind === 'person' ? users.has(p.id) : pages.has(p.id)))
    .map((p) => ({
      sourceId,
      targetKind: p.kind,
      targetId: p.id,
      via,
      createdById: actorId,
    }));
  if (!values.length) return;
  await db.insert(pageMention).values(values).onConflictDoNothing();

  // Auch wer sich selbst erwähnt, bekommt einen Eintrag im Eingang (z. B. als Merker).
  const notifyIds = values.filter((v) => v.targetKind === 'person').map((v) => v.targetId);
  if (notifyIds.length) await notifyMentioned(db, sourceId, via, notifyIds, actorId);
}

/**
 * Personen benachrichtigen, sofern sie die Seite lesen dürfen. Selbst-Erwähnungen
 * zählen mit: so lässt sich etwas für sich selbst im Eingang vormerken.
 */
export async function notifyMentioned(
  db: Db,
  pageId: string,
  via: string | null,
  ids: string[],
  actorId: string | null,
  commentId: string | null = null,
) {
  const targets = [...new Set(ids)];
  if (!targets.length) return;
  const chain = await loadChain(db, pageId);
  if (!chain.length || chain[0]!.deletedAt) return;
  const values = [];
  for (const userId of targets) {
    const level = await levelFor(db, await viewerOf(db, userId), chain);
    if (atLeast(level.level, 'read'))
      values.push({ id: newId(), userId, kind: 'mention', pageId, commentId, via, actorId });
  }
  if (values.length) await db.insert(notification).values(values);
}

/**
 * Zuweisung einer Aufgabe: neu eingetragene Personen bekommen einen Eintrag im Eingang,
 * sofern sie die Aufgabe lesen dürfen. Wer sich selbst einträgt, braucht keinen Hinweis.
 */
export async function notifyAssigned(
  db: Db,
  taskId: string,
  fieldId: string,
  ids: string[],
  actorId: string | null,
) {
  const targets = [...new Set(ids)].filter((id) => id !== actorId);
  if (!targets.length) return;
  const chain = await loadChain(db, taskId);
  if (!chain.length || chain[0]!.deletedAt) return;
  const values = [];
  for (const userId of targets) {
    const level = await levelFor(db, await viewerOf(db, userId), chain);
    if (atLeast(level.level, 'read'))
      values.push({ id: newId(), userId, kind: 'task', pageId: taskId, via: fieldId, actorId });
  }
  if (values.length) await db.insert(notification).values(values);
}
