# Betrieb auf der Synology (RS820+)

Die App läuft als Docker-Projekt im **Container Manager** (DSM 7.2). Die RS820+ hat einen
x86-Prozessor; die Images laufen ohne Anpassung.

## 1. Ordner und Konfiguration

1. In der File Station den Ordner `docker/team-app` anlegen.
2. `compose.yaml` und `.env.example` aus dem Repository hineinkopieren, `.env.example` in `.env` umbenennen.
3. `.env` ausfüllen:
   - `PUBLIC_URL`: die Adresse, z. B. `https://team.keks-architekten.de`
   - `BETTER_AUTH_SECRET` und `POSTGRES_PASSWORD`: je eine zufällige Zeichenkette
     (z. B. per SSH `openssl rand -base64 32`)
   - Microsoft-Werte nach Abschnitt 3
4. Ordner für hochgeladene Dateien anlegen und dem App-Benutzer (ID 1000) geben, per SSH:
   ```sh
   cd /volume1/docker/team-app && sudo mkdir -p data/files && sudo chown 1000:1000 data/files
   ```

## 2. Image bereitstellen

Das Image wird bei jedem Merge nach `main` gebaut und in der GitHub Container Registry abgelegt
(`ghcr.io/dtngx/team-app`). Da das Repository privat ist, braucht die Synology einmalig eine Anmeldung:

```sh
# per SSH auf der Synology; Token: GitHub → Settings → Developer settings → Personal access tokens,
# Berechtigung nur "read:packages"
sudo docker login ghcr.io -u dtngx
```

Alternative ohne Registry: Repository auf die Synology kopieren und in `compose.yaml` die Zeile
`build: .` verwenden; der Container Manager baut das Image dann selbst.

## 3. Anmeldung mit Microsoft 365

