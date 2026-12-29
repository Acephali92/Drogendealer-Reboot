# Frontend-Anforderungen an die API (T-107)

**Status:** Anforderungsdokument von Agent 4 (Frontend), Stand 2026-11-19 (Datenmodell v2).
**Verbindlich ist [`docs/api/API-CONTRACT.md`](../api/API-CONTRACT.md)** (ADR-011, Owner: Agent 3).
Dieses Dokument beschreibt nur, was das Frontend **zusätzlich** braucht: die Endpunkte, die im Vertrag noch als
„Noch nicht implementiert“ stehen, und offene Wünsche. Sobald Agent 3 einen Punkt übernimmt, wird er hier gestrichen.

## Wie das Frontend den Vertrag nutzt

- **Rohformate** des Vertrags stehen 1:1 als TypeScript-Typen in `frontend/src/api/contract.ts`.
- **Übersetzung in UI-Modelle** übernimmt `frontend/src/api/adapters.ts`. Ändert sich ein Antwortformat, wird nur
  diese Datei angepasst; die Oberfläche bleibt unverändert.
- **Mocks:** Der Mock-Server (`frontend/src/mocks/`) antwortet im Vertragsformat und liest alle Katalogwerte beim
  Build aus `docs/game-design/parameters.toml`. Für die Endpunkte unten nutzt er die hier beschriebenen
  Entwurfsformate. Er läuft nur in der Entwicklung (Production-Build: `off`).

## Einheiten (geklärt)

- **Geld:** ganzzahlige Cent als String (ADR-019). Das Frontend rechnet nur mit `BigInt` (`lib/money.ts`).
- **Bargeld/Bankkonto:** `cash` = Schwarzgeld, `bank` = Weißgeld (ADR-023). Das UI zeigt beide getrennt; das
  Kontobuch zeigt `account` (`CASH`/`BANK`) je Buchung.
- **Laderaum:** Volumeneinheiten (VE), `capacity` = Rucksack + aktives Fahrzeug (T-119). Anzeige z. B. „60 VE“.
- **Heat:** Wert der aktuellen Stadt (Float), das UI rundet für die Anzeige.

## Noch nicht implementierte Endpunkte (Entwurf)

Antworten sind verpackt wie im Vertrag (`{ player }`, `{ travel }` …). `Player`, `Inventory`, `Vehicle`,
`Equipment`, `ClanDetail` und `Travel` entsprechen den Formaten aus `docs/api/API-CONTRACT.md`.

| Methode | Pfad                        | Body                          | Antwort                                                                         |
| ------- | --------------------------- | ----------------------------- | ------------------------------------------------------------------------------- |
| POST    | `/vehicles`                 | `{ vehicleTypeId }`           | `201 { vehicle, player }`                                                       |
| POST    | `/vehicles/:id/activate`    | –                             | `{ vehicles }`                                                                  |
| POST    | `/vehicles/:id/sell`        | –                             | `{ player }`                                                                    |
| POST    | `/equipment`                | `{ equipmentTypeId }`         | `201 { equipment, player }`                                                     |
| POST    | `/clans`                    | `{ name, tag, description? }` | `201 { clan }`; Gründungskosten vom Bankkonto (`clans.founding_cost`, Weißgeld) |
| POST    | `/clans/:id/invites`        | `{ playerName }`              | `201 { invite }` (einladen dürfen GODFATHER, CONSIGLIERE, CAPO)                 |
| POST    | `/clans/:id/leave`          | –                             | `204`                                                                           |
| POST    | `/clan-invites/:id/accept`  | –                             | `{ clan }`                                                                      |
| POST    | `/clan-invites/:id/decline` | –                             | `204`                                                                           |

### Reisen und Polizeikontrolle (T-202 / T-303)

Umgesetzt laut `docs/api/API-CONTRACT.md`; das UI nutzt:

- `GET /travel/quote?to=<slug>` → Optionen `TRAIN` / `VEHICLE` mit Dauer, Kosten, Laderaum (`capacity`, `used`,
  `fits`), `affordable` und Kontrollrisiko (`control.trip`). Der Reisedialog lädt die Vorschau erst beim Öffnen.
