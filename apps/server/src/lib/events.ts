import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import type { CurrentUser } from './access.js';
import { databaseAccess, loadViewer } from './pages.js';

type Socket = { send: (data: string) => void; readyState: number };
type Client = { socket: Socket; user: CurrentUser; topics: Set<string> };

/**
 * Live-Aktualisierung von Datenbanken.
 * Die Oberfläche abonniert Datenbanken (mit Leserecht oder geteilten Einträgen) und lädt nach, wenn sich etwas ändert.
 * Es werden nur IDs verschickt, keine Inhalte; Rechte prüft der normale Abruf.
 */
export function createEvents(db: Db) {
  const clients = new Set<Client>();

  const send = (topic: string, payload: object) => {
    const msg = JSON.stringify({ topic, ...payload });
    for (const c of clients) {
      if (c.topics.has(topic) && c.socket.readyState === 1) c.socket.send(msg);
    }
  };

  return {
    connect(socket: Socket, user: CurrentUser) {
      const client: Client = { socket, user, topics: new Set() };
      clients.add(client);
      return {
        async message(raw: string) {
          let msg: { type?: string; id?: unknown };
          try {
            msg = JSON.parse(raw) as typeof msg;
          } catch {
            return;
          }
          if (typeof msg.id !== 'string' || msg.id.length > 64) return;
          if (msg.type === 'unsub') {
            client.topics.delete(msg.id);
            return;
          }
          if (msg.type !== 'sub' || client.topics.size >= 100) return;
          // Leserecht an der Datenbank oder an einzeln geteilten Einträgen; sonst still ignorieren.
          const access = await databaseAccess(db, await loadViewer(db, user), msg.id).catch(
            () => null,
          );
          if (access) client.topics.add(msg.id);
        },
        close() {
          clients.delete(client);
        },
      };
    },

    /**
     * Änderung an einer Datenbank melden; auch Datenbanken, die per Relation
     * auf sie zeigen (deren Rollups und Formeln sich dadurch ändern).
     */
    async changed(databaseId: string, by: string) {
      const res = await db.execute<{ id: string }>(sql`
        select distinct database_id as id from db_field
        where type = 'relation' and options->>'databaseId' = ${databaseId}`);
      const ids = new Set([databaseId, ...[...res].map((r) => r.id)]);
      for (const id of ids) send(id, { type: 'changed', by });
    },

    close() {
      clients.clear();
    },
  };
}

export type Events = ReturnType<typeof createEvents>;
