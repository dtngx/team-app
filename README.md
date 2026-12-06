# Team-App

Selbst gehostete Arbeits-App für KEKS ARCHITEKTEN, Invention Architekten, studio T und das gemeinsame
Büro E2. Wiki, Datenbanken, Projekte, Aufgaben, Zeiten, Kalender, Räume, Kosten, Canvas und Snippets
in einer Oberfläche. Deutsch, hell und dunkel, am Telefon als installierbare App (PWA).

![Wiki-Seite mit Echtzeit-Bearbeitung](docs/screenshots/wiki.webp)

## Funktionen

### Seiten und Wiki

- Seitenbaum je Workspace, Echtzeit-Bearbeitung zu mehreren, Verlauf (alle 10 Minuten), Papierkorb (30 Tage), Volltextsuche (`Strg+K`)
- Freigaben je Seite: Ersteller hat Vollzugriff, Rechte einschränken oder erweitern, Freigaben werden vererbt
- Blöcke über `/`: Überschriften, Listen, Checklisten mit Fortschrittsbalken oder -ring, Tabellen, Hinweise, Bilder, Dateien, Videos (YouTube, Vimeo, Datei), Linkvorschau, Kontaktkarte
- Spalten-Layout: Block an den Rand eines anderen ziehen (bis 4 Spalten), Block-Menü am Griff
- `@` erwähnt Personen und Seiten, „Erwähnt in“ zeigt Rückverweise
- Snippets: wiederverwendbare Textbausteine mit `;` in Seiten, Kommentaren und Canvas

| Spalten und Blöcke                                | Linkvorschau, Kontakt, Checkliste                     |
| ------------------------------------------------- | ----------------------------------------------------- |
| ![Spalten](docs/screenshots/bloecke-spalten.webp) | ![Blöcke](docs/screenshots/bloecke-link-kontakt.webp) |
| **Snippets mit `;`**                              | **Eingang mit Erwähnungen**                           |
| ![Snippets](docs/screenshots/snippets.webp)       | ![Eingang](docs/screenshots/eingang.webp)             |

### Datenbanken

- Felder: Text, Zahl, Datum, Zeitraum, Auswahl, Mehrfachauswahl, Person, Erwähnung, Checkbox, URL, E-Mail, Telefon, Relation, Rollup, Formel (deutsche Excel-Syntax), Erstellt/Geändert (Zeit und Person)
- Ansichten: Tabelle, Board, Zeitleiste (Woche, Monat, Quartal, Balken ziehen); Filter, Sortierung, Gruppierung
- Jeder Eintrag ist eine eigene Seite mit Eigenschaften, Inhalt und Kommentaren; Änderungen erscheinen live

| Tabelle                                             | Zeitleiste                                                |
| --------------------------------------------------- | --------------------------------------------------------- |
| ![Tabelle](docs/screenshots/datenbank-tabelle.webp) | ![Zeitleiste](docs/screenshots/datenbank-zeitleiste.webp) |
| **Board**                                           | **Aufgabe mit Unteraufgaben**                             |
| ![Board](docs/screenshots/datenbank-board.webp)     | ![Aufgabe](docs/screenshots/aufgabe.webp)                 |

### Projekte, Kontakte, Aufgaben

- Feste Module mit festen Feldern (z. B. Projektnummer, Status, Leistungsphase) plus freie Felder
- Projekte lassen sich an andere Workspaces teilen; geteilte Projekte anderer Büros sind klar gekennzeichnet
- Aufgaben mit Zuständigkeit, Fälligkeit, Unteraufgaben, Checklisten und Kommentaren mit `@`

![Geteilte Projekte](docs/screenshots/projekte-geteilt.webp)

### Zeiten, Kalender, Räume, Kosten

- **Zeiten**: Wochenraster je Projekt und Tätigkeit, Auswertung je Projekt; eigene Zeiten, Admins sehen alle
- **Kalender**: Monat und Woche, Termine mit Teilnehmenden, Abwesenheiten (andere Büros sehen nur „abwesend“), Kalender-Abo (ICS)
- **Outlook**: Zweiwege-Abgleich mit Microsoft 365, je Büro (Tenant) einmal verbunden
- **Räume und Geräte**: Besprechungsräume, Plotter, 3D-Drucker buchen, Konflikte werden erkannt
- **Kosten** (Büro E2): Posten mit Beleg, Verteilschlüssel je Kostenart, Saldo je Partei, Export Monat/Jahr

| Zeiten                                  | Kalender                                    |
| --------------------------------------- | ------------------------------------------- |
| ![Zeiten](docs/screenshots/zeiten.webp) | ![Kalender](docs/screenshots/kalender.webp) |
| **Räume und Geräte**                    | **Kosten Büro E2**                          |
| ![Räume](docs/screenshots/raeume.webp)  | ![Kosten](docs/screenshots/kosten.webp)     |

### Canvas

- Unendliche Zeichenfläche (Excalidraw) mit Echtzeit-Zusammenarbeit
- Bilder und mehrseitige PDFs (Seiten wählbar), Pfeile, Freihand mit Glättung, Kommentare mit `@`

![Canvas](docs/screenshots/canvas.webp)

### Dunkel und mobil