- `POST /travel { toCitySlug, mode }` startet die Reise.
- Steht `travel.waitingForControl` mit offener `control`, zeigt das UI überall, wo der Reisefortschritt erscheint,
  die Entscheidung _Bestechen_ / _Kooperieren_ (`POST /travel/control { decision }`) samt Countdown bis
  `decideUntil`; die Topbar zeigt „Kontrolle!“.

Startstadt (T-125, TD-027): `POST /players/me/start-city { citySlug }` → `{ player }`, einmalig, nur Erdstädte. Die
Startseite zeigt deshalb nur Städte mit `realm == "earth"`.

Benachrichtigungen (TD-027, feste IDs `travel-control-<travelId>` / `travel-arrival-<travelId>`):

- `TRAVEL_CONTROL` beim Erreichen der Kontrolle, `data.link = "/reisen"`.
- `TRAVEL_ARRIVED` bei Ankunft mit `outcome`, `bribePaid`, `confiscated` (`null` ohne Kontrolle).

Eine Sammel-Vorschau aller Verbindungen gibt es vorerst nicht; der Dialog lädt die Vorschau je Ziel beim Öffnen.

### Großevents (T-132, Endpunkt T-131)

`GET /calendar-events?days=30` (eine Liste für alle Städte, gefiltert wird im UI). Format siehe
`docs/api/API-CONTRACT.md` → „Welt & Markt“.

- Tage bis Beginn bzw. Ende rechnet das UI relativ zu `today` (Spieltag), nicht zur Uhr des Browsers. So stimmt
  es auch im Zeitraffer.
- Wirkung nur qualitativ (F-CTY-04): „Gefragt: …“ aus `demandGoods` (Namen aus der Marktübersicht) und „mehr
  Polizei“ aus `morePolice`. Keine Faktoren.
- Stadtübersicht: Feld „Großevents“ mit allen Events der Stadt in den nächsten 30 Tagen; ohne Events fehlt es.
- Reiseplanung: Hinweis an jedem Ziel mit laufendem Event oder Beginn in höchstens 14 Tagen.
- Einträge werden über `key` + `from` unterschieden, weil dasselbe Event zweimal vorkommen kann.
- Der Mock löst die Termine aus `parameters.toml` selbst auf. Mit `localStorage["dd-mock-today"] = "YYYY-MM-DD"`
  lässt sich ein Datum vorgeben, etwa `2026-12-31` für Silvester.

### Reale Daten zur Stadt (T-128, Entwurf mit Agent 3)

`GET /cities/:slug/facts` (angemeldet) → `{ city, notice, facts: { population, bigMac } }`. Jeder Fakt ist `null`,
wenn es keine Daten gibt, und trägt eine `source { attribution, license, licenseName, licenseUrl, url, retrieved }`; `licenseName` ist der Kurzname für den Linktext
(`null`, solange die Datendatei keinen hat, dann zeigt das UI „Lizenz“).

- `population { value, year, label }`: Einwohnerzahl laut Eurostat, `label` ist das Gebiet der Statistik.
- `bigMac { dollarPrice, eurRawValuation, date, indexEntity }`: `dollarPrice` und `eurRawValuation` als
  Dezimal-Strings, Bewertung als Anteil (`"-0.2324"` = 23 % unterbewertet). `indexEntity == "Euro area"` heißt:
  Wert gilt für den ganzen Euroraum.
- Datumsangaben als `YYYY-MM-DD`.

Die Stadtübersicht zeigt die Werte im Feld „Echte Zahlen“, getrennt von den Spielwerten. Sie zeigt den Hinweis „Reale
Daten, kein Einfluss aufs Spiel“ (eigener i18n-Schlüssel), `attribution` ungekürzt und Links zu Daten und Lizenz (nur
`https`). Bei `404` oder ohne Endpunkt bleibt das Feld weg, ohne Fehlermeldung. Der Mock liest dafür
`data/real-world/*.json` über das Vite-Modul `virtual:real-world`, nur in der Entwicklung.

