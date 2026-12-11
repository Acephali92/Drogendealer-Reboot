# Drogendealer-Reboot

Echtzeit-Mehrspieler-Browsergame mit dauerhafter Welt in echten europäischen Städten: Handel, Reisen, Geldwäsche, Kampf und Clans. Für Erwachsene (ab 18).

**Status (Meilenstein M3 – erstes echtes Spiel):**
- **Das Spiel ist mit dem echten Server spielbar:** Konto anlegen, Startstadt wählen, Waren kaufen und verkaufen, reisen mit Polizeikontrolle (bestechen oder kooperieren), Geld waschen, Kredithai, Kontobuch. Die Märkte bewegen sich alle 10 Minuten, Reisen dauern echte Zeit (mit der Bahn je nach Strecke etwa 1 bis 5 Stunden).
- **In Arbeit:** echte Namen statt der satirischen (z. B. Berlin statt „Pleitenberg“), acht neue Städte (Mailand, Paris, Wien, Barcelona, Antwerpen, Prag, Lissabon, Kopenhagen), echte Großevents und reale Fakten (ADR-025).
- **Noch nicht im echten Backend:** Fahrzeuge und Waffen kaufen, Kampf, Clans und Immobilien. In Test A sind sie simuliert schon zu sehen.

---

## Was kann ich heute testen?

| Test | Was du siehst | Dauer | Voraussetzungen |
|------|---------------|-------|-----------------|
| **A – Spieloberfläche** (schnell) | Das ganze Spiel im Browser, alle Daten simuliert und Reisen im Zeitraffer: Registrieren, Startstadt, Handel, Reisen, Geldwäsche, Kredithai, Inventar, Clans, Ranglisten | ca. 3 Minuten | Node.js |
| **B – Echtes Spiel** (empfohlen) | Das Spiel im Browser gegen den echten Server: echte Preise, echte Reisezeiten, echte Polizeikontrollen, alles in der Datenbank gespeichert | ca. 10 Minuten Einrichtung, dann beliebig lange | Node.js, Docker |
| **C – Backend allein** | Der echte Server ohne Oberfläche: Konto anlegen, echte Marktpreise abrufen, Geld waschen und das Kontobuch ansehen | ca. 10 Minuten | Node.js, Docker |
| **D – Automatische Tests** | Alle Prüfungen, die GitHub bei jeder Änderung ausführt | ca. 5 Minuten | Node.js, Docker, Python 3 |

---

## Einmalig: Voraussetzungen installieren

- **Node.js 20 oder neuer** (empfohlen: 22 LTS) von <https://nodejs.org>. Prüfen mit `node -v`.
- **Git** von <https://git-scm.com>.
- Nur für B, C und D: **Docker Desktop** von <https://www.docker.com/products/docker-desktop> (muss beim Testen laufen).
- Nur für D: **Python 3** von <https://www.python.org>.

Projekt herunterladen:

```bash
git clone https://github.com/Acephali92/Drogendealer-Reboot.git
```

```bash
cd Drogendealer-Reboot
```

Schon einmal heruntergeladen? Dann stattdessen den neuesten Stand holen (im Projektordner):

```bash
git pull
```

Alle folgenden Befehle starten im Projektordner.

---

## A – Spieloberfläche testen (ohne Backend)

1. In den Frontend-Ordner wechseln:

   ```bash
   cd frontend
   ```

2. Abhängigkeiten installieren (beim ersten Mal und nach jedem `git pull`, dauert etwa eine Minute):

   ```bash
   npm install
   ```

3. Spiel starten:

   ```bash
   npm run dev
   ```

4. Im Browser **<http://localhost:5173>** öffnen.

