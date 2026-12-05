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

## Datenbanken

- Eine Datenbank ist eine Seite (`kind = database`), ihre Einträge sind Unterseiten (`kind = row`). Einträge erben die Rechte der Datenbank, haben eigenen Inhalt (Editor) und erscheinen nicht im Seitenbaum.
- Felder (`db_field`) und Ansichten (`db_view`, Tabelle oder Board) gehören zur Datenbank. Werte stehen in `page.props` (JSON, Schlüssel = Feld-ID).
- Der Server rechnet alle Zellen: Relationen (beidseitig über `reverseFieldId`), Rollups und Formeln. Verknüpfte Datenbanken werden bis Tiefe 2 geladen; ohne Leserecht zeigt die Zelle „Kein Zugriff“.
- Formeln in deutscher Excel-Schreibweise: `WENN([Honorar] > 10000; "groß"; "klein")`, Dezimalkomma, Felder in eckigen Klammern. Umbenannte Felder werden in Formeln nachgezogen.
- Filter, Sortierung und Gruppen rechnet die Oberfläche (schnell, auch offline bei geladenen Daten).
- Live: WebSocket `/api/events`. Die Oberfläche abonniert Datenbanken (mit Leserecht); bei Änderungen kommt nur „geändert“, danach lädt sie neu. Betroffen sind auch Datenbanken, die per Relation darauf zeigen.
- Einträge löschen und wiederherstellen darf, wer die Datenbank bearbeiten darf; die Datenbank selbst braucht Vollzugriff.

## Module Projekte und Kontakte

- Je Workspace eine Datenbank „Projekte“ und eine „Kontakte“ (`page.module`, eindeutig je Workspace), angelegt beim ersten Aufruf (`GET /api/workspaces/:id/modules/:module`). Definition in `apps/server/src/lib/modules.ts`.
- Feste Felder tragen einen Schlüssel (`db_field.key`) und sind gesperrt: nicht löschbar, umbenennen und Optionen ändern ist erlaubt. Eigene Felder kommen frei dazu.
- Projekte: Projektnummer (frei), Status, Leistungsphasen (LP 1–9), Bauherr (Relation zu Kontakten, Gegenfeld „Projekte“), Projektleitung, Team, Ort, Beginn, Ende, Honorar.
- Kontakte: Art (Person/Firma), Kategorie, Firma, Funktion, E-Mail, Telefon, Mobil, Adresse, Website.
- Modul-Datenbanken erscheinen nicht im Seitenbaum, sondern unter „Module“ (`/w/:id/projekte`, `/w/:id/kontakte`); sie lassen sich weder umbenennen, verschieben noch löschen.
- Geteilte Module anderer Büros (ganz oder einzelne Einträge, Freigabe an den Workspace oder die Person) erscheinen unter
  „Von anderen Büros geteilt“, je Büro ein Block mit Kennzeichen; der Eintrag selbst zeigt „Geteilt von …“
  (`GET /api/workspaces/:id/modules/:module/shared`). Ist nur ein Eintrag geteilt, liefert die Datenbank nur diesen.
  Felder der Datenbank ändern braucht Bearbeitungsrecht an der Datenbank.
- Verknüpfungen in eine Datenbank ohne Leserecht zeigen „Kein Zugriff“ (leer, wenn nichts verknüpft ist).
- Icons von Seiten und Einträgen sind Vektor-Icons (`i:<name>`, Lucide), keine Emojis.

## Aufgaben

- Festes Modul `aufgaben`: Status (Offen, In Arbeit, Wartet, Erledigt), Zuständig, Fällig, Priorität, Projekt
  (Relation zu Projekten, Gegenfeld „Aufgaben“) und Übergeordnet (Relation in dieselbe Datenbank, Gegenfeld „Unteraufgaben“).
- Ansichten zeigen nur Aufgaben ohne übergeordnete Aufgabe; Unteraufgaben erscheinen als Fortschritt („2/4“) und als
  Liste in der Aufgabe (abhaken, anlegen). Verknüpfungen auf Aufgaben tragen dafür `done`.
- Checklisten, Bilder und Notizen stehen im Inhalt der Aufgabe (Editor).

## Kommentare

