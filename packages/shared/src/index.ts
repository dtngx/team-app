import { z } from 'zod';
import { hexColor } from './colors';
import type { MentionRef, MentionSource } from './mentions';
import type { CellDto, FieldDto } from './database';

/* Begriffe, die Server und Web-Oberfläche teilen. */

export const workspaceKinds = ['partei', 'gemeinsam'] as const;
export type WorkspaceKind = (typeof workspaceKinds)[number];

export const workspaceRoles = ['admin', 'member'] as const;
export type WorkspaceRole = (typeof workspaceRoles)[number];

export const instanceRoles = ['admin', 'user'] as const;
export type InstanceRole = (typeof instanceRoles)[number];

export const roleLabel: Record<WorkspaceRole, string> = { admin: 'Admin', member: 'Mitglied' };
export const kindLabel: Record<WorkspaceKind, string> = {
  partei: 'Partei',
  gemeinsam: 'Gemeinsam',
};

/* Eingaben der API */

const name = z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(80);

export const createWorkspaceInput = z.object({ name, kind: z.enum(workspaceKinds) });
export const updateWorkspaceInput = z.object({
  name: name.optional(),
  /** Leitfarbe (#rrggbb); null = Standard. */
  accent: hexColor.nullable().optional(),
});
/** Eigene Einstellungen: Personenfarbe (#rrggbb); null = automatisch. */
export const updateMeInput = z.object({ color: hexColor.nullable() });
export const inviteInput = z.object({
  email: z.email('Bitte eine gültige E-Mail-Adresse eingeben.'),
  role: z.enum(workspaceRoles),
});
export const updateMemberInput = z.object({ role: z.enum(workspaceRoles) });
export const registerInput = z.object({
  name,
  password: z.string().min(10, 'Mindestens 10 Zeichen.').max(128),
});
export const updateUserInput = z.object({
  instanceRole: z.enum(instanceRoles).optional(),
  disabled: z.boolean().optional(),
});

/* Antworten der API */

export type WorkspaceDto = {
  id: string;
  name: string;
  kind: WorkspaceKind;
  /** Leitfarbe (#rrggbb); null = Standard. */
  accent?: string | null;
};
export type MembershipDto = WorkspaceDto & { role: WorkspaceRole };
export type MeDto = {
  user: {
    id: string;
    name: string;
    email: string;
    image: string | null;
    /** Selbst gewählte Personenfarbe; null = automatisch. */
    color: string | null;
  };
  instanceRole: InstanceRole;
  /** Lokales Konto ohne 2FA: muss erst eingerichtet werden. */
  needsTwoFactorSetup: boolean;
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  workspaces: MembershipDto[];
  /** Instanz-Admin und der Einrichtungsassistent ist noch nicht abgeschlossen. */
  setupPending: boolean;
  /** Einführung für neue Personen noch nicht gesehen (User-Onboarding, folgt). */
  needsOnboarding: boolean;
};
export type MemberDto = {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  since: string;
};
export type PendingInvitationDto = {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
};
export type InviteResultDto = { kind: 'member' } | { kind: 'invitation'; link: string };
export type InvitationInfoDto = { email: string; workspaces: string[]; expiresAt: string };
export type UserAdminDto = {
  id: string;
  name: string;
  email: string;
  instanceRole: InstanceRole;
  disabled: boolean;
  twoFactorEnabled: boolean;
  workspaces: string[];
};
export type AuditDto = {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  workspace: string | null;
  details: Record<string, unknown> | null;
};
export type ConfigDto = {
  microsoft: boolean;
  /** Anzeigename der Installation. */
  instanceName: string;
  /** Öffentliche Adresse laut Konfiguration (PUBLIC_URL). */
  publicUrl: string;
  /** Noch kein Konto vorhanden: Ersteinrichtung über /einrichtung. */
  setupNeeded: boolean;
};

/* ------------------------------------------------------------------ */
/* Ersteinrichtung                                                    */
/* ------------------------------------------------------------------ */

const setupCode = z.string().trim().min(1, 'Bitte den Einrichtungscode eingeben.').max(40);
const instanceName = z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(60);

