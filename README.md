# Team-App

Selbst gehostete Arbeits-App für KEKS ARCHITEKTEN, Invention Architekten, studio T und das gemeinsame Büro E2:
Wiki, Datenbanken, Projekte, Zeiten, Kalender, Räume, Kosten, Canvas und Snippets in einer Oberfläche (Aufbau in Phasen).

**Stand: Wiki (Schritt 4).** Anmeldung (Microsoft 365 oder E-Mail/Passwort mit Pflicht-2FA),
Einladungen, Workspaces mit Rollen, Verwaltung, Protokoll, Docker-Stack mit täglicher Sicherung.
Seiten mit Seitenbaum, Echtzeit-Bearbeitung, Bildern und Dateien, Freigaben, Verlauf, Papierkorb und Volltextsuche.

## Aufbau

| Ordner            | Inhalt                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------- |
| `apps/server`     | API (Fastify, TypeScript), Anmeldung (better-auth), Datenbank (PostgreSQL, Drizzle)    |
| `apps/web`        | Oberfläche (React, Vite, TanStack Router/Query), Design nach dem abgestimmten Prototyp |
| `packages/shared` | Typen und Eingabeprüfungen, die Server und Oberfläche teilen                           |
| `docs/`           | Betrieb auf der Synology, Architektur                                                  |

## Entwickeln

Voraussetzungen: Node 22+, pnpm 10 (`corepack enable`), PostgreSQL 16+ (lokal oder `docker compose up db`).

```sh
pnpm install
cp .env.example .env          # Werte für die Entwicklung eintragen, z. B.:
#   PUBLIC_URL=http://localhost:5173
#   DATABASE_URL=postgres://teamapp:teamapp@localhost:5432/teamapp
#   BETTER_AUTH_SECRET=<openssl rand -base64 32>
#   BOOTSTRAP_ADMIN_EMAIL=du@example.de
pnpm dev                      # Server auf :3000, Oberfläche auf :5173
```

Beim ersten Start legt der Server die Workspaces aus `SEED_WORKSPACES` an und schreibt einen
**Einladungslink** für `BOOTSTRAP_ADMIN_EMAIL` ins Log. Über diesen Link wird das erste Konto angelegt.

| Befehl             | Zweck                                                                     |
| ------------------ | ------------------------------------------------------------------------- |
| `pnpm typecheck`   | Typprüfung aller Pakete                                                   |
| `pnpm test`        | Tests (Server braucht eine leere Test-Datenbank, siehe unten)             |
| `pnpm build`       | Oberfläche und Server bauen                                               |
| `pnpm db:generate` | Nach Änderungen an `apps/server/src/db/schema.ts` eine Migration erzeugen |

Tests nutzen `TEST_DATABASE_URL` (Standard: `postgres://teamapp:teamapp@localhost:5432/teamapp_test`).
Die Test-Datenbank wird bei jedem Lauf **vollständig geleert**.

## Betrieb

Siehe [docs/betrieb-synology.md](docs/betrieb-synology.md): Installation als Docker-Projekt auf der
Synology, Microsoft-365-Anmeldung, Reverse Proxy, Sicherung und Wiederherstellung, Updates.

## Grundsätze

- Alles gehört genau einem Workspace; geteilt wird über Freigaben, nicht über Kopien.
- Konten entstehen nur über Einladungen. Öffentliche Registrierung ist gesperrt.
- Konten mit Passwort müssen 2FA einrichten, bevor sie die App nutzen können.
- Sicherheitsrelevante Aktionen stehen im Protokoll (Verwaltung → Protokoll).
- Alle Texte der Oberfläche liegen in `apps/web/src/i18n/de.ts` (weitere Sprachen vorbereitet).
