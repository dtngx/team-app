import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ */
/* Anmeldung (Tabellen von better-auth, Feldnamen fest vorgegeben)     */
/* ------------------------------------------------------------------ */

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  twoFactorEnabled: boolean().default(false),
  /** Rolle in der ganzen Installation: 'admin' oder 'user'. */
  instanceRole: text().notNull().default('user'),
  /** Gesperrte Personen können sich nicht mehr anmelden. */
  disabledAt: timestamp({ withTimezone: true }),
  /** Einführung für neue Personen abgeschlossen (User-Onboarding, folgt). */
  onboardedAt: timestamp({ withTimezone: true }),
  /** Selbst gewählte Personenfarbe (#rrggbb); null = automatisch aus der ID. */
  color: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  'session',
  {
    id: text().primaryKey(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    token: text().notNull().unique(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier)],
);

export const twoFactor = pgTable(
  'two_factor',
  {
    id: text().primaryKey(),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId), index().on(t.secret)],
);

/* ------------------------------------------------------------------ */
/* Instanz (eine Zeile mit id 'main')                                 */
/* ------------------------------------------------------------------ */

export const instance = pgTable('instance', {
  id: text().primaryKey(),
  /** Anzeigename der Installation, z. B. im Anmeldefenster. */
  name: text().notNull().default('Team-App'),
  /** Einmal-Code für die Ersteinrichtung; nur gültig, solange es kein Konto gibt. */
  setupCode: text(),
  /** Einrichtungsassistent abgeschlossen. */
  setupCompletedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Workspaces, Mitgliedschaften, Einladungen                          */
/* ------------------------------------------------------------------ */

/** Eine Partei (z. B. ein Büro) oder ein gemeinsamer Bereich (Coworking). */
export const workspace = pgTable('workspace', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** 'partei' | 'gemeinsam' */
  kind: text().notNull(),
  /** Leitfarbe (#rrggbb); null = Standard-Blau. */
  accent: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const membership = pgTable(
  'membership',
  {
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** 'admin' | 'member' */
    role: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index().on(t.userId)],
);

export type InvitationGrant = { workspaceId: string; role: 'admin' | 'member' };

/**
 * Einladung für eine Person, die noch kein Konto hat.
 * Eine Einladung kann mehrere Workspaces umfassen.
 */
export const invitation = pgTable(
  'invitation',
  {
    id: text().primaryKey(),
    /** Geheimer Teil des Einladungslinks. */
    token: text().notNull().unique(),
    email: text().notNull(),
    grants: jsonb()
      .$type<InvitationGrant[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    instanceAdmin: boolean().notNull().default(false),
    invitedBy: text().references(() => user.id, { onDelete: 'set null' }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.email),
    uniqueIndex('invitation_open_email')
      .on(t.email)
      .where(sql`accepted_at is null`),
  ],
);

/* ------------------------------------------------------------------ */
/* Protokoll                                                          */
/* ------------------------------------------------------------------ */

export const auditLog = pgTable(
  'audit_log',
  {
    id: text().primaryKey(),
    at: createdAt(),
    actorId: text().references(() => user.id, { onDelete: 'set null' }),
    action: text().notNull(),
    workspaceId: text().references(() => workspace.id, { onDelete: 'set null' }),
    targetId: text(),
    details: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index().on(t.at)],
);

/* ------------------------------------------------------------------ */
/* Wiki: Seiten, Rechte, Versionen, Dateien                           */
/* ------------------------------------------------------------------ */

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
});

/**
 * Seite im Seitenbaum eines Workspaces. Der Inhalt liegt als Yjs-Dokument vor
 * (Echtzeit-Bearbeitung); content_text ist eine Klartext-Kopie für die Suche.
 */
export const page = pgTable(
  'page',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    parentId: text().references((): AnyPgColumn => page.id, { onDelete: 'cascade' }),
    /** Gesetzt bei persönlichen Seiten („Meine Seiten“); Unterseiten erben das. */
    ownerId: text().references(() => user.id, { onDelete: 'cascade' }),
    /** 'page' | 'database' | 'canvas' | 'row' (Eintrag einer Datenbank, parent = Datenbank) */
    kind: text().notNull().default('page'),
    /** Feste Module ('projekte', 'kontakte' …): eine Datenbank je Workspace. */
    module: text(),
    title: text().notNull().default(''),
    icon: text(),
    position: doublePrecision().notNull().default(0),
    /** Werte der Felder bei Einträgen, nach Feld-ID. */
    props: jsonb()
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Eingeschränkt: Workspace-Mitglieder haben hier (und darunter) keinen Standardzugriff. */
    restricted: boolean().notNull().default(false),
    ydoc: bytea(),
    contentText: text().notNull().default(''),
    /**
     * Frisch angelegt und noch nicht bearbeitet. Wird beim Verlassen ohne jede Änderung
     * verworfen (keine leeren Einträge „Ohne Titel“).
     */
    draft: boolean().notNull().default(false),
    /** Vorschaubild eines Canvas (PNG, klein) für die Übersicht. */
    preview: bytea(),
    createdById: text().references(() => user.id, { onDelete: 'set null' }),
    updatedById: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Papierkorb: nach 30 Tagen endgültig gelöscht. */
    deletedAt: timestamp({ withTimezone: true }),
    deletedById: text().references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.parentId),
    uniqueIndex('page_module').on(t.workspaceId, t.module),
    index('page_search').using(
      'gin',
      sql`to_tsvector('german', ${t.title} || ' ' || ${t.contentText})`,
    ),
  ],
);