- `page_comment`: Kommentare zu Seiten und Einträgen. Erwähnungen stehen im Text als `@[userId]`.
- Lesen braucht Leserecht, schreiben die Stufe `comment`. Eigene Kommentare bearbeiten; löschen auch mit Vollzugriff.
- Erwähnen lassen sich nur Personen, die die Seite lesen dürfen; sie bekommen eine `notification` (Eingang).
- Eingang (`/eingang`) zeigt Erwähnungen, die Seitenleiste die Zahl der ungelesenen. Abruf alle 20–30 s.

## Zeiten

- `activity`: Tätigkeiten je Workspace (Vorgabe: Leistungsphasen-nahe Liste). Nur Admins pflegen; benutzte werden deaktiviert statt gelöscht.
- `time_entry`: Projektzeit (Person, Projekt, Tätigkeit, Tag, Minuten, Notiz). Keine Arbeitszeiterfassung.
- Projekte: eigene Projekte plus an das Büro oder die Person geteilte (`moduleRows`).
- Rechte: eigene Einträge bearbeiten, Admins alle. Auswertung: Mitglieder sehen Summen je Projekt, Admins zusätzlich je Person. Zeiten anderer Büros auf eigenen Projekten erscheinen nur als Summe „Andere Büros“.
- Oberfläche `/zeiten`: Wochenraster (KW), Auswertung Monat/Jahr mit CSV-Export, Tätigkeiten (Admins).

## Kalender

- `calendar_event`: Termin je Workspace (Beginn/Ende mit Zeitzone, ganztägig, Ort, Projekt, Notiz); `event_attendee` für Teilnehmende (nur Mitglieder).
- `absence`: Abwesenheit (Urlaub, Krank, Sonstiges) von–bis, nur eintragen. Der Workspace, in dem sie eingetragen wurde, bestimmt, wer die Art sieht (D6); alle anderen sehen „abwesend“.
- Rechte: alle Mitglieder sehen den Kalender; Termine ändern Ersteller und Admins; Abwesenheiten die Person selbst und Admins des Workspace.
- Oberfläche `/kalender`: Monat (mit KW), Woche (Stundenraster), Abwesenheiten im Team (Monatsübersicht mit Arbeitstagen).
- Kalender-Abo (`/api/ical/<token>.ics`, öffentlich mit geheimem Link): eigene Termine (Teilnahme oder angelegt), Buchungen und Abwesenheiten, 90 Tage zurück bis ein Jahr voraus. Gespeichert wird nur der SHA-256-Hash des Links (`calendar_feed`); ein neuer Link macht den alten ungültig. Funktioniert ohne Microsoft-Einrichtung für alle Tenants.

### Outlook-Abgleich (Microsoft Graph)

- Eine mehrinstanzenfähige Entra-App (dieselbe wie für die Anmeldung), Anwendungsberechtigung `Calendars.ReadWrite`. Je Büro erteilt eine globale Administration einmal die Zustimmung (Verwaltung im Workspace des Büros, Einstellungen); `outlook_tenant` verbindet Tenant und Workspace. Ohne Zustimmung bleibt es beim Kalender-Abo.
- `outlook_mailbox`: Postfach je Person (gefunden über die E-Mail-Adresse der App im Tenant), Delta-Stand, Fehler, Pause durch die Person selbst.
- Outlook → App: alle 5 Minuten Delta-Abfrage der Kalenderansicht (30 Tage zurück, ein Jahr voraus). Neue Termine landen im Workspace des Büros. Privat markierte erscheinen nur als „Privat“; private Termine und Einladungen anderer sind in der App nur lesbar (`read_only`). Gleiche `iCalUId` in mehreren Postfächern ergibt einen Termin mit Teilnehmenden.
- App → Outlook: Anlegen, Ändern, Löschen schreibt sofort Kopien in die Postfächer von Ersteller und Teilnehmenden, ohne Einladungs-Mails (`outlook_link`). Änderungen in Outlook übernimmt die App nur aus der Kopie des Erstellers.
- Trennen löst nur die Verknüpfungen; Termine bleiben in App und Outlook.

## Räume und Geräte

- `resource`: Raum oder Gerät je Workspace; gemeinsame Workspaces (Büro E2) bekommen beim ersten Aufruf die Vorgaben (Besprechungsraum groß/klein, Plotter, 3D-Drucker). Pflege nur durch Admins; benutzte werden deaktiviert statt gelöscht.
- `booking`: Buchung mit Person, Büro (Partei), Zeitraum und Zweck. Überschneidungen werden abgewiesen (409); die Prüfung sperrt die Ressource per `select … for update`, damit gleichzeitige Buchungen sich nicht überholen.
- Sichtbar und buchbar für alle Mitglieder des Workspaces der Ressource; ändern und stornieren eigene, Admins alle.
- Oberfläche `/raeume`: Tagesplan (7–21 Uhr), Meine Buchungen, Verwalten.

