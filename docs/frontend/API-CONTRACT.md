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

| Methode | Pfad                         | Body                                                     | Antwort                                                                                 |
| ------- | ---------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| POST    | `/players/me/start-city`     | `{ cityId }`                                             | `{ player }`, nur solange `currentCity == null`, sonst `409 START_CITY_ALREADY_SET`      |
| POST    | `/vehicles`                  | `{ vehicleTypeId }`                                      | `201 { vehicle, player }`                                                               |
| POST    | `/vehicles/:id/activate`     | –                                                        | `{ vehicles }`                                                                          |
| POST    | `/vehicles/:id/sell`         | –                                                        | `{ player }`                                                                            |
| POST    | `/equipment`                 | `{ equipmentTypeId }`                                    | `201 { equipment, player }`                                                             |
| POST    | `/clans`                     | `{ name, tag, description? }`                            | `201 { clan }`; Gründungskosten vom Bankkonto (`clans.founding_cost`, Weißgeld)         |
| POST    | `/clans/:id/invites`         | `{ playerName }`                                         | `201 { invite }` (einladen dürfen GODFATHER, CONSIGLIERE, CAPO)                          |
| POST    | `/clans/:id/leave`           | –                                                        | `204`                                                                                   |
| POST    | `/clan-invites/:id/accept`   | –                                                        | `{ clan }`                                                                              |
| POST    | `/clan-invites/:id/decline`  | –                                                        | `204`                                                                                   |

`transaction` = `{ id, cityId, commodityId, side, quantity, unitPrice, total, createdAt }` (Geld in Cent).

### Reisen und Polizeikontrolle (T-202 / T-303)

Umgesetzt laut `docs/api/API-CONTRACT.md`; das UI nutzt:

- `GET /travel/quote?to=<slug>` → Optionen `TRAIN` / `VEHICLE` mit Dauer, Kosten, Laderaum (`capacity`, `used`,
  `fits`), `affordable` und Kontrollrisiko (`control.trip`). Der Reisedialog lädt die Vorschau erst beim Öffnen.
- `POST /travel { toCitySlug, mode }` startet die Reise.
- Steht `travel.waitingForControl` mit offener `control`, zeigt das UI überall, wo der Reisefortschritt erscheint,
  die Entscheidung *Bestechen* / *Kooperieren* (`POST /travel/control { decision }`) samt Countdown bis
  `decideUntil`; die Topbar zeigt „Kontrolle!“.

Wünsche an das Backend (an Agent 3 geschickt):

- Sammel-Vorschau für alle Verbindungen einer Stadt, damit die Karten der Reiseseite Preise ohne N Anfragen zeigen.
- Benachrichtigung `TRAVEL_CONTROL` beim Öffnen einer Kontrolle (das UI verlinkt `*CONTROL*` auf `/reisen`).
- Ergebnis der Kontrolle in der Ankunfts-Benachrichtigung.

### Fehlercodes, die das UI gezielt übersetzt

`INSUFFICIENT_FUNDS`, `INSUFFICIENT_STOCK`, `INSUFFICIENT_CAPACITY`, `NOT_IN_CITY`, `PLAYER_BUSY`,
`NO_ROUTE`, `NO_ACTIVE_VEHICLE`, `CARGO_TOO_LARGE`, `NO_OPEN_CONTROL`, `BRIBE_NOT_POSSIBLE`, `PRICE_CHANGED`, `START_CITY_ALREADY_SET`, `ALREADY_IN_CLAN`, `NOT_IN_CLAN`,
`FORBIDDEN`, `INVALID_PASSWORD`, `RATE_LIMITED`, sowie generisch `*_NOT_FOUND` und `*_TAKEN`
(Texte: `frontend/src/i18n/de.json` → `errors`).

## Anzeigenamen

- `activeEvent` im Markt ist ein Schlüssel. Das UI zeigt den Namen aus `[events.<schlüssel>] name`
  (`parameters.toml`, beim Build eingelesen), nie den Schlüssel (T-112).
- `EquipmentType.name == null`: Das UI zeigt „Namenlose Waffe“ bzw. „Namenloser Schutz“, nie den `slug`.

## Echtzeit

Vorerst **Polling** (TanStack Query): Spieler 15 s, Markt 30 s, Ticker und Meldungen 20 s. Reise-Countdowns laufen
lokal bis `arrivesAt`, danach lädt der Client neu. **Wunsch für später:** `GET /api/v1/events` (SSE), das nur
Invalidierungs-Ereignisse schickt (`player`, `market:<city>`, `notifications`, `ticker`).

## Offene Punkte

1. Ankünfte: `GET /travel/current` löst Ankünfte noch nicht auf. Das UI lädt nach Ablauf des Countdowns neu.
2. Trend: Der Markt liefert keinen Trend; das UI leitet ihn aus aufeinanderfolgenden Richtpreisen ab.
