import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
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
/* Workspaces, Mitgliedschaften, Einladungen                          */
/* ------------------------------------------------------------------ */

/** Eine Partei (z. B. ein Büro) oder ein gemeinsamer Bereich (Coworking). */
export const workspace = pgTable('workspace', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** 'partei' | 'gemeinsam' */
  kind: text().notNull(),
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
