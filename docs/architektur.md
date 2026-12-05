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

## Wiki

- `page`: Seite im Baum eines Workspaces (`parent_id`). `owner_id` gesetzt = persönliche Seite („Meine Seiten“),
  Unterseiten erben das. Inhalt als Yjs-Dokument (`ydoc`), dazu Klartext (`content_text`) für die Suche
  (PostgreSQL-Volltext, deutsch). `deleted_at` = Papierkorb, nach 30 Tagen endgültig gelöscht (Aufräumen alle 6 h).
- `page_permission`: Freigabe einer Seite an einen Workspace oder eine Person mit Stufe
  `read` < `comment` < `edit` < `full`; gilt für alle Unterseiten.
- `page_version`: gespeicherter Stand (ProseMirror-JSON), beim Bearbeiten etwa alle 10 Minuten und wenn
  die letzte Person die Seite verlässt.
- `file`: hochgeladene Dateien, gespeichert unter `DATA_DIR/files/<id>`. Zugriff nur mit Leserecht auf die Seite.
- Echtzeit: Hocuspocus (Yjs) unter `/api/collab` (WebSocket, Anmeldung über das Sitzungs-Cookie,
  Herkunft wird geprüft). Wer nur lesen darf, bekommt eine schreibgeschützte Verbindung.
- Editor: Tiptap mit Slash-Menü (`/`), Seitenlinks (`[[`), Tabellen, Aufgabenlisten, Hinweisen, Bildern und Dateien.

### Rechte an Seiten (höchster Wert gilt)

1. Persönliche Seite: nur die Besitzerin oder der Besitzer, außer sie wird geteilt.
2. Workspace-Seite: Admins Vollzugriff, Mitglieder Bearbeiten, außer eine Seite auf dem Weg nach oben ist
   eingeschränkt („Nur ausgewählte Personen“).
3. Wer eine Seite anlegt, hat an ihr Vollzugriff (löschen, teilen).
4. Freigaben an Workspaces oder Personen; Personen nur aus gemeinsamen Workspaces.

Ohne Leserecht antwortet die API mit 404, damit nicht erkennbar ist, ob es eine Seite gibt.
Instanz-Admins sehen Inhalte fremder Workspaces nur, wenn sie dort Mitglied sind oder etwas geteilt wurde.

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