| Dunkel                                                  | Telefon                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Tabelle dunkel](docs/screenshots/dunkel-tabelle.webp) | <img src="docs/screenshots/mobil-start.webp" width="180" alt="Start mobil"> <img src="docs/screenshots/mobil-kalender.webp" width="180" alt="Kalender mobil"> |
| ![Canvas dunkel](docs/screenshots/dunkel-canvas.webp)   | <img src="docs/screenshots/mobil-seite.webp" width="180" alt="Seite mobil">                                                                                   |

Am Telefon: schwebende Tableiste (Start, Aufgaben, Kalender, Eingang, Mehr), Dialoge als Bottom Sheet,
installierbar über „Zum Home-Bildschirm“.

### Workspaces, Rechte, Anmeldung

- Eine Instanz, mehrere Workspaces: je Büro eine Partei, Büro E2 als gemeinsamer Workspace
- Rollen je Workspace (Admin, Mitglied) und je Seite/Datenbank; Instanz-Admins sehen fremde Inhalte nur mit Freigabe
- Anmeldung mit Microsoft 365 oder E-Mail/Passwort mit Pflicht-2FA; Konten nur über Einladung
- Verwaltung: Personen, Workspaces, Protokoll sicherheitsrelevanter Aktionen
- Einrichtungsassistent beim ersten Start (siehe unten)

## Ersteinrichtung

Beim ersten Start schreibt der Server einen Link mit **Einrichtungscode** ins Protokoll:

```
Ersteinrichtung: https://team.example.de/einrichtung?code=K7PX-3MQA-W9TD
```

Der Assistent führt durch Instanzname, Admin-Konto (Passwort oder Microsoft 365), Zwei-Faktor,
Workspaces, Vertretung, Microsoft 365/Outlook und Einladungen. Der Code gilt nur, solange es kein Konto gibt.
Später erneut erreichbar über _Verwaltung_ → _Einrichtungsassistent_.

| Zugang                                                      | Workspaces                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| ![Einrichtungscode](docs/screenshots/einrichtung-code.webp) | ![Workspaces anlegen](docs/screenshots/einrichtung-workspaces.webp) |

## Betrieb

Siehe [docs/betrieb-synology.md](docs/betrieb-synology.md): Installation als Docker-Projekt auf der
Synology (RS820+), Microsoft-365-Anmeldung und Outlook, Reverse Proxy mit HTTPS, tägliche Sicherung,
Wiederherstellung, Updates. Das Image `ghcr.io/dtngx/team-app` entsteht bei jedem Merge nach `main`.

## Aufbau

| Ordner            | Inhalt                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `apps/server`     | API (Fastify, TypeScript), Anmeldung (better-auth), Datenbank (PostgreSQL, Drizzle), Yjs |
| `apps/web`        | Oberfläche (React, Vite, TanStack Router/Query, Tiptap, Excalidraw), Design nach Macro   |
| `packages/shared` | Typen, Eingabeprüfungen und Formeln, die Server und Oberfläche teilen                    |
| `docs/`           | Betrieb auf der Synology, Architektur, Screenshots                                       |

## Entwickeln

Voraussetzungen: Node 22+, pnpm 10 (`corepack enable`), PostgreSQL 16+ (lokal oder `docker compose up db`).

```sh
pnpm install
cp .env.example .env          # Werte für die Entwicklung eintragen, z. B.:
#   PUBLIC_URL=http://localhost:5173
#   DATABASE_URL=postgres://teamapp:teamapp@localhost:5432/teamapp
#   BETTER_AUTH_SECRET=<openssl rand -base64 32>
pnpm dev                      # Server auf :3000, Oberfläche auf :5173
```

Danach den Link `…/einrichtung?code=…` aus dem Server-Log öffnen.

| Befehl              | Zweck                                                                     |
| ------------------- | ------------------------------------------------------------------------- |
| `pnpm typecheck`    | Typprüfung aller Pakete                                                   |
| `pnpm test`         | Tests (Server braucht eine leere Test-Datenbank, siehe unten)             |
| `pnpm format:check` | Formatierung prüfen (läuft auch in der CI)                                |
| `pnpm build`        | Oberfläche und Server bauen                                               |
| `pnpm db:generate`  | Nach Änderungen an `apps/server/src/db/schema.ts` eine Migration erzeugen |

Tests nutzen `TEST_DATABASE_URL` (Standard: `postgres://teamapp:teamapp@localhost:5432/teamapp_test`).
Die Test-Datenbank wird bei jedem Lauf **vollständig geleert**.

## Grundsätze

- Alles gehört genau einem Workspace; geteilt wird über Freigaben, nicht über Kopien.
- Konten entstehen nur über Einladungen. Öffentliche Registrierung ist gesperrt.
- Konten mit Passwort müssen 2FA einrichten, bevor sie die App nutzen können.
- Sicherheitsrelevante Aktionen stehen im Protokoll (Verwaltung → Protokoll).
- Keine Emojis in der Oberfläche, nur Vektor-Icons. Schriften Inter und JetBrains Mono (lokal ausgeliefert).
- Alle Texte der Oberfläche liegen in `apps/web/src/i18n/de.ts` (weitere Sprachen vorbereitet).