/** Recht an einer Seite für einen Workspace oder eine Person; gilt auch für Unterseiten. */
export const pagePermission = pgTable(
  'page_permission',
  {
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    /** 'workspace' | 'user' */
    subjectType: text().notNull(),
    subjectId: text().notNull(),
    /** 'read' | 'comment' | 'edit' | 'full' */
    level: text().notNull(),
    createdById: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.subjectType, t.subjectId] }),
    index().on(t.subjectType, t.subjectId),
  ],
);

/** Persönliche Favoriten (angeheftete Seiten) in der Seitenleiste, je Person sortiert. */
export const pageFavorite = pgTable(
  'page_favorite',
  {
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pageId] }), index().on(t.pageId)],
);

/** Gespeicherter Stand einer Seite (automatisch beim Bearbeiten). */
export const pageVersion = pgTable(
  'page_version',
  {
    id: text().primaryKey(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    content: jsonb().$type<Record<string, unknown>>().notNull(),
    /** Personen, die seit dem letzten Stand bearbeitet haben. */
    authorIds: jsonb()
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Gesichert vor dem Wiederherstellen der Version von diesem Zeitpunkt. */
    restoredFrom: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.pageId, t.createdAt)],
);

/** Hochgeladene Datei (Bild, PDF …), liegt im Datenordner. */
export const file = pgTable(
  'file',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    pageId: text().references(() => page.id, { onDelete: 'set null' }),
    name: text().notNull(),
    mime: text().notNull(),
    size: integer().notNull(),
    createdById: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.pageId)],
);

/* ------------------------------------------------------------------ */
/* Datenbanken: Felder und Ansichten (Einträge sind Seiten mit kind=row) */
/* ------------------------------------------------------------------ */

export const dbField = pgTable(
  'db_field',
  {
    id: text().primaryKey(),
    databaseId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    type: text().notNull(),
    /** Feste Felder eines Moduls (nicht löschbar), z. B. 'nummer'. */
    key: text(),
    options: jsonb()
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.databaseId)],
);

export const dbView = pgTable(
  'db_view',
  {
    id: text().primaryKey(),
    databaseId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    type: text().notNull(),
    config: jsonb()
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.databaseId)],
);

/* ------------------------------------------------------------------ */
/* Kommentare und Benachrichtigungen                                  */
/* ------------------------------------------------------------------ */

/** Kommentar zu einer Seite. Erwähnungen stehen im Text als „@[userId]“. */
export const pageComment = pgTable(
  'page_comment',
  {
    id: text().primaryKey(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    authorId: text().references(() => user.id, { onDelete: 'set null' }),
    body: text().notNull(),
    /** Antwort auf diesen Kommentar (Gesprächsfaden im Canvas). */
    parentId: text().references((): AnyPgColumn => pageComment.id, { onDelete: 'cascade' }),
    /** Ort im Canvas: Punkt, Bereich oder Elemente (CanvasAnchor). */
    anchor: jsonb(),
    createdAt: createdAt(),
    editedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.pageId, t.createdAt)],
);