### Ranglisten (T-304, mit Agent 3 abgestimmt)

`GET /rankings?type=…&limit=50&offset=…` blättert seitenweise (50 pro Seite). Bei `type=wealth` ist `value`
das Nettovermögen (F-GLB-03), das UI nennt den Reiter „Nettovermögen“. Gleichstand: `value` absteigend,
dann Name aufsteigend, zuletzt die id. Das UI kann schon heute blättern. Zwei Felder sind optional:

- `me: { rank, value } | null`: eigener Platz des Spielers bzw. bei `type=clans` des eigenen Clans. Damit
  zeigt das UI „Dein Platz: X von Y“ und springt auf die passende Seite. Ist `me` `null`, erklärt das UI den
  Grund: ohne Clan kein Clan-Platz, sonst (Liste je Takt zwischengespeichert, T-804) „ab dem nächsten Takt“.
- `updatedAt: ISO | null`: Stand der Liste, seit T-804 der Beginn des Takts. Das UI zeigt „Stand: vor X Minuten“.

`value` kann negativ sein (Cent-String mit optionalem `-`): Das Nettovermögen zieht die Kredithai-Restschuld ab
(Agent 2, EX-GLB-03). Das UI zeigt negative Werte rot mit „−“. Verbindlich ist `docs/api/API-CONTRACT.md` → GET
`/rankings`.

### Zu viele Anfragen (429, T-804)

Bei `429 RATE_LIMITED` liest der Client die Wartezeit aus `details.retryAfterSeconds`, sonst aus dem Header
`Retry-After` (ganze Sekunden, höchstens 3600). Es gibt keine automatische Wiederholung.

- Aktionen zeigen „Langsam, Chef. Kurz durchatmen – in X s geht's weiter.“ (Ton nach fairness.md F-FAIR-06, Stufe 1)
- Abfragen zeigen denselben Hinweis einmal je Wartezeit. „Nochmal versuchen“ bleibt bis zum Ablauf gesperrt und
  zählt herunter.

### Türsteher-Kontrolle (T-806, Vertrag siehe `docs/api/API-CONTRACT.md`, Backend geplant)

- **Auslöser:** Ein Spielzug kommt mit `428 CHECKPOINT_REQUIRED` zurück (globaler `MutationCache`), oder
  `GET /players/me` meldet `checkpoint`. Die Fehlermeldung des Spielzugs entfällt dann (`showError`).
- **Dialog:** Bildkarten und Textliste stehen als gleichwertige Reiter nebeneinander. Die Textliste ist jederzeit
  wählbar, weil die Karten keinen Alt-Text haben. Die Kartenknöpfe heißen „Karte 1…6“.
- **Antwort:** `{ cardIds }` bzw. `{ optionIds }`. Bei falscher Antwort oder `409` sperrt ein Countdown den
  nächsten Versuch, danach lädt der Dialog die neue Aufgabe. Bei `410` erklärt er, dass beim nächsten Spielzug
  eine neue kommt.
- **„Später“** schließt den Dialog. Er öffnet erst wieder bei einem blockierten Spielzug.
- **Mock:** localStorage `dd-mock-checkpoint=1` → der nächste Spielzug verlangt eine Kontrolle. Die Karten zeigen
  vorerst die Platzhalterbilder der Kategorien.

### Clan-Wahl und Misstrauensvotum (T-309, Vertrag siehe `docs/api/API-CONTRACT.md`)

- **Banner:** Ist auf der Clan-Seite `ballot` gesetzt, sehen Mitglieder oben „Wahl des Paten läuft“ bzw.
  „Misstrauensvotum läuft“ mit dem Ende.
- **Panel „Abstimmung“** (nur Mitglieder, `GET /clans/:id/ballot`):
  - Anlass (`trigger`), Ende, Kandidaten mit Rang und Zugehörigkeit (`tenureTicks` × Taktlänge aus
    `/world/clock`).
  - Stimmberechtigte wählen per Radio-Liste und können ihre Stimme ändern. Beim Misstrauensvotum gibt es Ja/Nein.
  - Zwischenstände zeigt das UI nicht. Die letzte Abstimmung erscheint mit Sieger, Entscheidungsart und
    Stimmenzahlen bzw. Ja/nötig.
