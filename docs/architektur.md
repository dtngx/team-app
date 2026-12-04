# Architektur

Ein Container mit der App (API und Oberfläche), PostgreSQL und ein Sicherungsdienst; alles in
`compose.yaml`. Die Entscheidungen dahinter stehen in den Planungsdokumenten
(„Team-App: Grundgerüst & offene Fragen“ und „Team-App: Datenmodell & Rechtekonzept“).

## Bausteine

| Baustein   | Wahl                                  | Warum                                                                      |
| ---------- | ------------------------------------- | -------------------------------------------------------------------------- |
| Sprache    | TypeScript überall                    | Ein Typensystem für Server und Oberfläche                                  |
| Server     | Fastify 5                             | Schnell, schlank, gut typisiert                                            |
| Datenbank  | PostgreSQL 17, Drizzle ORM            | Mandanten, JSONB für freie Felder, Volltextsuche auf Deutsch               |
| Anmeldung  | better-auth                           | Microsoft 365, E-Mail/Passwort, TOTP-2FA in einer Bibliothek               |
| Oberfläche | React 19, Vite, TanStack Router/Query | Großes Ökosystem; Editor (Tiptap) und Canvas (Excalidraw) sind React-first |
| Schriften  | Inter, JetBrains Mono                 | Google Fonts, lokal ausgeliefert (kein Abruf bei Google, DSGVO)            |

## Datenmodell (Grundgerüst)

- `user`, `session`, `account`, `verification`, `two_factor`: Anmeldung (Felder von better-auth vorgegeben).
  `user.instance_role` = `admin` | `user`, `user.disabled_at` sperrt eine Person.
- `workspace`: Partei oder gemeinsamer Bereich (`kind` = `partei` | `gemeinsam`).
- `membership`: Person × Workspace mit Rolle `admin` | `member`.
- `invitation`: Einladung für noch unbekannte Adressen; ein Link kann mehrere Workspaces umfassen.
- `audit_log`: Protokoll sicherheitsrelevanter Aktionen.

## Rechte

- Instanz-Admins sehen und verwalten alle Workspaces und Personen.
- Workspace-Admins verwalten Mitglieder und Einstellungen ihres Workspaces.
- Mitglieder sehen nur ihre Workspaces; fremde Workspaces antworten mit „nicht gefunden“.
- Jeder Workspace behält mindestens eine Admin-Person; es gibt immer mindestens eine Instanz-Admin-Person.

## Anmeldung

- Öffentliche Registrierung ist gesperrt. Ein Konto entsteht nur, wenn für die E-Mail-Adresse eine
  offene Einladung existiert (Microsoft) bzw. über den Einladungslink (Passwort).
- Konten mit Passwort brauchen TOTP-2FA; bis dahin antwortet die API mit `two_factor_required`.
- Bei Microsoft-Konten regelt Microsoft die 2FA.