/**
 * Verweise einer Seite (oder eines Eintrags) auf Personen und Seiten:
 * @Erwähnungen im Inhalt, in Kommentaren nicht, in Feldern eines Eintrags,
 * außerdem [[Seitenlinks]] im Inhalt. Grundlage für „Erwähnt in“ und Benachrichtigungen.
 */
export const pageMention = pgTable(
  'page_mention',
  {
    sourceId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    /** 'person' | 'page' */
    targetKind: text().notNull(),
    targetId: text().notNull(),
    /** 'doc' (Seiteninhalt) oder die ID des Feldes. */
    via: text().notNull(),
    createdById: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.targetKind, t.targetId, t.via] }),
    index().on(t.targetKind, t.targetId),
  ],
);

/** Benachrichtigung einer Person (bisher: Erwähnung in einem Kommentar). */
export const notification = pgTable(
  'notification',
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** 'mention' */
    kind: text().notNull(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    commentId: text().references(() => pageComment.id, { onDelete: 'cascade' }),
    /** Erwähnung im Inhalt ('doc') oder in einem Feld (Feld-ID); null bei Kommentaren. */
    via: text(),
    actorId: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    readAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

/* ------------------------------------------------------------------ */
/* Zeiten                                                             */
/* ------------------------------------------------------------------ */

/** Tätigkeit (Kategorie für Projektzeiten), je Workspace frei pflegbar. */
export const activity = pgTable(
  'activity',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** Nicht mehr zur Auswahl, alte Zeiten behalten sie. */
    active: boolean().notNull().default(true),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

/** Projektzeit einer Person (keine Arbeitszeiterfassung). */
export const timeEntry = pgTable(
  'time_entry',
  {
    id: text().primaryKey(),
    /** Workspace, in dem erfasst wurde (Rechte, Auswertung). */
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Eintrag im Modul Projekte (auch eines anderen Büros, wenn geteilt). */
    projectId: text()
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    activityId: text().references(() => activity.id, { onDelete: 'set null' }),
    /** Tag als JJJJ-MM-TT. */
    day: text().notNull(),
    minutes: integer().notNull(),
    note: text().notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.workspaceId, t.day), index().on(t.userId, t.day), index().on(t.projectId)],
);

/* ------------------------------------------------------------------ */
/* Kalender                                                           */
/* ------------------------------------------------------------------ */

/** Termin im Kalender eines Workspaces. */
export const calendarEvent = pgTable(
  'calendar_event',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    /** Ende (exklusiv; bei ganztägig Mitternacht nach dem letzten Tag). */
    endsAt: timestamp({ withTimezone: true }).notNull(),
    allDay: boolean().notNull().default(false),
    location: text().notNull().default(''),
    note: text().notNull().default(''),
    projectId: text().references(() => page.id, { onDelete: 'set null' }),
    createdBy: text().references(() => user.id, { onDelete: 'set null' }),
    /** Aus Outlook: dort als privat markiert; die App zeigt nur „Privat“. */
    private: boolean().notNull().default(false),
    /** Aus Outlook, aber nicht von der Person organisiert (Einladung) oder privat: nur dort ändern. */
    readOnly: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.workspaceId, t.startsAt)],
);

/** Teilnehmende eines Termins. */
export const eventAttendee = pgTable(
  'event_attendee',
  {
    eventId: text()
      .notNull()
      .references(() => calendarEvent.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] }), index().on(t.userId)],
);

/**
 * Abwesenheit einer Person (nur eintragen, keine Genehmigung).
 * Die Art sehen nur Mitglieder des Workspaces, in dem sie eingetragen wurde (D6).
 */
export const absence = pgTable(
  'absence',
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** urlaub | krank | sonstiges */
    kind: text().notNull(),
    /** Erster und letzter Tag (JJJJ-MM-TT, einschließlich). */
    fromDay: text().notNull(),
    toDay: text().notNull(),
    note: text().notNull().default(''),
    createdBy: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId, t.fromDay), index().on(t.workspaceId)],
);

/* ------------------------------------------------------------------ */
/* Räume und Geräte                                                   */
/* ------------------------------------------------------------------ */

