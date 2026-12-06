import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { invitation, membership, user, type InvitationGrant } from '../db/schema.js';
import { audit } from './audit.js';
import { newId, newToken } from './ids.js';

export const INVITATION_DAYS = 14;

const normalize = (email: string) => email.trim().toLowerCase();
const expiry = () => new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000);

export async function findOpenInvitation(db: Db, email: string) {
  const [row] = await db
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.email, normalize(email)),
        isNull(invitation.acceptedAt),
        gt(invitation.expiresAt, new Date()),
      ),
    );
  return row;
}

export async function findInvitationByToken(db: Db, token: string) {
  const [row] = await db
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.token, token),
        isNull(invitation.acceptedAt),
        gt(invitation.expiresAt, new Date()),
      ),
    );
  return row;
}

/** Nach dem Anlegen eines Kontos: Workspaces und Rollen aus der Einladung übernehmen. */
export async function acceptInvitationForUser(db: Db, userId: string, email: string) {
  const open = await findOpenInvitation(db, email);
  if (!open) return;
  await db.transaction(async (tx) => {
    for (const g of open.grants) {
      await tx
        .insert(membership)
        .values({ workspaceId: g.workspaceId, userId, role: g.role })
        .onConflictDoNothing();
    }
    if (open.instanceAdmin) {
      await tx.update(user).set({ instanceRole: 'admin' }).where(eq(user.id, userId));
    }
    await tx.update(invitation).set({ acceptedAt: new Date() }).where(eq(invitation.id, open.id));
  });
  await audit(db, {
    actorId: userId,
    action: 'einladung_angenommen',
    targetId: open.id,
    details: { grants: open.grants, instanceAdmin: open.instanceAdmin },
  });
}

/**
 * Lädt eine Person in einen Workspace ein.
 * Hat sie schon ein Konto, wird sie direkt Mitglied; sonst entsteht (oder erweitert sich)
 * eine Einladung, deren Link die einladende Person weitergibt.
 */
export async function inviteToWorkspace(
  db: Db,
  input: { email: string; workspaceId: string; role: InvitationGrant['role']; invitedBy: string },
): Promise<{ kind: 'member'; userId: string } | { kind: 'invitation'; token: string }> {
  const email = normalize(input.email);
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (existing) {
    await db
      .insert(membership)
      .values({ workspaceId: input.workspaceId, userId: existing.id, role: input.role })
      .onConflictDoUpdate({
        target: [membership.workspaceId, membership.userId],
        set: { role: input.role },
      });
    await audit(db, {
      actorId: input.invitedBy,
      action: 'mitglied_hinzugefuegt',
      workspaceId: input.workspaceId,
      targetId: existing.id,
      details: { role: input.role },
    });
    return { kind: 'member', userId: existing.id };
  }

  const grant: InvitationGrant = { workspaceId: input.workspaceId, role: input.role };
  const open = await findOpenInvitation(db, email);
  let token: string;
  if (open) {
    const grants = [...open.grants.filter((g) => g.workspaceId !== grant.workspaceId), grant];
    await db
      .update(invitation)
      .set({ grants, expiresAt: expiry() })
      .where(eq(invitation.id, open.id));
    token = open.token;
  } else {
    // Abgelaufene, nie angenommene Einladungen für dieselbe Adresse aufräumen.
    await db
      .delete(invitation)
      .where(and(eq(invitation.email, email), isNull(invitation.acceptedAt)));
    token = newToken();
    await db.insert(invitation).values({
      id: newId(),
      token,
      email,
      grants: [grant],
      invitedBy: input.invitedBy,
      expiresAt: expiry(),
    });
  }
  await audit(db, {
    actorId: input.invitedBy,
    action: 'eingeladen',
    workspaceId: input.workspaceId,
    details: { email, role: input.role },
  });
  return { kind: 'invitation', token };
}

/** Einladung für die erste Instanz-Admin-Person (beim ersten Start). */
export async function ensureBootstrapInvitation(
  db: Db,
  email: string,
  grants: InvitationGrant[],
): Promise<string> {
  const open = await findOpenInvitation(db, email);
  if (open) return open.token;
  await db
    .delete(invitation)
    .where(and(eq(invitation.email, normalize(email)), isNull(invitation.acceptedAt)));
  const token = newToken();
  await db.insert(invitation).values({
    id: newId(),
    token,
    email: normalize(email),
    grants,
    instanceAdmin: true,
    expiresAt: expiry(),
  });
  return token;
}

/**
 * Weitere Instanz-Admin-Person (z. B. Vertretung). Mit Konto: Rolle setzen;
 * sonst Einladung (bestehende offene Einladung wird erweitert).
 */
export async function inviteInstanceAdmin(
  db: Db,
  input: { email: string; grants: InvitationGrant[]; invitedBy: string },
): Promise<{ kind: 'member'; userId: string } | { kind: 'invitation'; token: string }> {
  const email = normalize(input.email);
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (existing) {
    await db.transaction(async (tx) => {
      await tx.update(user).set({ instanceRole: 'admin' }).where(eq(user.id, existing.id));
      for (const g of input.grants) {
        await tx
          .insert(membership)
          .values({ workspaceId: g.workspaceId, userId: existing.id, role: g.role })
          .onConflictDoNothing();
      }
    });
    await audit(db, {
      actorId: input.invitedBy,
      action: 'person_geaendert',
      targetId: existing.id,
      details: { instanceRole: 'admin' },
    });
    return { kind: 'member', userId: existing.id };
  }
  const open = await findOpenInvitation(db, email);
  let token: string;
  if (open) {
    const ids = new Set(input.grants.map((g) => g.workspaceId));
    const grants = [...open.grants.filter((g) => !ids.has(g.workspaceId)), ...input.grants];
    await db
      .update(invitation)
      .set({ grants, instanceAdmin: true, expiresAt: expiry() })
      .where(eq(invitation.id, open.id));
    token = open.token;
  } else {
    await db
      .delete(invitation)
      .where(and(eq(invitation.email, email), isNull(invitation.acceptedAt)));
    token = newToken();
    await db.insert(invitation).values({
      id: newId(),
      token,
      email,
      grants: input.grants,
      instanceAdmin: true,
      invitedBy: input.invitedBy,
      expiresAt: expiry(),
    });
  }
  await audit(db, {
    actorId: input.invitedBy,
    action: 'eingeladen',
    details: { email, instanceAdmin: true, grants: input.grants },
  });
  return { kind: 'invitation', token };
}

/**
 * Ersteinrichtung: Einladung für die erste Admin-Person anlegen. Ältere offene
 * Einladungen ohne einladende Person (frühere Versuche) werden verworfen.
 */
export async function createSetupInvitation(db: Db, email: string): Promise<string> {
  await db
    .delete(invitation)
    .where(
      and(
        isNull(invitation.acceptedAt),
        or(isNull(invitation.invitedBy), eq(invitation.email, normalize(email))),
      ),
    );
  const token = newToken();
  await db.insert(invitation).values({
    id: newId(),
    token,
    email: normalize(email),
    grants: [],
    instanceAdmin: true,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  return token;
}