export const setupCodeInput = z.object({ code: setupCode });
export const setupAdminInput = z.object({
  code: setupCode,
  instanceName,
  name,
  email: z.email('Bitte eine gültige E-Mail-Adresse eingeben.'),
  /** Fehlt bei Anmeldung mit Microsoft. */
  password: z.string().min(10, 'Mindestens 10 Zeichen.').max(128).optional(),
});
export const setupInstanceInput = z.object({ instanceName });
export const setupWorkspacesInput = z.object({
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        name,
        kind: z.enum(workspaceKinds),
        /** Eigene Rolle im Workspace; null = nicht beitreten. */
        join: z.enum(workspaceRoles).nullable(),
      }),
    )
    .min(1, 'Mindestens ein Workspace.')
    .max(20),
});
export const setupDeputyInput = z.object({
  email: z.email('Bitte eine gültige E-Mail-Adresse eingeben.'),
  workspaceIds: z.array(z.string()).max(20).default([]),
});

export type SetupWorkspaceDto = WorkspaceDto & {
  role: WorkspaceRole | null;
  members: number;
  /** Nur Parteien: Outlook-Abgleich verbunden. */
  outlookConnected: boolean;
};
export type SetupDto = {
  instanceName: string;
  publicUrl: string;
  completed: boolean;
  microsoft: boolean;
  outlook: boolean;
  workspaces: SetupWorkspaceDto[];
  /** Offene Einladungen (ohne Instanz-Admins). */
  invitations: number;
  /** Weitere Instanz-Admins (Konten und offene Einladungen). */
  deputies: { email: string; name: string | null; pending: boolean; link: string | null }[];
};

/* ------------------------------------------------------------------ */
/* Wiki                                                               */
/* ------------------------------------------------------------------ */

/** Rechte an einer Seite, aufsteigend; jede Stufe schließt die vorherige ein. */
export const pageLevels = ['read', 'comment', 'edit', 'full'] as const;
export type PageLevel = (typeof pageLevels)[number];
export type PageAccessLevel = PageLevel | 'none';
export const levelRank: Record<PageAccessLevel, number> = {
  none: 0,
  read: 1,
  comment: 2,
  edit: 3,
  full: 4,
};
export const atLeast = (level: PageAccessLevel, min: PageLevel) =>
  levelRank[level] >= levelRank[min];

export const subjectTypes = ['workspace', 'user'] as const;
export type SubjectType = (typeof subjectTypes)[number];

const pageTitle = z.string().max(200);
const pageIcon = z.string().max(16).nullable();

export const createPageInput = z.object({
  workspaceId: z.string().min(1),
  parentId: z.string().min(1).nullable().default(null),
  /** Persönliche Seite („Meine Seiten“), nur ohne übergeordnete Seite. */
  private: z.boolean().default(false),
  title: pageTitle.default(''),
  icon: pageIcon.default(null),
  /**
   * 'database' legt eine Datenbank mit Namensfeld und Tabellenansicht an; 'canvas' eine
   * Zeichenfläche; 'folder' einen Ordner ohne eigenen Inhalt.
   */
  kind: z.enum(['page', 'database', 'canvas', 'snippet', 'folder']).default('page'),
  /** Entwurf: wird verworfen, wenn die Seite ohne jede Bearbeitung wieder verlassen wird. */
  draft: z.boolean().default(false),
});
export const updatePageInput = z.object({ title: pageTitle.optional(), icon: pageIcon.optional() });
export const movePageInput = z.object({
  parentId: z.string().min(1).nullable(),
  /** Nur ohne parentId: true = in „Meine Seiten“, false = in den Workspace. */
  private: z.boolean().default(false),
  position: z.number().finite(),
});
export const pageGrantInput = z.object({
  subjectType: z.enum(subjectTypes),
  subjectId: z.string().min(1),
  level: z.enum(pageLevels),
});
export const updateAccessInput = z.object({
  restricted: z.boolean(),
  grants: z.array(pageGrantInput).max(100),
});