## Kosten

- Nur im gemeinsamen Workspace (Büro E2). Parteien sind alle Büro-Workspaces (`kind = partei`).
- `cost_category`: Kostenart mit Schlüssel `{ Partei: Prozent }` (Summe 100). Vorgaben beim ersten Aufruf, gleich verteilt. Ändern nur Admins (D5); benutzte werden deaktiviert.
- `cost_item`: Posten (Datum, Betrag in Cent, Kostenart, bezahlt von, Beleg, Beschreibung). Abweichender Schlüssel je Posten nur durch Admins. Aufteilung in Cent nach größtem Rest (`splitCents`), die Summe der Anteile ist immer der Betrag.
- Belege sind Dateien ohne Seite (`file.page_id` leer); lesen dürfen sie Mitglieder des Workspaces, sobald ein Posten sie nutzt, vorher nur, wer sie hochgeladen hat.
- Saldo je Partei = bezahlt − Anteil. Oberfläche `/kosten`: Posten, Auswertung (Monat/Jahr, nach Kostenart), Kostenarten; CSV-Export mit Posten und Saldo.

## Canvas

- Seitenart `canvas` (gleiche Rechte, Freigaben, Papierkorb und Suche wie Wiki-Seiten), keine Unterseiten. Übersicht je Workspace unter _Canvas_.
- Oberfläche: Excalidraw. Schriften werden selbst ausgeliefert (`/excalidraw/fonts`, ohne CDN).
- Zusammenarbeit über denselben Yjs-Kanal wie das Wiki (`/api/collab`): Y.Map `elements` (Element-ID → Element), Y.Map `files` (Datei-ID → URL). Konflikte löst Excalidraw über die Version je Element; Zeiger und Anwesende über Awareness.
- Bilder und PDFs liegen als Dateien der Seite (`/api/pages/:id/files`). PDFs werden im Browser mit pdf.js in Bilder je Seite umgewandelt (höchstens 40 Seiten), nebeneinander und gruppiert eingefügt; jede Seite verlinkt die Original-PDF.
- Suche: Texte der Elemente. Keine Versionen. Vorschaubild (PNG, vom Browser erzeugt) in `page.preview` für die Übersicht.
- Eigene Werkzeugleiste unten (Macro-Stil), Punktraster im Hintergrund. Schrift „Normal“: Inter (wird unter dem Namen Nunito ausgeliefert).
- Excalidraw ist per pnpm-Patch erweitert (`patches/`): Pfeilspitzen Quadrat und Kreuz, Glättung von Freihand-Strichen (`customData.glatt`, 0–1), fehlende deutsche Texte. Bei einem Update von Excalidraw den Patch neu erstellen.
- PDF-Seiten tragen `customData.pdf` und `customData.page`; Doppelklick öffnet das Original an der Seite.
- Erwähnungen im Canvas sind Kommentare mit Ort (`page_comment.anchor`: Punkt, Bereich oder Element-IDs) und Antworten (`parent_id`). Benachrichtigung wie bei Seitenkommentaren; der Eingang springt per `#c-<id>` an die Stelle.

## Snippets

- Seitenart `snippet`: gleicher Editor und Yjs-Inhalt wie Wiki-Seiten, aber nicht im Seitenbaum und ohne Unterseiten. Privat (`owner_id` = Person) oder mit dem Workspace geteilt (`owner_id` leer, alle Mitglieder nutzen und bearbeiten).
- API: `GET /api/snippets` (alle nutzbaren), `GET /api/snippets/:id/content` (ProseMirror-JSON und Klartext), `POST /api/snippets` (aus JSON einer Markierung oder aus Text), `PATCH /api/snippets/:id/share` (wer es angelegt hat oder Vollzugriff hat).
- Einfügen mit „;“ (am Zeilenanfang oder nach Leerzeichen): im Editor mit Formatierung, in Kommentaren, Textzellen und Canvas-Text als Klartext (Textfelder mit `data-snippets` bzw. Excalidraw-Textfeld).
- Anlegen: Markierung im Editor („Als Snippet speichern“), Canvas-Auswahl mit Text, „Neues Snippet“ im „;“-Menü, Übersicht _Snippets_, Befehlspalette.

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