5. So spielst du einmal durch:
   1. Auf **„Jetzt einsteigen“** klicken und ein Konto anlegen. E-Mail und Name sind frei wählbar, das Passwort braucht mindestens 8 Zeichen. Die Altersbestätigung (ab 18) muss angehakt sein.
   2. Eine **Startstadt** wählen.
   3. Über das Menü **Handel**, **Reisen**, **Geldwäsche**, **Inventar**, **Fahrzeuge**, **Waffen**, **Clans** und **Ranglisten** ausprobieren.
   4. Auf der Seite **Geldwäsche** Bargeld waschen: Anfangs geht nur Glücksspiel, mit stark schwankendem Kurs. Höhere Stufen schalten sich mit dem Finanzen-Level frei. Dort findest du auch den Kredithai.

6. Beenden: im Terminal **Strg + C** drücken.

**Worauf du achten kannst:**
- Oben siehst du **Bargeld** (Schwarzgeld, wird bei Polizeikontrollen beschlagnahmt) und **Bankkonto** (gewaschen, sicher) getrennt.
- Der Laderaum wird in **Volumeneinheiten** angezeigt, bei Reisen wählst du zwischen **Bahn** und **eigenem Fahrzeug**.
- Städte, Waren, Waffen und Fahrzeuge tragen noch die **satirischen Namen**; sie werden auf echte Namen umgestellt (ADR-025, T-126). Bilder zeigt das Spiel, sobald welche hochgeladen sind (siehe [Bilder einstellen](#bilder-einstellen)), sonst Platzhalter.

**Gut zu wissen:** Alle Daten werden nur im Browser simuliert. Nach dem Neuladen der Seite ist alles weg. Reisezeiten sind im Test stark verkürzt. Polizeikontrollen und Kurse sind simuliert und folgen noch nicht exakt den Spielregeln. Die echten Regeln laufen im Backend (Test C).

---

## B – Echtes Spiel gegen den Server

Hier läuft alles über den echten Server und die echte Datenbank: Preise, Reisen, Kontrollen und Geldwäsche nach den echten Spielregeln. Dein Spielstand bleibt erhalten, auch wenn du den Browser schließt.

1. Den **Server starten**: Schritte 1 bis 7 aus [Test C](#c--backend-allein-testen) ausführen und das Terminal offen lassen.

2. Ein **zweites Terminal** öffnen und in den Frontend-Ordner wechseln (vom Projektordner aus):

   ```bash
   cd frontend
   ```

3. Abhängigkeiten installieren (beim ersten Mal und nach jedem `git pull`):

   ```bash
   npm install
   ```

4. Die Oberfläche **mit dem echten Server** starten. Unter macOS und Linux:

   ```bash
   VITE_USE_MOCKS=off npm run dev
   ```

   Unter Windows (PowerShell) stattdessen:

   ```bash
   $env:VITE_USE_MOCKS="off"; npm run dev
   ```

5. Im Browser **<http://localhost:5173>** öffnen und spielen:
   1. Konto anlegen (Altersbestätigung anhaken, Passwort ab 8 Zeichen).
   2. **Startstadt** wählen. Das geht nur einmal.
   3. Unter **Handel** Ware kaufen. Die Vorschau zeigt den genauen Preis für deine Menge und wie viel von Bargeld bzw. Bankkonto abgeht.
   4. Unter **Reisen** ein Ziel wählen, Bahn oder Fahrzeug. Die Vorschau zeigt Dauer, Kosten und Kontrollrisiko. Mit Ware an Bord kann die Polizei kontrollieren: Du entscheidest dann zwischen **Bestechen** und **Kooperieren**. Ohne Entscheidung gilt nach 3 Takten (30 Minuten) „Kooperieren“, und alles Mitgeführte wird beschlagnahmt.
   5. Unter **Geldwäsche** Bargeld aufs Bankkonto bringen, bevor du es auf einer Reise verlierst.

6. Beenden: in beiden Terminals **Strg + C**, danach im Projektordner die Datenbank stoppen:

   ```bash
   docker compose down
   ```

**Gut zu wissen:**
- **Hat die Umstellung geklappt?** Im simulierten Modus steht in der Seitenleiste „DEMO-DATEN“. Im echten Spiel fehlt dieses Kennzeichen.
- **Modus wechseln:** `VITE_USE_MOCKS` wird beim Start festgelegt. Nach einem Wechsel die Oberfläche mit Strg + C beenden und neu starten; Neuladen der Seite reicht nicht.
- **Konten aus Test A gibt es hier nicht.** Warst du vorher im simulierten Modus, landest du auf der Anmeldeseite und registrierst dich neu. Am saubersten geht das in einem privaten Browserfenster.
- **Echte Zeit:** Ein Spieltakt dauert 10 Minuten; erst dann ändern sich die Preise. Bahnreisen dauern je nach Strecke etwa 1 bis 5 Stunden. Du kannst den Browser schließen und später weiterspielen. Läuft der Server zwischendurch nicht, holt er die verpassten Takte beim nächsten Start nach.
- **Polizeikontrollen sind selten**, wenn du wenig Ware dabeihast. Mit mehr Ware steigt das Risiko.
- **Zeitraffer zum Testen:** Damit du Kontrolle und Ankunft nicht stundenlang abwarten musst, kannst du den Server mit Zeitraffer starten (nur für Tests, im echten Betrieb gesperrt). Statt `npm run dev` im Ordner `backend` unter macOS und Linux:

  ```bash
  DEV_TOOLS=on npm run dev
  ```

  Unter Windows (PowerShell):

  ```bash
  $env:DEV_TOOLS="on"; npm run dev
  ```

  Dann spulst du die Zeit vor, z. B. um 10 Takte (100 Spielminuten). `TOKEN` ist dein Zugangsschlüssel aus der Anmeldung (siehe Test C, Schritt 9):

  ```bash
  curl -X POST http://localhost:3000/api/v1/dev/ticks -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d "{\"count\":10}"
  ```

  Danach die Seite im Browser neu laden. Pro Aufruf gehen 1 bis 100 Takte.
- **Noch nicht im echten Backend:** Fahrzeuge und Waffen kaufen sowie Clans. Die Seiten laden, die Knöpfe melden aber „Nicht gefunden“. Deshalb reist du im echten Spiel nur mit der **Bahn** (Rucksack mit 60 Volumeneinheiten).
- **Die Welt ist noch leer:** Es gibt keine Mitspieler und keine Bots. Wenig Einträge im Ticker, kurze Ranglisten und „1 Spieler online“ sind normal.
- **Neu anfangen:** Einfach ein weiteres Konto mit anderem Namen anlegen.
- Mit `VITE_USE_MOCKS=hybrid` statt `off` laufen nur Registrierung und Login über den Server, das Spiel selbst ist simuliert (wie Test A).

---

## C – Backend allein testen

1. Docker Desktop starten und warten, bis es läuft.

2. Datenbank starten (im Projektordner):

   ```bash
   docker compose up -d db
   ```

3. In den Backend-Ordner wechseln:

   ```bash
   cd backend
   ```

4. Einstellungen aus der Vorlage übernehmen (nur beim ersten Mal; unter Windows `copy` statt `cp`):

   ```bash
   cp .env.example .env
   ```

5. Abhängigkeiten installieren (beim ersten Mal und nach jedem `git pull`):

   ```bash
   npm install
   ```

6. Datenbanktabellen anlegen bzw. auf den neuesten Stand bringen:

   ```bash
   npm run db:deploy
   ```

7. Server starten:

   ```bash
   npm run dev
   ```

8. In einem **zweiten** Terminal prüfen, ob der Server läuft:

   ```bash
   curl http://localhost:3000/api/v1/health
   ```

   Erwartete Antwort: `{"status":"ok","database":"ok"}`

9. Ein Testkonto anlegen:

   ```bash
   curl -X POST http://localhost:3000/api/v1/auth/register -H "Content-Type: application/json" -d "{\"email\":\"test@example.org\",\"username\":\"Testspieler\",\"password\":\"geheim12345\",\"ageConfirmed\":true}"
   ```

   Die Antwort enthält einen langen `accessToken`. Kopiere ihn (ohne Anführungszeichen) und setze ihn in den folgenden Befehlen statt `TOKEN` ein. Er gilt 15 Minuten; danach meldest du dich neu an:

   ```bash
   curl -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d "{\"login\":\"Testspieler\",\"password\":\"geheim12345\"}"
   ```

10. **Dein Spieler:** zeigt `"cash": "200000"`, also 2.000,00 € Bargeld (Geld immer in Cent), und `"bank": "0"`:

    ```bash
    curl http://localhost:3000/api/v1/players/me -H "Authorization: Bearer TOKEN"
    ```

11. **Echte Marktpreise** in Pleitenberg. Die Preise bewegen sich bei jedem Takt (alle 10 Minuten); `referencePrice` ist der aktuelle Preis in Cent:

    ```bash
    curl http://localhost:3000/api/v1/cities/berlin/market -H "Authorization: Bearer TOKEN"
    ```

    Wann der nächste Takt kommt, zeigt `curl http://localhost:3000/api/v1/world/clock -H "Authorization: Bearer TOKEN"`.

12. **Geld waschen** per Glücksspiel, hier 500 € Bargeld:

    ```bash
    curl -X POST http://localhost:3000/api/v1/laundering -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d "{\"tier\":\"gambling\",\"amount\":\"50000\"}"
    ```

    Die Antwort zeigt den gewürfelten Kurs (`rate`, zwischen 0,70 und 1,00), was auf dem Bankkonto ankommt (`credit`), und die gewonnenen Finanzen-Erfahrungspunkte. Jeder Versuch würfelt neu.

13. **Kontobuch:** jede Geldbewegung mit Konto (`CASH` = Bargeld, `BANK` = Bankkonto) und Grund, z. B. Startkapital und Wäsche:

    ```bash
    curl http://localhost:3000/api/v1/players/me/transactions -H "Authorization: Bearer TOKEN"
    ```

    Weitere Endpunkte (Kredithai `GET /loan-shark`, Waschstufen `GET /laundering`, Fahrzeuge, Städte) stehen in [`docs/api/API-CONTRACT.md`](docs/api/API-CONTRACT.md).

14. Beenden: im ersten Terminal **Strg + C**, danach im Projektordner die Datenbank stoppen:

    ```bash
    docker compose down
    ```

**Gut zu wissen:** Bequemer spielst du über die Oberfläche (Test B). Kaufen (`POST /trade`) und Reisen (`POST /travel`) gehen per API erst nach der Startstadt-Wahl (`POST /api/v1/players/me/start-city`). Unter Windows (PowerShell) bei Bedarf `curl.exe` statt `curl` schreiben.

---

## D – Automatische Tests

**Backend** (Datenbank aus Test C muss laufen, `backend/.env` muss angelegt sein):

```bash
cd backend && npm test
```

**Frontend:**

```bash
cd frontend && npm test
```

**Balancing-Simulation** (beim ersten Mal vorher `npm install` im Ordner `sim`):

```bash
cd sim && npm test
```

**Spielregeln** (prüft alle Formeln, Beispielrechnungen und Invarianten; unter Windows `python` statt `python3`):

```bash
python3 docs/game-design/tools/verify.py
```

Erwartet werden zurzeit **635** Backend-Tests, **61** Frontend-Tests, **30** Simulationstests und die Meldung `ALLE PRÜFUNGEN BESTANDEN`.

---

## Bilder einstellen

Bilder für Waren, Fahrzeuge, Waffen und mehr gehören nach [`frontend/public/images/`](frontend/public/images/README.md), je Kategorie ein Unterordner. Die Anleitung dort erklärt Dateinamen, Format (512 × 512, WebP/PNG/SVG, max. 300 KB), Stilregeln und das Hochladen direkt über GitHub. Welches Bild wohin gehört, steht in `docs/game-design/parameters.toml` (Feld `image`). Fehlt ein Bild, zeigt das Spiel einen Platzhalter.

---

## Wenn etwas nicht klappt

| Problem | Lösung |
|---------|--------|
| `npm` oder `node` wird nicht gefunden | Node.js installieren und das Terminal neu öffnen. |
| `Port 5173 is in use` / `EADDRINUSE :3000` | Läuft das Spiel schon in einem anderen Terminal? Dort mit Strg + C beenden. |
| `Can't reach database server at localhost:5432` | Docker Desktop starten und `docker compose up -d db` im Projektordner ausführen. |
| `docker compose` unbekannt | Docker Desktop installieren bzw. aktualisieren. |
| `Invalid environment configuration: DATABASE_URL …` | `backend/.env` fehlt: Schritt C4 ausführen. |
| Test B: „Login fehlgeschlagen“, Fehler beim Registrieren oder leere Seiten | Läuft der Server aus Test C noch? Im ersten Terminal muss `npm run dev` im Ordner `backend` laufen. |
| Test B: Knopf meldet „Nicht gefunden“ (Fahrzeuge, Waffen, Clans) | Erwartet: Diese Funktionen gibt es im echten Backend noch nicht, nur im simulierten Test A. |
| Test B: Ich bin plötzlich abgemeldet oder sehe noch Demo-Daten | Oberfläche nach dem Umstellen auf `off` neu starten und in einem privaten Fenster neu registrieren. |
| Test B: Kaufen oder Waschen geht nicht, Meldung „unterwegs“ | Während einer Reise sind Handel, Geldwäsche und Kredithai gesperrt. Warte die Ankunft ab (Countdown auf der Reiseseite). |
| Registrieren-Knopf reagiert nicht | Die Altersbestätigung (ab 18) anhaken und ein Passwort mit mindestens 8 Zeichen wählen. |
| `INVALID_ACCESS_TOKEN` bei curl-Befehlen | Der Token ist abgelaufen (15 Minuten): neu anmelden (Test C, Schritt 9) und den neuen Token einsetzen. |
| `NOT_IN_CITY` beim Kaufen oder Reisen (Test C) | Das Konto hat noch keine Startstadt. In Test B wählst du sie nach der Registrierung; per API mit `POST /api/v1/players/me/start-city` und dem Inhalt `{"citySlug":"berlin"}`. |
| Fehler nach `git pull` | Im betroffenen Ordner erneut `npm install` ausführen, im Backend zusätzlich `npm run db:deploy`. |
| Leere Seite im Browser | Seite neu laden (Strg + F5). In den Tests A und B startet beim ersten Aufruf der Simulations-Dienst im Browser. |
| Port 5432 ist schon belegt (lokales PostgreSQL) | Lokales PostgreSQL beenden oder in `docker-compose.yml` und `backend/.env` einen anderen Port eintragen. |

---

## Projektstruktur

| Ordner | Inhalt | Verantwortlich |
|--------|--------|----------------|
| [`backend/`](backend/README.md) | API-Server: Node.js, TypeScript, Fastify, Prisma, PostgreSQL | Agent 3 |
| `frontend/` | Spieloberfläche: React, TypeScript, Vite | Agent 4 |
| [`docs/game-design/`](docs/game-design/README.md) | Spielregeln, Formeln, `parameters.toml`, Prüfskript `tools/verify.py` | Agent 2 |
| `docs/database/` | Datenmodell, Nachvollziehbarkeit | Agent 3 |
| [`docs/api/`](docs/api/API-CONTRACT.md) | API-Vertrag | Agent 3 |
| `docs/frontend/` | UI-Richtlinien | Agent 4 |
| [`docs/balancing/`](docs/balancing/README.md), `sim/` | Balancing, Simulation | Agent 5 |

## Projektdokumente

| Dokument | Inhalt |
|----------|--------|
| [PROJECT.md](PROJECT.md) | Vision, Scope, Rollen, Arbeitsregeln, offene Fragen |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Systemaufbau, Ordner-Eigentum, Datenmodell- und API-Grundsätze |
| [DECISIONS.md](DECISIONS.md) | Architekturentscheidungen (ADRs) |
| [ROADMAP.md](ROADMAP.md) | Meilensteine und Exit-Kriterien |
| [TASKS.md](TASKS.md) | Aufgaben-Board, Integrationsplan, Review-Prozess |