export type PageKind = 'page' | 'database' | 'row' | 'canvas' | 'snippet' | 'folder';
export type PageNodeDto = {
  id: string;
  kind: PageKind;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  position: number;
  private: boolean;
  restricted: boolean;
  /** Hat Freigaben an andere Workspaces oder Personen. */
  shared: boolean;
  level: PageLevel;
  updatedAt: string;
};
export type PageTreeDto = {
  /** Seiten des Workspaces und „Meine Seiten“. */
  pages: PageNodeDto[];
  /** Seiten aus anderen Workspaces, die mit dir oder diesem Workspace geteilt sind. */
  shared: (PageNodeDto & { workspaceName: string })[];
};
/** Persönlicher Favorit (angeheftet) in der Seitenleiste. */
export type FavoriteDto = {
  pageId: string;
  kind: PageKind;
  /** Modul-Datenbank (Projekte, Kontakte …), sonst null. */
  module: string | null;
  workspaceId: string;
  workspaceName: string;
  title: string;
  icon: string | null;
  position: number;
};
export const favoriteInput = z.object({ position: z.number().finite().optional() });
export type PageCrumbDto = { id: string; title: string; icon: string | null };
export type PageDto = PageNodeDto & {
  workspaceName: string;
  /** Gesetzt bei der Datenbank eines festen Moduls (z. B. 'projekte'). */
  module: string | null;
  crumbs: PageCrumbDto[];
  createdBy: string | null;
  /** Für „neu angelegt“: neue eigene Seiten öffnen direkt im Bearbeitungsmodus. */
  createdById: string | null;
  updatedBy: string | null;
  createdAt: string;
  /** Eigener, noch unbearbeiteter Entwurf: beim Verlassen ohne Änderung verwerfen. */
  draft: boolean;
};
export type PageGrantDto = {
  subjectType: SubjectType;
  subjectId: string;
  name: string;
  detail: string | null;
  level: PageLevel;
  /** Von einer übergeordneten Seite geerbt (hier nicht änderbar). */
  inheritedFrom: PageCrumbDto | null;
};
export type PageAccessDto = {
  restricted: boolean;
  /** Eine übergeordnete Seite ist eingeschränkt. */
  restrictedAbove: boolean;
  private: boolean;
  workspaceName: string;
  grants: PageGrantDto[];
  candidates: {
    workspaces: { id: string; name: string }[];
    users: { id: string; name: string; email: string }[];
  };
};
export type PageVersionDto = {
  id: string;
  createdAt: string;
  authors: string[];
  /** Vor dem Wiederherstellen gesichert: Zeitpunkt der wiederhergestellten Version. */
  restoredFrom: string | null;
};
export type PageVersionDetailDto = PageVersionDto & {
  title: string;
  content: Record<string, unknown>;
};
export type TrashItemDto = {
  id: string;
  title: string;
  icon: string | null;
  deletedAt: string;
  deletedBy: string | null;
  purgeAt: string;
};
export type SearchHitDto = {
  id: string;
  title: string;
  icon: string | null;
  workspaceId: string;
  workspaceName: string;
  snippet: string;
};
export type RecentPageDto = PageCrumbDto & {
  workspaceId: string;
  updatedAt: string;
  updatedBy: string | null;
};
export type FileDto = { id: string; url: string; name: string; mime: string; size: number };
export type UpdateAccessInput = z.input<typeof updateAccessInput>;

/* ------------------------- Kommentare ------------------------- */

export const commentInput = z.object({ body: z.string().trim().min(1).max(10000) });

/** Ort einer Erwähnung im Canvas: Punkt (w/h 0), Bereich oder Elemente (mit Umriss beim Anlegen). */
export const canvasAnchor = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().min(0).default(0),
  h: z.number().finite().min(0).default(0),
  elements: z.array(z.string().max(64)).max(500).default([]),
});
export type CanvasAnchor = z.infer<typeof canvasAnchor>;

/** Neuer Kommentar: optional als Antwort oder mit Ort im Canvas. */
export const commentCreateInput = commentInput.extend({
  parentId: z.string().max(64).optional(),
  anchor: canvasAnchor.optional(),
});

export type CommentDto = {
  id: string;
  author: { id: string; name: string } | null;
  body: string;
  /** Erwähnte Personen und Seiten (für die Anzeige), Schlüssel wie im Text. */
  mentions: Record<string, MentionRef>;
  /** Antwort auf diesen Kommentar. */
  parentId: string | null;
  /** Ort im Canvas. */
  anchor: CanvasAnchor | null;
  createdAt: string;
  editedAt: string | null;
  /** Darf bearbeiten bzw. löschen. */
  canEdit: boolean;
  canDelete: boolean;
};