/** Buchbare Ressource (Raum oder Gerät), gepflegt von Admins ihres Workspaces. */
export const resource = pgTable(
  'resource',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** raum | geraet */
    kind: text().notNull(),
    location: text().notNull().default(''),
    active: boolean().notNull().default(true),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

/** Buchung einer Ressource; Überschneidungen werden abgewiesen. */
export const booking = pgTable(
  'booking',
  {
    id: text().primaryKey(),
    resourceId: text()
      .notNull()
      .references(() => resource.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Büro (Partei), für das gebucht wurde. */
    partyId: text().references(() => workspace.id, { onDelete: 'set null' }),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    purpose: text().notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.resourceId, t.startsAt), index().on(t.userId, t.startsAt)],
);

/* ------------------------------------------------------------------ */
/* Kosten (gemeinsamer Workspace)                                     */
/* ------------------------------------------------------------------ */

/** Kostenart mit Verteilschlüssel (Prozent je Partei), pflegen nur Admins (D5). */
export const costCategory = pgTable(
  'cost_category',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** { [Partei-Workspace-ID]: Prozent }, Summe 100. */
    shares: jsonb().$type<Record<string, number>>().notNull(),
    active: boolean().notNull().default(true),
    position: doublePrecision().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

/** Kostenposten; Anteile nach Kostenart oder abweichend. */
export const costItem = pgTable(
  'cost_item',
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** JJJJ-MM-TT */
    day: text().notNull(),
    /** Betrag in Cent (brutto). */
    amount: integer().notNull(),
    categoryId: text().references(() => costCategory.id, { onDelete: 'set null' }),
    /** Partei, die bezahlt hat. */
    paidBy: text().references(() => workspace.id, { onDelete: 'set null' }),
    /** Abweichender Schlüssel; null = Schlüssel der Kostenart. */
    shares: jsonb().$type<Record<string, number>>(),
    receiptId: text().references(() => file.id, { onDelete: 'set null' }),
    note: text().notNull().default(''),
    createdBy: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.workspaceId, t.day)],
);

/** Kalender-Abo (iCal) je Person: geheimer Link, jederzeit neu erzeugbar. */
export const calendarFeed = pgTable('calendar_feed', {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  /** Nur der SHA-256-Hash wird gespeichert. */
  tokenHash: text().notNull().unique(),
  createdAt: createdAt(),
});

/* ------------------------------------------------------------------ */
/* Outlook-Abgleich (Microsoft Graph, App-Berechtigung je Tenant)       */
/* ------------------------------------------------------------------ */

/** Ein M365-Tenant, verbunden mit dem Workspace seines Büros (Admin-Zustimmung erteilt). */
export const outlookTenant = pgTable('outlook_tenant', {
  tenantId: text().primaryKey(),
  /** Workspace, in den Termine aus Outlook übernommen werden. */
  workspaceId: text()
    .notNull()
    .unique()
    .references(() => workspace.id, { onDelete: 'cascade' }),
  connectedBy: text().references(() => user.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

/** Outlook-Postfach einer Person und Stand des Abgleichs. */
export const outlookMailbox = pgTable('outlook_mailbox', {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  tenantId: text()
    .notNull()
    .references(() => outlookTenant.tenantId, { onDelete: 'cascade' }),
  /** Adresse des Postfachs (UPN oder E-Mail). */
  address: text().notNull(),
  /** Person hat den Abgleich für sich angehalten. */
  paused: boolean().notNull().default(false),
  /** Delta-Link von Microsoft Graph für den nächsten Abruf. */
  deltaLink: text(),
  deltaSince: timestamp({ withTimezone: true }),
  lastSyncAt: timestamp({ withTimezone: true }),
  error: text(),
});

/** Kopie eines Termins in einem Outlook-Postfach (Ersteller und Teilnehmende). */
export const outlookLink = pgTable(
  'outlook_link',
  {
    eventId: text()
      .notNull()
      .references(() => calendarEvent.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    outlookId: text().notNull(),
    /** Gleich für alle Kopien einer Besprechung; verhindert doppelte Termine. */
    iCalUId: text(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.userId] }),
    uniqueIndex().on(t.userId, t.outlookId),
    index().on(t.iCalUId),
  ],
);
