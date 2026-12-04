import type { InstanceRole, WorkspaceRole } from '@team-app/shared';
import { and, eq } from 'drizzle-orm';
import type { IncomingHttpHeaders } from 'node:http';
import type { Auth } from '../auth.js';
import type { Db } from '../db/client.js';
import { account, membership, user } from '../db/schema.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  instanceRole: InstanceRole;
  twoFactorEnabled: boolean;
  hasPassword: boolean;
  /** Lokale Konten brauchen 2FA, bevor sie die App nutzen dürfen. */
  needsTwoFactorSetup: boolean;
};

export function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  return headers;
}

export async function loadCurrentUser(
  db: Db,
  auth: Auth,
  raw: IncomingHttpHeaders,
): Promise<CurrentUser | null> {
  const session = await auth.api.getSession({ headers: toHeaders(raw) });
  if (!session) return null;
  const [row] = await db.select().from(user).where(eq(user.id, session.user.id));
  if (!row || row.disabledAt) return null;
  const [credential] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, row.id), eq(account.providerId, 'credential')));
  const hasPassword = Boolean(credential);
  const twoFactorEnabled = Boolean(row.twoFactorEnabled);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    image: row.image,
    instanceRole: row.instanceRole === 'admin' ? 'admin' : 'user',
    twoFactorEnabled,
    hasPassword,
    needsTwoFactorSetup: hasPassword && !twoFactorEnabled,
  };
}

export async function getRole(
  db: Db,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: membership.role })
    .from(membership)
    .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId)));
  return row ? (row.role as WorkspaceRole) : null;
}

/** Mitglied des Workspaces oder Instanz-Admin. */
export async function assertCanView(db: Db, current: CurrentUser, workspaceId: string) {
  if (current.instanceRole === 'admin') return;
  if (!(await getRole(db, workspaceId, current.id))) {
    throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
  }
}

/** Admin des Workspaces oder Instanz-Admin. */
export async function assertCanAdmin(db: Db, current: CurrentUser, workspaceId: string) {
  if (current.instanceRole === 'admin') return;
  const role = await getRole(db, workspaceId, current.id);
  if (!role) throw new HttpError(404, 'not_found', 'Workspace nicht gefunden.');
  if (role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'Nur Admins dieses Workspaces dürfen das.');
  }
}

export function assertInstanceAdmin(current: CurrentUser) {
  if (current.instanceRole !== 'admin') {
    throw new HttpError(403, 'forbidden', 'Nur für Instanz-Admins.');
  }
}
