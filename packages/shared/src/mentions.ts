/* @Erwähnungen: Personen und Seiten (auch Datenbankeinträge) überall in der App. */

/**
 * Erwähnung im Text: „@[userId]“ für Personen, „@[p:pageId]“ für Seiten und Einträge.
 * Gruppe 1 ist der Schlüssel (mit „p:“ bei Seiten).
 */
export const mentionPattern = /@\[((?:p:)?[\w-]{1,64})\]/g;

export type MentionKind = 'person' | 'page';

/** Aufgelöste Erwähnung für die Anzeige. */
export type MentionRef = {
  /** Schlüssel wie im Text bzw. im Feld: Personen-ID oder „p:“ + Seiten-ID. */
  key: string;
  kind: MentionKind;
  id: string;
  name: string;
  /** Nur Seiten: Workspace (für den Link) und Icon; fehlt ohne Leserecht. */
  workspaceId?: string;
  icon?: string | null;
  /** Seite gelöscht oder ohne Leserecht. */
  hidden?: boolean;
};

export type MentionSource = 'comment' | 'page' | 'cell';

export const pageKey = (id: string) => `p:${id}`;

/** Schlüssel zerlegen. */
export function parseMentionKey(key: string): { kind: MentionKind; id: string } {
  return key.startsWith('p:') ? { kind: 'page', id: key.slice(2) } : { kind: 'person', id: key };
}

/** Alle Erwähnungen in einem Text (ohne Doppelte). */
export function mentionKeys(text: string): string[] {
  return [...new Set([...text.matchAll(mentionPattern)].map((m) => m[1]!))];
}

/** Treffer für die @-Auswahl (Personen und Seiten). */
export type MentionOptionDto = {
  key: string;
  kind: MentionKind;
  id: string;
  name: string;
  /** Personen: E-Mail; Seiten: Workspace bzw. Datenbank. */
  detail?: string;
  icon?: string | null;
  workspaceId?: string;
};

/** Seite, die eine andere erwähnt oder verlinkt („Erwähnt in“). */
export type BacklinkDto = {
  id: string;
  title: string;
  icon: string | null;
  workspaceId: string;
  /** Bei Einträgen: Name der Datenbank. */
  database: string | null;
  /** Wo: im Text oder in einem Feld (Feldname). */
  via: string | null;
  updatedAt: string;
};
