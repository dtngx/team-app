import type { InvitationGrant } from './db/schema.js';
import { sql } from 'drizzle-orm';
import { workspaceKinds, type WorkspaceKind } from '@team-app/shared';
import type { Db } from './db/client.js';
import { user, workspace } from './db/schema.js';
import type { Env } from './env.js';
import { newId } from './lib/ids.js';
import { ensureBootstrapInvitation } from './lib/invitations.js';

export type SeedWorkspace = { name: string; kind: WorkspaceKind; admin: boolean };

/** "KEKS ARCHITEKTEN:partei:admin;Büro E2:gemeinsam:admin" → Liste */
export function parseSeedWorkspaces(value: string): SeedWorkspace[] {
  return value
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name = '', kind = 'partei', flag] = entry.split(':').map((p) => p.trim());
      if (!name) throw new Error(`SEED_WORKSPACES: leerer Name in "${entry}"`);
      if (!workspaceKinds.includes(kind as WorkspaceKind)) {
        throw new Error(`SEED_WORKSPACES: Art "${kind}" unbekannt (partei oder gemeinsam)`);
      }
      return { name, kind: kind as WorkspaceKind, admin: flag === 'admin' };
    });
}

/**
 * Erster Start: Workspaces anlegen und eine Einladung für die erste Admin-Person erzeugen.
 * Gibt den Einladungslink zurück, falls einer nötig ist.
 */
export async function bootstrap(db: Db, env: Env): Promise<string | null> {
  const seeds = parseSeedWorkspaces(env.SEED_WORKSPACES);
  const [{ n: wsCount } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(workspace);
  const grants: InvitationGrant[] = [];
  if (wsCount === 0 && seeds.length) {
    for (const s of seeds) {
      const id = newId();
      await db.insert(workspace).values({ id, name: s.name, kind: s.kind });
      if (s.admin) grants.push({ workspaceId: id, role: 'admin' });
    }
  }

  const [{ n: userCount } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(user);
  if (userCount > 0 || !env.BOOTSTRAP_ADMIN_EMAIL) return null;

  if (grants.length === 0 && seeds.some((s) => s.admin)) {
    // Workspaces existieren schon (Neustart vor der ersten Anmeldung): Grants neu ermitteln.
    const rows = await db.select().from(workspace);
    for (const s of seeds.filter((x) => x.admin)) {
      const ws = rows.find((r) => r.name === s.name);
      if (ws) grants.push({ workspaceId: ws.id, role: 'admin' });
    }
  }
  const token = await ensureBootstrapInvitation(db, env.BOOTSTRAP_ADMIN_EMAIL, grants);
  return new URL(`/einladung/${token}`, env.PUBLIC_URL).href;
}
