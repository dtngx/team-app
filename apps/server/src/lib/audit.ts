import type { Db } from '../db/client.js';
import { auditLog } from '../db/schema.js';
import { newId } from './ids.js';

export type AuditEntry = {
  actorId?: string | null;
  action: string;
  workspaceId?: string | null;
  targetId?: string | null;
  details?: Record<string, unknown>;
};

/** Sicherheitsrelevante Aktionen protokollieren (Anmeldung, Rechte, Einladungen …). */
export async function audit(db: Db, entry: AuditEntry) {
  await db.insert(auditLog).values({ id: newId(), ...entry });
}