Im [Microsoft Entra Admin Center](https://entra.microsoft.com) → _App-Registrierungen_ → _Neue Registrierung_:

| Feld                    | Wert                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Name                    | Team-App                                                                                         |
| Unterstützte Kontotypen | _Konten in einem beliebigen Organisationsverzeichnis_ (die drei Büros haben eigene M365-Tenants) |
| Umleitungs-URI (Web)    | `https://<deine Adresse>/api/auth/callback/microsoft`                                            |

Danach:

- _Übersicht_ → **Anwendungs-ID (Client)** → `MICROSOFT_CLIENT_ID`
- _Zertifikate & Geheimnisse_ → neuer geheimer Clientschlüssel → **Wert** → `MICROSOFT_CLIENT_SECRET`
  (Ablaufdatum notieren; vorher erneuern)
- `MICROSOFT_TENANT_ID=organizations` lassen (mehrere Firmen). Nutzt nur ein Tenant die App, dessen Tenant-ID eintragen.
- Andere Tenants müssen der App beim ersten Login evtl. zustimmen (Admin-Zustimmung im jeweiligen Tenant).

Anmelden kann sich nur, wer eingeladen ist; die E-Mail des Microsoft-Kontos muss zur Einladung passen.

### Outlook-Abgleich (optional, je Büro)

In derselben App-Registrierung:

- _API-Berechtigungen_ → _Berechtigung hinzufügen_ → _Microsoft Graph_ → **Anwendungsberechtigungen** → `Calendars.ReadWrite`
- _Authentifizierung_ → weitere Umleitungs-URI (Web): `https://<deine Adresse>/api/outlook/callback`

Danach in der App im Workspace des Büros → _Einstellungen_ → **Mit Microsoft 365 verbinden**. Die Zustimmung erteilt eine globale Administration des jeweiligen Tenants (KEKS, Invention, studio T je einmal). Postfächer werden über die E-Mail-Adresse der Personen in der App gefunden; sie muss dem Anmeldenamen in Microsoft 365 entsprechen.

`Calendars.ReadWrite` als Anwendungsberechtigung gilt für alle Postfächer des Tenants; die App greift nur auf Postfächer eingeladener Personen zu. Zusätzlich technisch begrenzen lässt sich das in Exchange Online mit [RBAC for Applications](https://learn.microsoft.com/exchange/permissions-exo/application-rbac) (Rolle _Application Calendars.ReadWrite_ auf eine Gruppe der Team-App-Nutzer beschränken; dann die Berechtigung in Entra wieder entfernen).

## 4. Starten

Container Manager → _Projekt_ → _Erstellen_ → Pfad `docker/team-app` → vorhandene `compose.yaml` verwenden → _Weiter_ → _Fertig_.

Im Protokoll des Containers `app` (Container Manager → _Container_ → `team-app-app-1` → _Protokoll_)
steht beim ersten Start:

```
Ersteinrichtung: https://…/einrichtung?code=K7PX-3MQA-W9TD  (Einrichtungscode K7PX-3MQA-W9TD)
```

Diesen Link öffnen. Der Einrichtungsassistent führt durch:

1. **Zugang**: Einrichtungscode (gilt nur, solange es noch kein Konto gibt)
2. **Instanz**: Name; prüft, ob Adresse (`PUBLIC_URL`) und HTTPS stimmen
3. **Admin-Konto**: E-Mail und Passwort, oder Microsoft 365 (falls in `.env` eingerichtet)
4. **Sicherheit**: Zwei-Faktor-Anmeldung (Pflicht bei Passwort)
5. **Workspaces**: KEKS ARCHITEKTEN, Invention Architekten, studio T, Büro E2 (vorbelegt, änderbar)
6. **Vertretung** (optional): zweite Instanz-Admin-Person einladen
7. **Microsoft 365** (optional): Status der Anmeldung, Outlook je Büro verbinden
8. **Mitglieder** (optional): Personen einladen, Links kopieren und weitergeben
9. **Fertig**: Zusammenfassung

Der Assistent lässt sich später unter _Verwaltung_ → _Einrichtungsassistent_ erneut öffnen.
Ohne HTTPS (erster Test über `http://<synology-ip>:3000`) muss `PUBLIC_URL` genau diese Adresse sein,
sonst klappt die Anmeldung nicht.

## 5. HTTPS über den Reverse Proxy

DSM → _Systemsteuerung_ → _Anmeldeportal_ → _Erweitert_ → _Reverse Proxy_ → _Erstellen_:

|        | Protokoll | Hostname                 | Port                   |
| ------ | --------- | ------------------------ | ---------------------- |
| Quelle | HTTPS     | team.keks-architekten.de | 443                    |
| Ziel   | HTTP      | localhost                | 3000 (bzw. `APP_PORT`) |

Unter _Benutzerdefinierte Kopfzeile_ → _Erstellen_ → **WebSocket** hinzufügen (nötig für die Echtzeit-Bearbeitung von Seiten).
Zertifikat: _Systemsteuerung_ → _Sicherheit_ → _Zertifikat_ → Let's-Encrypt-Zertifikat für die Adresse
anlegen und unter _Einstellungen_ dem Reverse-Proxy-Eintrag zuweisen.

## 6. Sicherung

- Der Dienst `backup` sichert die Datenbank **täglich** nach `docker/team-app/backups`
  (30 Tage, 8 Wochen, 12 Monate).
- **Hyper Backup**: Aufgabe für den Ordner `docker/team-app` (enthält `backups`, `.env` und die hochgeladenen Dateien in `data/files`)
  auf ein externes Ziel (USB-Platte oder Cloud) anlegen, täglich nachts.
- Sofort-Sicherung: `sudo docker compose exec backup /backup.sh`

### Wiederherstellen

```sh
cd /volume1/docker/team-app
sudo docker compose stop app
sudo docker compose exec -T db dropdb -U teamapp teamapp
sudo docker compose exec -T db createdb -U teamapp teamapp
gunzip -c backups/daily/teamapp-JJJJMMTT.sql.gz | sudo docker compose exec -T db psql -U teamapp -d teamapp
sudo docker compose start app
```

## 7. Updates

1. Sofort-Sicherung (siehe oben).
2. Container Manager → _Projekt_ → _team-app_ → _Aktion_ → _Erstellen_ (lädt das neue Image).
   Oder per SSH: `sudo docker compose pull && sudo docker compose up -d`
3. Datenbank-Migrationen laufen beim Start automatisch.