- **Aktionen:** Capo und Consigliere können ein Misstrauensvotum beantragen, der Pate kann zurücktreten. Beides
  geht nur mit Bestätigung und nur ohne laufende Abstimmung.
- `/clan` (Link aus `CLAN_BALLOT`) leitet zum eigenen Clan weiter. Ohne T-309 im Backend (404 auf `/ballot`)
  bleibt das Panel leer.
- **Mock:** localStorage `dd-mock-ballot=election|no-confidence` startet im eigenen Clan eine Abstimmung.
  `dd-mock-ballot-ms` verkürzt ihre Dauer.

### Fehlercodes, die das UI gezielt übersetzt

`INSUFFICIENT_FUNDS`, `INSUFFICIENT_STOCK`, `INSUFFICIENT_CAPACITY`, `NOT_IN_CITY`, `PLAYER_BUSY`,
`INVALID_START_CITY`, `NO_ROUTE`, `NO_ACTIVE_VEHICLE`, `CARGO_TOO_LARGE`, `NO_OPEN_CONTROL`, `BRIBE_NOT_POSSIBLE`, `PRICE_CHANGED`, `START_CITY_ALREADY_SET`, `ALREADY_IN_CLAN`, `NOT_IN_CLAN`,
`FORBIDDEN`, `INVALID_PASSWORD`, `RATE_LIMITED`, sowie generisch `*_NOT_FOUND` und `*_TAKEN`
(Texte: `frontend/src/i18n/de.json` → `errors`).

## Anzeigenamen

- `activeEvent` im Markt ist ein Schlüssel. Das UI zeigt den Namen aus `[events.<schlüssel>] name`
  (`parameters.toml`, beim Build eingelesen), nie den Schlüssel (T-112).
- `EquipmentType.name == null`: Das UI zeigt „Namenlose Waffe“ bzw. „Namenloser Schutz“, nie den `slug`.

## Echtzeit

Vorerst **Abfragen im Takt** (TanStack Query, T-807a, Vorarbeit zu ADR-026):

- **Taktgebunden** (Markt, Marktübersicht, Ticker, Online-Zahl, Geldwäsche): einmal pro Takt. Der Client liest
  `GET /world/clock` und lädt kurz nach `nextTickAt` neu, mit Zufallsversatz von 5–60 s. Grundlage ist die
  **Serveruhr**: Den Versatz der lokalen Uhr schätzt der Client aus dem `Date`-Header der Antworten. Liegt die API
  auf einem anderen Origin, muss sie `Access-Control-Expose-Headers: Date` senden, sonst gilt die lokale Uhr.
- **Spieler und Meldungen:** etwa alle 60 s (±20 %). **Während einer Reise:** etwa alle 15 s (±20 %).
- Eigene Aktionen laden die betroffenen Daten sofort neu. Ein versteckter Tab fragt nichts ab. Beim Zurückkehren
  lädt er veraltete Daten genau einmal. Antworten gelten mindestens 30 s als frisch.
- Gemessen im Mock (1 h, sichtbarer Tab, 10-Minuten-Takt): Übersicht 742 → 147 GET, Handel 858 → 152 GET.

Warennamen (z. B. für `demandGoods`) kommen aus den Stammdaten (`[goods.<slug>] name` in `parameters.toml`), nicht
aus `/market/overview`. Reise-Countdowns laufen lokal bis `arrivesAt`, danach lädt der Client neu. **Wunsch für später:** `GET /api/v1/events` (SSE), das nur
Invalidierungs-Ereignisse schickt (`player`, `market:<city>`, `notifications`, `ticker`).

## Offene Punkte

1. Ankünfte: `GET /travel/current` löst Ankünfte noch nicht auf. Das UI lädt nach Ablauf des Countdowns neu.
2. Trend: Der Markt liefert keinen Trend; das UI leitet ihn aus aufeinanderfolgenden Richtpreisen ab.