export type NotificationDto = {
  id: string;
  /** Erwähnung oder Zuweisung einer Aufgabe. */
  kind: 'mention' | 'task';
  /** Wo erwähnt: Kommentar, Seiteninhalt oder Feld eines Datenbankeintrags. */
  source: MentionSource;
  page: { id: string; title: string; workspaceId: string; icon: string | null; kind: PageKind };
  actor: { id: string; name: string } | null;
  /** Anfang des Kommentars bzw. Feldname, Erwähnungen als Namen. */
  excerpt: string;
  /** Gesprächsfaden (erster Kommentar), z. B. für die Stelle im Canvas. */
  threadId: string | null;
  createdAt: string;
  read: boolean;
};

export * from './mentions';
export * from './database';
export * from './formula';
export * from './times';
export * from './calendar';
export * from './rooms';
export * from './costs';
export * from './colors';

/* ------------------------- Snippets ------------------------- */

/**
 * Freigabe eines Snippets:
 * - private: nur für die Person, die es angelegt hat
 * - workspace: bürointern, alle Mitglieder des Workspace nutzen und bearbeiten
 * - instance: alle der Instanz (alle Workspaces) nutzen es, bearbeiten bleibt beim Büro
 */
export const snippetScopes = ['private', 'workspace', 'instance'] as const;
export type SnippetScope = (typeof snippetScopes)[number];

/** Wiederverwendbarer Baustein (Seite der Art „snippet“). */
export type SnippetDto = {
  id: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  scope: SnippetScope;
  owner: { id: string; name: string } | null;
  /** Klartext (Anfang), für Vorschau und Einfügen in einfache Felder. */
  text: string;
  updatedAt: string;
  canEdit: boolean;
  /** Darf die Freigabe ändern (wer es angelegt hat oder Vollzugriff hat). */
  canShare: boolean;
};

export const snippetCreateInput = z.object({
  workspaceId: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  /** Inhalt als ProseMirror-JSON (aus dem Editor) oder als Klartext. */
  content: z.record(z.string(), z.unknown()).optional(),
  text: z.string().max(20000).optional(),
  scope: z.enum(snippetScopes).default('private'),
});

export const snippetShareInput = z.object({ scope: z.enum(snippetScopes) });

/* ---------------------- Blöcke im Seiteneditor ---------------------- */

/** Vorschau einer Webseite für den Link-Block (vom Server abgerufen). */
export type LinkPreviewDto = {
  url: string;
  title: string | null;
  description: string | null;
  /** Vorschaubild (og:image), absolute Adresse. */
  image: string | null;
  siteName: string | null;
  /** Hostname ohne „www.“ */
  host: string;
};

/** Kontakt-Eintrag für den Kontakt-Block. */
export type ContactCardDto = {
  id: string;
  workspaceId: string;
  name: string;
  icon: string | null;
  /** Kontakt-Datenbank (für Live-Aktualisierung). */
  databaseId: string | null;
  /** Bild des Kontakts (URL) oder null. */
  image: string | null;
  /** 'person' | 'firma' | null */
  art: string | null;
  firma: string | null;
  funktion: string | null;
  email: string | null;
  telefon: string | null;
  mobil: string | null;
};

/** Projekt-Eintrag für den Projekt-Block: Hauptbild, Name und wichtige feste Felder. */
export type ProjectCardDto = {
  id: string;
  workspaceId: string;
  name: string;
  /** Projekt-Datenbank (für Live-Aktualisierung). */
  databaseId: string | null;
  /** Hauptbild (URL) oder null. */
  image: string | null;
  /** Projektnummer als Text (für Auswahlliste und Kopfzeile). */
  nummer: string | null;
  /** Felder für die Karte (Status, Leitung, Bauherr, Ort, Beginn, Ende), in dieser Reihenfolge. */
  fields: FieldDto[];
  cells: Record<string, CellDto>;
};

/** Projekt zur Auswahl im Projekt-Block (ohne Felder). */
export type ProjectOptionDto = Omit<ProjectCardDto, 'fields' | 'cells'>;
export * from './weeks';
