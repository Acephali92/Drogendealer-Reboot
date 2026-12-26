# API-Vertrag v1 (Backend)

Basis-URL: `/api/v1`. Alle Antworten sind JSON.

## Konventionen

- **Auth:** Alle Endpunkte außer `/health`, `/images` und `/auth/*` brauchen den Header `Authorization: Bearer <accessToken>`. Ohne gültiges Token kommt `401 INVALID_ACCESS_TOKEN`.
- **Fehler:** `{ "error": { "code": "STRING", "message": "…", "details"?: … } }`. Bei `400 VALIDATION_ERROR` ist `details` eine Liste `[{ "path", "message" }]`. Bei fachlichen Fehlern kann es ein Objekt mit Zusatzwerten sein, z. B. `{ "maxOrder": 18 }` (T-106).
  `400 VALIDATION_ERROR`, `401`, `404 *_NOT_FOUND`, `409 *_TAKEN`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.
- **Geld (ADR-019):** Alle Beträge sind **ganzzahlige Cent** als String (`"cash": "150000"` = 1.500,00 €). Das gilt für alle Geldfelder (`cash`, `bank`, Preise, `amount`, `balanceAfter`, `value` in Ranglisten …). Gleitkommazahlen kommen nicht vor; in Euro umgerechnet wird nur bei der Anzeige. Grund für den String: In der DB ist Geld `BigInt` und kann die Genauigkeit von JS-Zahlen übersteigen.
- **Zeit:** ISO-8601-Strings in UTC.
- **Idempotenz (T-121, C-5):** Schreibende Spielzüge (`POST /laundering`, `POST /loan-shark`, künftig alle weiteren) akzeptieren den Header `Idempotency-Key` (1–100 druckbare ASCII-Zeichen, z. B. eine UUID je Klick).
  - Eine Wiederholung mit demselben Schlüssel liefert dieselbe Antwort ohne erneute Wirkung. Das gilt **7 Tage**; danach wird der Eintrag gelöscht (T-605, ADR-026: Zeitpunkte von Spielzügen höchstens 7 Tage).
  - Derselbe Schlüssel mit anderem Inhalt ergibt `409 IDEMPOTENCY_KEY_REUSED`, ein ungültiger Schlüssel `400 INVALID_IDEMPOTENCY_KEY`.
  - Ohne Header läuft der Befehl normal. Empfehlung ans Frontend: immer senden, damit ein Doppelklick oder ein Netzwerk-Retry nichts doppelt bucht.
- **Pagination:** `?limit=20&offset=0` (`limit` 1–100). Antworten enthalten `total`, `limit` und `offset`. Listen gibt es nur seitenweise (ADR-026).
- **Ratenbegrenzung (T-804, TD-035):** gleitendes Zeitfenster je Aktionsart, je Konto und je IP (IPv6 je /64). Aktionsarten: `auth` (Anmeldung, nur je IP), `account` (Export, Löschung), `trade` (Kurs-Vorschau, Order), `travel` (Vorschau, Abfahrt, Kontrolle), `finance` (Wäsche, Kredithai), `clan` (Stimme, Misstrauensvotum, Rücktritt), `lists` (Ranglisten, Online, Clans, Ticker, Benachrichtigungen, Kontobuch), `read` (alle übrigen Abfragen). `/health` ist ausgenommen.
  - Auch reine Abfragen zählen (Schutz vor Scraping). Ohne gültiges Token zählt nur die IP, schon vor der Prüfung des Tokens.
  - Bei Überschreitung: `429` mit Header `Retry-After: <Sekunden>` (ganzzahlig, mindestens 1) und `{ "error": { "code": "RATE_LIMITED", "message": "…", "details": { "action": "<Aktionsart>", "scope": "account" | "ip", "retryAfterSeconds": <Sekunden> } } }`.
  - Es gibt bewusst keine `RateLimit-*`-Header mit dem Restbudget. Die Grenzen sind Betriebs-Konfiguration und nicht öffentlich.
- **Takt-Stand und ETag (T-804, ADR-026 Punkt 2):** Ranglisten, Online-Liste und Clan-Liste werden höchstens einmal je Takt berechnet und können bis zu einem Takt (10 Minuten) alt sein.
  - `GET /rankings`, `/players/online`, `/clans`, `/ticker`, `/calendar-events` und `/cities/:slug/market` tragen einen schwachen `ETag` und `Cache-Control: private, no-cache`.
  - Mit `If-None-Match: <ETag>` kommt `304 Not Modified` ohne Body, solange sich die Antwort nicht geändert hat.
- **Clan-Rollen:** `GODFATHER | CONSIGLIERE | CAPO | SOLDIER | ASSOCIATE`, angezeigt als Pate / Consigliere / Capo / Soldat / Mitläufer.
- **Bilder (ADR-020, T-114):** Waren (`Commodity`), Fahrzeugtypen und Ausrüstungstypen haben das Feld `image`.
  - Der Wert ist ein relativer Pfad unter `images/` (z. B. `"goods/gras.webp"`) oder `null`.
  - Er stammt aus `parameters.toml` und wird nicht in der Datenbank gespeichert. Zugeordnet wird über den technischen Schlüssel (`slug`). Ausrüstung wird je nach `slot` unter `weapons` bzw. `armor` gesucht.
  - Das Frontend lädt `${BASE_URL}images/<image>`. Fehlt das Bild, nimmt es den Kategorie-Fallback aus `GET /images`.

## Auth & System

| Methode | Pfad             | Body                                                | Antwort                                                                                                                                                                                                                                                  |
| ------- | ---------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET     | `/health`        | –                                                   | `{ status, database }`                                                                                                                                                                                                                                   |
| GET     | `/images`        | –                                                   | `{ fallback: { goods, vehicles, weapons, armor, crew, ships }, allowedExtensions }`. Jeder Fallback ist ein relativer Pfad oder `null`, z. B. `"goods/_fallback.svg"`. `allowedExtensions` ist z. B. `[".webp", ".png", ".svg"]`. Öffentlich, ohne Token |
| POST    | `/auth/register` | `{ email, username, password, ageConfirmed: true }` | `201 { accessToken, refreshToken, user: { id, email, username, role, playerId } }`                                                                                                                                                                       |
| POST    | `/auth/login`    | `{ login, password }`                               | wie register (`200`)                                                                                                                                                                                                                                     |
| POST    | `/auth/refresh`  | `{ refreshToken }`                                  | wie register (`200`), altes Refresh-Token ist danach ungültig                                                                                                                                                                                            |
| POST    | `/auth/logout`   | `{ refreshToken }`                                  | `204`                                                                                                                                                                                                                                                    |

`ageConfirmed` ist Pflicht und muss genau `true` sein (Bestätigung „mindestens 18 Jahre“, ADR-013). Fehlt das Feld oder hat es einen anderen Wert, kommt `400 VALIDATION_ERROR`. Der Zeitpunkt der Bestätigung wird als `User.ageConfirmedAt` gespeichert.

## Breaking Changes mit Datenmodell v2 (Freigabe nach ADR-011, Nachtrag)

Grundsatz: Katalogwerte (Waren, Orte, Fahrzeuge, Ausrüstung) kommen ausschließlich aus `parameters.toml`. Werte, die das Game Design nicht kennt, entfallen.

| Endpunkt / Objekt              | Entfernt                                                              | Neu / umbenannt                                                                                                                                                                                            |
| ------------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `City`                         | `description`, `country`, `techLevel`, `policeStrength`, `population` | `realm` (`earth`/`space`), `pop` (Tsd. Einwohner), `wealth`, `police` (0–1), `fuelPrice` (ct/l, String), `spaceport`                                                                                       |
| `Commodity`                    | `description`, `illegal`, `unitWeightG`                               | `realm`, `unitVolume` (Volumeneinheiten je Einheit). `basePrice` kommt jetzt aus den Parametern                                                                                                            |
| `GET /cities/:slug/market`     | `prices[]` mit `buyPrice`, `sellPrice`, `supply`                      | `markets[]` mit `stock` (Float), `referencePrice` (Gleichgewichtspreis F-ECO-07, String), `activeEvent`, `eventTicksLeft`. Kauf- und Verkaufspreise je Order: Formeln seit T-103, Endpunkt folgt mit T-106 |
| `GET /market/overview`         | `lowestBuy`, `highestSell`                                            | `lowestPrice`, `highestPrice` je `{ city, referencePrice }`                                                                                                                                                |
| `GET /inventory`               | `capacityG`, `usedG`                                                  | `capacity`, `used` in Volumeneinheiten (T-119). `capacity` ist nie `null`: Rucksack + aktives Fahrzeug                                                                                                     |
| `VehicleType`                  | `capacityG`, `licenseClass`                                           | `capacity` (VE), `consumptionPer100Km` (l), `hide`                                                                                                                                                         |
| `EquipmentType`                | `description`, `attack`, `defense`, `weightG`                         | `strength`. `name` kommt aus den Parametern und ist `null`, solange ein Eintrag keinen Namen hat (T-117)                                                                                                   |
| `player.heat`                  | –                                                                     | Wert der **aktuellen Stadt** als Float (Heat gilt pro Spieler und Stadt), ohne Stadt 0                                                                                                                     |
| `GET /players/me/transactions` | alte `reason`-Werte                                                   | `account` (`CASH`/`BANK`), neue `reason`-Werte (siehe dort)                                                                                                                                                |
| `GET /clans/:id`               | `bank`                                                                | `treasury: { cash, bank } \| null` (nur für Mitglieder)                                                                                                                                                    |
| `GET /players/me/export`       | `formatVersion: 1`, `inventory`                                       | `formatVersion: 2` mit `inventoryLots`, `inventoryMovements`, `heat`, `clanTreasuryTxs`                                                                                                                    |
| `DELETE /players/me`           | Verhalten „alles löschen“                                             | Pseudonymisierung laut ADR-017 (Antwort unverändert `204`)                                                                                                                                                 |

## Spieler

### GET `/players/me`

```json
{ "player": {
  "id": "…", "name": "TonyM", "cash": "200000", "bank": "0",
  "health": 100, "maxHealth": 100, "level": 1, "experience": 0,
  "experienceForNextLevel": null, "reputation": 0, "heat": 0,
  "status": "IDLE", "statusUntil": null, "createdAt": "…",
  "currentCity": { "id": "…", "slug": "berlin", "name": "Pleitenberg" } | null,
  "clanId": "…" | null,
  "clan": { "id": "…", "name": "…", "tag": "…", "role": "GODFATHER" } | null
} }
```

- `cash` ist das **Bargeld** (Schwarzgeld, mitgeführt), `bank` das **Bankkonto** (gewaschen), siehe ADR-023.
- Neue Spieler starten mit `player.start_cash_black`/`start_cash_white` aus `parameters.toml`. Diese Werte werden als `START_CAPITAL` im Kontobuch gebucht.
- `heat` ist der Fahndungsdruck in der aktuellen Stadt (Float 0–100) **zum aktuellen Tick**. Er sinkt mit der Zeit (F-CTY-01, während Kalender-Events mit π_eff langsamer; T-133) und steigt durch Handel, Beschlagnahme und „Papers“.
- `status`: `IDLE | TRAVELING | IN_COMBAT | HOSPITAL | JAIL` (gelöschte Spieler: `DELETED`, nie über die API sichtbar).
- `experienceForNextLevel` bleibt `null`, bis die Levelkurve feststeht.

### POST `/players/me/start-city` (T-125)

Body `{ "citySlug": "berlin" }`, Header `Idempotency-Key` empfohlen. Antwort `200 { player }` (wie `GET /players/me`, mit `currentCity`).

- Ein neues Konto hat keine Stadt (`currentCity: null`). Der Spieler wählt **einmal** eine Stadt der Erde (User-Entscheidung 2026-12-11).
- Fehler:
  - `409 START_CITY_ALREADY_SET`: Der Spieler war schon platziert (hat eine Stadt, ist unterwegs oder ist schon gereist).
  - `404 CITY_NOT_FOUND`: unbekannter Ort.
  - `400 INVALID_START_CITY`: Ort im Weltraum.
  - `400 VALIDATION_ERROR`: ungültiger Body.

### GET `/players/me/transactions?limit&offset`

`{ items: [{ id, account, amount, balanceAfter, reason, refId, createdAt }], total, limit, offset }`.

- Die neuesten Einträge kommen zuerst. `amount` ist negativ bei Ausgaben.
- `account`: `CASH | BANK`. `balanceAfter` ist der Saldo **dieses** Kontos nach der Buchung.
- `reason` (Quellen und Senken laut `docs/database/DATA_MODEL.md` §4): `START_CAPITAL | TRADE_BUY | TRADE_SELL | TRAVEL_FUEL | TRAVEL_TICKET | BRIBE | CONFISCATION | VEHICLE_BUY | VEHICLE_SALE | EQUIPMENT_BUY | EQUIPMENT_SALE | CREW | LOOT_GAINED | LOOT_LOST | LAUNDERING | BUSINESS_INCOME | BUSINESS_UPKEEP | CLAN_DEPOSIT | CLAN_PAYOUT | CLAN_TAX | EMERGENCY_LOAN | LOAN_REPAYMENT | ACCOUNT_DELETION | ADMIN`.

### GET `/players/online`

`?limit&offset` (`limit` 1–100, Standard 100) → `{ count, limit, offset, players: [{ id, name, level, clanTag }] }`, sortiert nach Name. `count` ist die Gesamtzahl aller Online-Spieler, nicht die Länge der Seite. Als online gilt, wer in den letzten 5 Minuten eine authentifizierte Anfrage gestellt hat. Die Liste gilt je Takt (T-804).

## Konto (Datenschutz, ADR-015 / ADR-017)

### GET `/players/me/export`

Liefert alle zum Konto gespeicherten Daten als JSON-Download (`Content-Disposition: attachment`, `Cache-Control: no-store`):
`{ exportedAt, formatVersion: 8, account: { id, email, username, role, createdAt, updatedAt, lastLoginAt, ageConfirmedAt }, sessions: [{ createdAt, expiresAt, revokedAt, ip, userAgent, ipHash, userAgentHash }], player: { …alle Spielerfelder, currentCity, heat, inventoryLots, inventoryMovements, tradeTransactions, moneyTransactions, vehicles, travels, equipment, attacks, defenses, clanMembership, clanInvites, sentClanInvites, clanTreasuryTxs, clanMembershipEvents, clanVotesCast, sentMessages, receivedMessages, notifications } }`.

`formatVersion` 3 (Datenmodell-Nachtrag „Journalkontext“, additiv): Jede Zeile in `moneyTransactions`, `inventoryMovements`, `tradeTransactions` und `clanTreasuryTxs` enthält zusätzlich `seq` (String), `tick`, `correlationId`, `actorType` und `actorPlayerId`. Die Listen sind nach `seq` sortiert.

`formatVersion` 4 (T-121, additiv): zusätzlich `professions` (XP je Feld), `launderingEntries`, `loanSharkLoans` und `gameEvents` (Kontrollen, „Papers“).

`formatVersion` 5 (T-202, additiv): `travels` enthalten `mode`, `distanceKm`, `cost`, die Ticks, die Eingaben der Kontrollwahrscheinlichkeit und Ausgang der Kontrolle. Der Kontrollplan einer laufenden Reise (`controlSegment`, `controlTick`) bleibt bis zur Kontrolle `null` (Spielgeheimnis, TD-026).

`formatVersion` 6 (T-133, additiv): Jede Zeile in `heat` enthält `heatTick`. `heat` ist der gespeicherte Wert, gültig nach diesem Tick; der Zerfall bis heute wird beim Lesen berechnet (TD-032).

`formatVersion` 7 (T-605, additiv): Jede Zeile in `sessions` enthält `ipHash` und `userAgentHash`, pseudonyme Kennungen (HMAC) von IP-Adresse und Browserkennung. IP und User-Agent im Klartext gibt es nur 7 Tage lang, die Kennungen 30 Tage (danach `null`); abgelaufene Sitzungen verschwinden 30 Tage nach ihrem Ablauf.

- Katalogeinträge erscheinen mit ihrem technischen Schlüssel (`slug`).
- Passwort-Hash und Token-Hashes sind nie enthalten.
- Erlaubt sind höchstens 5 Aufrufe pro Minute (ENV `ACCOUNT_RATE_LIMIT_MAX`).

### DELETE `/players/me`

Body `{ password }`. Antwort `204`. Bei falschem Passwort kommt `403 INVALID_PASSWORD`. Erlaubt sind höchstens 5 Aufrufe pro Minute.

Was dabei passiert (ADR-017, Details in `docs/database/DATA_MODEL.md` §5):

- **Gelöscht:** Konto, alle Sitzungen, Benachrichtigungen, empfangene Nachrichten, offene Einladungen, Fahrzeuge, Ausrüstung, Heat.
- **Pseudonymisiert:** Der Spieler bleibt als „Gelöschter Spieler #…“ (Status `DELETED`) in Kontobuch, Handel, Reisen und Kämpfen erhalten. Er erscheint nicht mehr in Ranglisten und in der Online-Liste.
- **Vermögen verfällt:** Bargeld, Bankkonto und Waren werden per Journalbuchung `ACCOUNT_DELETION` auf 0 gesetzt. Die Waren gehen nicht zurück in die Märkte.
- **Gesendete Nachrichten:** bleiben beim Empfänger, der Text wird durch „[gelöscht]“ ersetzt.
- **Clans:** Austritt. Ein Clan ohne verbleibende Mitglieder wird aufgelöst, seine Kasse verfällt, und er erscheint nicht mehr in Listen und Ranglisten. War der Spieler Pate, wählt der Clan einen neuen (F-CLN-08); bleibt nur ein Mitglied, wird es sofort Pate. Abgegebene Stimmen verfallen.
- **Laufende Access-Tokens** finden keinen Spieler mehr: `/players/me` liefert `404 PLAYER_NOT_FOUND`.
- **Name und E-Mail** sind danach wieder frei.

## Welt & Markt

- **GET `/cities`**: Antwort `{ cities: [City] }`. Zuerst die Erdstädte, dann die Orte im Weltraum, jeweils nach Name sortiert.
  `City` = `{ id, slug, name, realm, pop, wealth, police, fuelPrice, spaceport }`. Alle Werte stammen aus `[city.*]` bzw. `[space_location.*]`. `name` ist der fiktive Anzeigename, `slug` der technische Schlüssel (ADR-013).
- **GET `/cities/:slug`**: Antwort `{ city: City & { connections: [{ toCityId, toCity: { id, slug, name }, distanceKm }] } }`.
  - Die Straßenverbindungen kommen aus `[distances]` und sind nach Entfernung sortiert.
  - Reisedauer und -kosten je Option folgen mit T-119 (`travelOptions`).
  - `404 CITY_NOT_FOUND` bei unbekanntem Slug.
- **GET `/cities/:slug/market`**: Antwort `{ city: { id, slug, name }, markets: [{ commodity: Commodity, stock, referencePrice, activeEvent, eventTicksLeft, updatedAt }] }`.
  - `Commodity` = `{ id, slug, name, realm, basePrice, unitVolume, image }`.
  - `stock` ist der Marktbestand (Kommazahl).
  - `referencePrice` ist der Gleichgewichtspreis P* nach F-ECO-07 in Cent (String, kaufmännisch gerundet). Er dient nur zur Anzeige.
  - Kauf- und Verkaufspreise für eine konkrete Menge liefert `GET /cities/:slug/market/quote` (T-106, Abschnitt „Handel“).
- **GET `/cities/:slug/facts`** (neu mit T-128, additiv): reale Daten zur Stadt, **nur Info ohne Einfluss aufs Spiel** (ADR-025). Antwort:
  ```
  { city, notice, facts: {
      population: { value, year, label, country, source } | null,
      bigMac: { dollarPrice, eurRawValuation, date, indexEntity, source } | null } }
  ```
  - `source` = `{ attribution, license, licenseName, licenseUrl, url, retrieved }`.
    - `license` ist der ausführliche Lizenztext, `licenseName` der Kurzname als Linktext zu `licenseUrl` (z. B. `"CC BY 4.0"`). Fehlt der Kurzname in den Daten, ist `licenseName` `null`; dann dient ein fester Text wie „Lizenz“ als Linktext.
    - `retrieved` (Abrufdatum) ist ein ISO-Datum `YYYY-MM-DD`.
  - Anzeige nach `data/real-world/README.md`:
    - `attribution` ungekürzt bei jedem Wert;
    - bei CC BY 4.0 (Big-Mac-Index) zusätzlich ein Link auf `licenseUrl`;
    - Hinweis „Reale Daten, kein Einfluss aufs Spiel“ sichtbar. `notice` liefert den Text mit; das Frontend darf einen eigenen i18n-Text nutzen.
  - `population.value`: Einwohner (ganze Zahl) im Jahr `year`, Eurostat. `label` ist die Eurostat-Abgrenzung; die Werte sind zwischen Städten nur bedingt vergleichbar. Mit `City.pop` (Spielwert) hat das nichts zu tun.
  - `bigMac` gilt für das Land der Stadt (`population.country`).
    - `dollarPrice`: Big-Mac-Preis in US-Dollar.
    - `eurRawValuation`: Über- bzw. Unterbewertung gegenüber dem Euro als **Anteil** (nicht Prozent), z. B. `"-0.2324"` = 23,24 % unterbewertet, `"0"` für Euro-Länder.
    - Beide sind Dezimal-Strings, ungerundet. Euro-Länder stehen als `indexEntity: "Euro area"`.
    - `date` (Stand des Index) ist ein ISO-Datum `YYYY-MM-DD`.
  - Ohne Daten ist das jeweilige Feld `null` (Block ausblenden), für Weltraumorte immer.
  - Ausgegeben werden nur Schlüssel aus `parameters.toml`. Unbekannter Slug: `404 CITY_NOT_FOUND`.
- **GET `/calendar-events?days&city`** (neu mit T-131, additiv): echte Großevents (F-CTY-04), die heute aktiv sind oder in den nächsten `days` Tagen beginnen. Antwort:
  ```
  { today, events: [{ key, name, city: { id, slug, name }, from, to, active, demandGoods, morePolice }] }
  ```
  - `today` ist das Kalenderdatum des aktuellen Ticks in Europe/Berlin (ISO `YYYY-MM-DD`), also auch beim Zeitraffer der Spieltag.
  - `from` und `to` sind konkrete ISO-Daten, beide inklusiv. Osterversatz und Jahreswechsel sind aufgelöst. Ein Event über Silvester hat z. B. `from: "2026-12-30", to: "2027-01-01"` und ist am 01.01. noch `active`.
  - `demandGoods`: Slugs der Waren, nach denen während des Events mehr gefragt ist (Faktor > 1). Die Reihenfolge ist ohne Bedeutung; Anzeigenamen kommen aus dem Warenkatalog.
  - `morePolice`: `true`, wenn das Event mehr Polizei bringt.
  - **Keine Faktoren und kein π_eff in der API** (Anzeige-Regel von Agent 2, F-CTY-04): Die Wirkung ist nur qualitativ sichtbar. Spürbar ist sie über Preise (`/market/quote`) und das Kontrollrisiko (`/travel/quote`).
  - `days`: 1–366, Standard 30. Mit `city=<slug>` kommen nur die Events dieses Ortes; ein unbekannter Slug ergibt `404 CITY_NOT_FOUND`, ein Ort ohne Events eine leere Liste.
  - Sortierung: aktive Events zuerst, dann nach `from`, dann nach `key`.
  - Jeder Eintrag ist eine konkrete Ausgabe eines Events. Bei großem `days` kann dasselbe `key` zweimal vorkommen: die laufende Ausgabe und die nächste im Folgejahr (z. B. Silvester am 01.01. mit `days=366`).
- **GET `/market/overview`**: Antwort `{ commodities: [{ commodity, lowestPrice: { city, referencePrice }, highestPrice: { city, referencePrice } }] }`.
- **GET `/world/clock`** (neu mit T-104, additiv): Antwort `{ tick, lastProcessedTick, tickStartedAt, nextTickAt, tickMinutes }`.
  - `tick` ist der Tick der Weltuhr (vor dem Weltbeginn `null`), `lastProcessedTick` der zuletzt verarbeitete Tick oder `null`.
  - `nextTickAt` ist die nächste Tick-Grenze (ISO-Zeitpunkt), geeignet für Countdowns. Märkte ändern sich nur an Tick-Grenzen.

## Besitz

- **GET `/inventory`**: Antwort `{ items: [{ commodity, quantity, avgBuyPrice }], capacity, used }`. Laderaum in Volumeneinheiten (T-119):
  - `capacity` = `player.backpack_capacity` + `capacity` des aktiven Fahrzeugs (nie `null`).
  - `used` = Σ `quantity × commodity.unitVolume`.
  - `avgBuyPrice` = Einstandskosten ÷ Menge, abgerundet (Cent, String).
- **GET `/vehicle-types`**: Antwort `{ vehicleTypes: [{ id, slug, name, price, speedKmh, consumptionPer100Km, capacity, hide, image }] }`. Sortiert nach Preis, Werte aus `[vehicles.*]`.
- **GET `/vehicles`**: Antwort `{ vehicles: [{ id, condition, isActive, purchasedAt, vehicleType }] }`.
- **GET `/equipment-types`**: Antwort `{ equipmentTypes: [{ id, slug, slot, name, strength, price, image }] }`. `slot` ist `WEAPON` oder `ARMOR`; zuerst kommen die Waffen, jeweils nach Preis sortiert.
- **GET `/equipment`**: Antwort `{ equipment: [{ id, equipped, acquiredAt, equipmentType }] }`.
- **GET `/travel/current`**: siehe Abschnitt „Reisen (T-202)“.

## Clans & Soziales

- **GET `/clans?limit&offset`**: Antwort `{ clans: [{ id, name, tag, description, createdAt, memberCount }], total, limit, offset }`. Aufgelöste Clans sind nicht enthalten.
- **GET `/clans/:id`**: Antwort `{ clan: { id, name, tag, description, treasury, ballot, createdAt, memberCount, members: [{ playerId, name, level, reputation, role, joinedAt }] } }`.
  - `ballot` = `{ id, kind: "ELECTION" | "NO_CONFIDENCE", closesAt }` während einer Abstimmung, sonst `null` (T-309). Details unter `/clans/:id/ballot`.
  - Die Mitglieder sind nach Rang sortiert.
  - `treasury` = `{ cash, bank }` (Clan-Kasse, ADR-018) sehen nur Mitglieder; für alle anderen ist das Feld `null`.
  - Aufgelöste Clans liefern `404 CLAN_NOT_FOUND`.
- **GET `/clan-invites`**: Antwort `{ invites: [{ id, createdAt, clan: { id, name, tag }, invitedBy: { id, name } | null }] }`. Enthält nur die eigenen offenen Einladungen.

### Wahl des Paten und Misstrauensvotum (T-309, F-CLN-08/09)

Nur für Mitglieder; andere bekommen `403 NOT_IN_CLAN`, aufgelöste Clans `404 CLAN_NOT_FOUND`. Die schreibenden Aufrufe laufen über die Idempotenz (`Idempotency-Key`) und die Ratenklasse `clan`.

- **Ablauf:**
  - Eine **Wahl** (`ELECTION`) beginnt, wenn der Pate sein Konto löscht, zurücktritt, ein Misstrauensvotum verliert oder inaktiv ist. Sie dauert `clans.election_duration_ticks` (72 Ticks = 12 h).
  - Wählbar sind Mitglieder ab `election_candidate_min_rank` (CAPO) mit mindestens `election_candidate_min_tenure_ticks` Mitgliedschaft; sonst alle ab SOLDIER, sonst alle. Stimmberechtigt ist, wer beim Beginn mindestens `election_voter_min_rank` (SOLDIER) hat. Beides wird beim Beginn festgeschrieben.
  - Es gewinnt die einfache Mehrheit; bei Gleichstand oder ohne Stimmen der höhere Rang, dann die längere Mitgliedschaft, dann die kleinere ID.
  - **Inaktiv** ist der Pate, wenn der spätere der beiden Zeitpunkte – seine letzte angemeldete Anfrage (auch reines Ansehen) oder sein Amtsbeginn als Pate – vor dem Beginn von Tick (t − `inactive_pate_ticks`) liegt. Ein frisch gewählter Pate hat also eine Schonfrist. Er bleibt bis zum Ergebnis Pate, ist wählbar und gewinnt einen Gleichstand; verliert er, wird er Capo. Je Abwesenheit gibt es höchstens eine Wahl.
  - Während einer Wahl sind Auszahlung, Ausbau, Viertel, Krieg, Rangänderung und Ausschluss gesperrt (`409 CLAN_LOCKED_BY_ELECTION`, sobald es diese Aktionen gibt). Einzahlen und der eigene Austritt bleiben möglich.
  - Ein **Misstrauensvotum** (`NO_CONFIDENCE`) dauert `no_confidence_duration_ticks`. Es ist angenommen mit Ja ≥ ⌈`num`/`den` · n⌉, n = Stimmberechtigte ohne den Paten bei Ende. Dann wird der Pate Capo, und sofort beginnt eine Wahl, in der er nicht wählbar ist.
  - Zwischenstände gibt es nicht; die Stimmenzahlen erscheinen erst nach dem Ende.
- **GET `/clans/:id/ballot`**: Antwort `{ ballot, last }`.
  - `ballot` (offen) = `{ id, kind, trigger, opensTick, closesTick, closesAt, candidates: [{ player: { id, name }, rank, tenureTicks }], eligible, myVote }` oder `null`.
    - `trigger`: `GODFATHER_DELETED | GODFATHER_RESIGNED | GODFATHER_INACTIVE | NO_CONFIDENCE_PASSED | MOTION` (MOTION = beantragtes Misstrauensvotum; `GODFATHER_LEFT` folgt mit dem Austritt).
    - `candidates` ist beim Misstrauensvotum leer. `eligible`: ob ich abstimmen darf. `myVote`: `{ candidateId }` bzw. `{ approve }` oder `null`.
  - `last` (letzte beendete) = bei `ELECTION` `{ id, kind, closedTick, resolution, winner: { id, name }, results: [{ player, votes, droppedOut }] }`, bei `NO_CONFIDENCE` `{ id, kind, closedTick, resolution, eligible, yes, needed, passed }`, oder `null`.
    - `resolution`: `votes` (Mehrheit), `tiebreak` (Gleichstand oder keine Stimmen), `single_member`, `fallback` (alle Kandidaten gegangen).
- **POST `/clans/:id/ballot/vote`**: Body `{ candidateId }` bei einer Wahl oder `{ approve: true | false }` beim Misstrauensvotum. Antwort `{ ballotId, vote }`. Die Stimme kann bis zum Ende geändert werden; es zählt die letzte.
  - `404 BALLOT_NOT_FOUND`: keine offene Abstimmung dieser Art. `403 NOT_ELIGIBLE`: nicht stimmberechtigt. `400 INVALID_CANDIDATE`: kein (verbliebener) Kandidat.
- **POST `/clans/:id/no-confidence`**: ohne Body, ab Rang `no_confidence_min_rank` (CAPO), nicht der Pate selbst. Antwort `{ ballotId, closesTick }`.
  - `403 FORBIDDEN` (Rang oder Pate), `409 CLAN_ELECTION_RUNNING`, `409 BALLOT_ALREADY_OPEN`, `409 NO_CONFIDENCE_COOLDOWN` mit `details.availableAtTick` (Sperrfrist `no_confidence_cooldown_ticks` ab Beginn des letzten beendeten Votums; ein durch eine Wahl abgebrochenes zählt nicht), `409 NO_ELIGIBLE_VOTERS`.
- **POST `/clans/:id/resign`**: ohne Body, nur der Pate. Er wird Capo, die Wahl beginnt. Antwort `{ status: "opened", ballotId }`. `403 FORBIDDEN`, `409 LAST_MEMBER` (einziges Mitglied).
- **Benachrichtigungen** `CLAN_BALLOT` an alle Mitglieder mit `data.link = "/clan"` und `data: { clanId, ballotId, kind, event: "started" | "ended", closesTick | winnerId | passed }`.
- **GET `/rankings?type=wealth|reputation|level|clans&limit&offset`**: Antwort `{ type, total, limit, offset, entries, me, updatedAt }` (T-304).
  - Bei Spieler-Rankings sieht ein Eintrag so aus: `{ rank, player: { id, name, level, clanTag }, value }`.
  - Beim Typ `clans` sieht ein Eintrag so aus: `{ rank, clan: { id, name, tag, memberCount }, value }`.
  - `value` ist immer ein String (Cent bei `wealth` und `clans`). Gelöschte Spieler und aufgelöste Clans werden nicht gelistet.
  - **wealth = Nettovermögen nach F-GLB-03** (TD-034): Bargeld + Bankkonto + Sachwerte (Kaufpreise von Fahrzeugen, Waffen, Rüstung) + Waren mit ihrer aktuellen Menge (nach Verderb) zum Basispreis + ⌊Pro-Kopf-Anteil der Clan-Kasse⌋ − offene Kredithai-Restschuld. **`value` kann negativ sein** (z. B. `"-195000"` bei offenem Kredit).
  - clans = Clan-Kasse (cash + bank) + Bargeld und Bankkonto aller Mitglieder. Das ist eine vorläufige Definition, bis Agent 2 festlegt, wie Clans bewertet werden.
  - Reihenfolge: `value` absteigend, bei Gleichstand Name aufsteigend, dann id (bei `level` vorher die Erfahrung). Damit ist sie stabil über Seiten hinweg.
  - `me: { rank, value } | null`: der eigene Platz des Spielers, bei `type=clans` der des eigenen Clans. `null`, wenn er nicht gelistet ist (z. B. ohne Clan). Er hängt nicht von `limit`/`offset` ab.
  - `updatedAt`: Beginn des Takts, zu dem die Liste berechnet wurde (ISO). Jede Liste wird höchstens einmal je Takt berechnet (T-804); `me` stammt aus derselben Liste. Wer erst in diesem Takt hinzukam, steht ab dem nächsten Takt in der Liste (bis dahin `me: null`).
- **GET `/notifications?unreadOnly=true|false&limit&offset`**: Antwort `{ items: [{ id, type, title, body, data, readAt, createdAt }], total, unreadCount, limit, offset }`.
- **POST `/notifications/:id/read`**: Antwort `{ notification }`. Mehrfaches Aufrufen schadet nicht. Bei fremden IDs kommt `404 NOTIFICATION_NOT_FOUND`.
- **POST `/notifications/read-all`**: Antwort `{ updated }`.
- **Typen** (TD-027), jeweils mit `data.link = "/reisen"`:
  - `TRAVEL_CONTROL`, sobald eine Kontrolle erreicht ist. `data`: `{ travelId, toCitySlug, controlTick, decideUntilTick }`.
  - `TRAVEL_ARRIVED` bei der Ankunft. `data`: `{ travelId, toCitySlug, arrivedTick, outcome, bribePaid, confiscated }`.
    - `outcome` ist `null` ohne Kontrolle, sonst wie `control.outcome`.
    - `bribePaid` ist immer ein Cent-String, `"0"` ohne Bestechung (nie `null`).
    - `confiscated` ist `{ cash, goods }` oder `null`; Format wie bei `POST /travel/control`.
- **GET `/ticker?limit`**: Antwort `{ events: [{ id, type, message, data, createdAt }] }`. Standard sind 50 Einträge, höchstens 100. Die neuesten kommen zuerst.
  - Typ `CALENDAR_EVENT_STARTED` (T-131): einmal pro Großevent am ersten Tick seines ersten Tages, z. B. `message: "Oktoberfest in München hat begonnen."`. `data`: `{ key, city, from, to }` (`city` ist der Slug, Daten wie bei `/calendar-events`). `createdAt` ist der Beginn dieses Ticks.

## Handel (T-106)

Regeln: `docs/game-design/trade.md` (F-TRD-01…06, Ablauf §5). Gehandelt wird nur in der Stadt, in der der Spieler steht (`currentCity`), und nicht während einer Reise. Die Wahl der Startstadt folgt mit einer späteren Aufgabe.

### GET `/cities/:slug/market/quote?commodityId&side=BUY|SELL&quantity?`

Exakte Vorschau mit demselben Marktzustand und denselben Funktionen wie die Order (trade.md §6).

```json
{
  "side": "BUY",
  "quantity": 12,
  "total": "12345",
  "payment": { "cash": "10000", "bank": "2345" },
  "loanRepayment": null,
  "unitPrice": "1028",
  "maxQuantity": 30,
  "limitedBy": "CAPACITY",
  "spread": 0.1,
  "stock": 10656
}
```

- **`total`** ist der Preis für `quantity` in Cent: beim Kauf die Kosten, beim Verkauf der Erlös. Ohne `quantity` oder bei einer zu großen Kaufmenge ist `total` gleich `null`.
- **`payment`** (additiv seit dem Fix nach #55): Aufteilung der Kaufkosten wie bei der Order – zuerst Bargeld (`cash`), den Rest vom Bankkonto (`bank`). `null` beim Verkauf, ohne `total` oder wenn Bargeld plus Bankkonto nicht reichen.
- **`loanRepayment`** (additiv): beim Verkauf der Teil des Erlöses, der an den Kredithai geht (F-ML-10), Cent-String; `"0"` ohne offenen Kredit. `null` beim Kauf oder ohne `total`. Die Order bucht genau diesen Betrag (sofern sich der Markt nicht bewegt).
- **`unitPrice`** = `total / quantity`, nur zur Anzeige.
- **`maxQuantity`** ist die größte mögliche Menge. `limitedBy` nennt, was sie begrenzt:
  - `STOCK`: höchstens 90 % des Marktbestands je Order
  - `CAPACITY`: Laderaum
  - `CASH`: Bargeld plus Bankkonto
  - `OWNED`: beim Verkauf der eigene Bestand
  - Bei Gleichstand gewinnt `STOCK` vor `CAPACITY` vor `CASH`.
- **`spread`** enthält bereits den Bonus des Handel-Levels.

### POST `/trade`

Body `{ "cityId", "commodityId", "side": "BUY" | "SELL", "quantity", "expectedTotal"? }`. `expectedTotal` ist ein Cent-String aus der Vorschau. Weicht der Preis um mehr als `trade.slippage_tolerance` (2 %) zu Ungunsten des Spielers ab, wird die Order abgelehnt.

`Idempotency-Key` wird empfohlen. Antwort `200`:

```json
{ "transaction": { "id", "cityId", "commodityId", "side", "quantity", "unitPrice", "total", "createdAt" },
  "loanRepayment": "0", "player": { … wie GET /players/me … }, "inventory": { … wie GET /inventory … } }
```

**Geld:**

- Ein Kauf bezahlt zuerst mit Bargeld, den Rest vom Bankkonto.
- Ein Verkauf bringt immer Bargeld. Bei offenem Kredithai-Kredit geht `loanRepayment` direkt an ihn ab.

**Verderb (F-TRD-04):** Bestände verderben über die Zeit.

- `GET /inventory` zeigt die aktuelle Menge.
- Ein Verkauf nimmt die ältesten Stapel zuerst.

| Fehler                      | Bedeutung                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| `409 NOT_IN_CITY`           | nicht in dieser Stadt                                                         |
| `409 PLAYER_BUSY`           | unterwegs oder beschäftigt                                                    |
| `404 MARKET_NOT_FOUND`      | die Ware wird hier nicht gehandelt                                            |
| `422 ORDER_TOO_LARGE`       | mehr als 90 % des Bestands; `details.maxOrder`                                |
| `422 INSUFFICIENT_CAPACITY` | Laderaum reicht nicht                                                         |
| `422 INSUFFICIENT_FUNDS`    | Bargeld plus Bank reichen nicht                                               |
| `422 INSUFFICIENT_STOCK`    | beim Verkauf mehr als vorhanden; `details.owned`                              |
| `409 PRICE_CHANGED`         | Preis außerhalb der Slippage-Toleranz; `details.total` ist der aktuelle Preis |

## Geldwäsche und Kredithai (T-121, ADR-023)

Regeln: `docs/game-design/money-laundering.md` (F-ML-05/07/08/10). Geld wie überall als Cent-String. Die Stufe W2 (eigene Betriebe) folgt mit den Immobilien.

### GET `/laundering`

```json
{ "day": 12, "nextDayAt": "2026-12-02T00:00:00.000Z", "cash": "250000", "bank": "90000",
  "finanzen": { "xp": 1500, "level": 3, "xpForNextLevel": 1600 },
  "tiers": [ { "key": "gambling", "tier": 0, "name": "Spielhölle …", "minLevel": 0, "unlocked": true,
               "rate": null, "rateMin": 0.7, "rateMax": 1, "minAmount": "0",
               "dailyCap": "500000", "usedToday": "150000", "remainingToday": "350000" }, … ] }
```

- **Reihenfolge der Stufen:** `gambling`, `strawman`, `shell`, `foundation`.
- **`day`** ist der Spieltag ⌊tick / ticks_per_day⌋. Die Tageslimits gelten je Spieltag, nicht je Kalendertag.
- **`nextDayAt`** ist der Beginn des nächsten Spieltags (ISO). Dann erneuern sich die Tageslimits; gedacht für einen Countdown.
- **`finanzen.xpForNextLevel`** ist die XP-Schwelle des nächsten Finanzen-Levels (F-PRF-01), `null` auf dem Höchstlevel.
- **Kurs:** Bei W0 (`gambling`) wird er je Vorgang gewürfelt, deshalb kommen nur `rateMin` und `rateMax`. Die anderen Stufen haben einen festen `rate`.

### POST `/laundering`

Body `{ "tier": "gambling" | "strawman" | "shell" | "foundation", "amount": "150000" }` (positiver Cent-String).

Antwort `200`:

```json
{
  "tier": "gambling",
  "requested": "150000",
  "accepted": "150000",
  "rate": 0.990707,
  "credit": "148606",
  "cash": "50000",
  "bank": "148606",
  "usedToday": "150000",
  "remainingToday": "50000",
  "finanzen": { "xp": 15, "level": 0, "xpGained": 15, "levelUp": false }
}
```

- **`accepted`** ist der angenommene Betrag x′. Er kann wegen des Tageslimits kleiner sein als `amount` und wird vom Bargeld abgebucht.
- **`credit`** = ⌊x′ · rate⌋ geht aufs Bankkonto.
- **Glücksspiel:** Den Kurs gibt es erst nach dem Einsatz (F-ML-07).

| Fehler                   | Bedeutung                                                      |
| ------------------------ | -------------------------------------------------------------- |
| `403 TIER_LOCKED`        | Finanzen-Level unter `minLevel`                                |
| `422 BELOW_MIN_AMOUNT`   | unter dem Mindestbetrag der Stufe (W3/W4)                      |
| `422 DAILY_CAP_REACHED`  | Tageslimit der Stufe ausgeschöpft                              |
| `422 INSUFFICIENT_FUNDS` | weniger Bargeld als der angenommene Betrag                     |
| `409 PLAYER_BUSY`        | Waschen nur außerhalb einer Reise (von Agent 2 bestätigt, #52) |
| `400 VALIDATION_ERROR`   | ungültiger Body                                                |

### GET `/loan-shark`

```json
{
  "name": "Onkel Kredit-Klaus",
  "amount": "100000",
  "repayTotal": "100000",
  "repaymentRate": 0.5,
  "eligible": false,
  "conditions": {
    "vehicles": { "current": 1, "max": 1, "ok": true },
    "weapons": { "current": 0, "max": 0, "ok": true },
    "assets": { "current": "25000", "maxExclusive": "20000", "ok": false },
    "noOpenLoan": { "ok": true },
    "inCity": { "ok": true }
  },
  "openLoan": null
}
```

`inCity` (additiv, T-201): Der Kredithai leiht nur in einer Stadt, nicht auf Reise und nicht während einer offenen Kontrolle. `eligible` ist nur `true`, wenn alle Bedingungen `ok` sind.

`openLoan` ist `{ principal, repayTotal, outstanding, openedTick }`, solange ein Kredit offen ist. Getilgt wird automatisch: Jeder Verkaufserlös geht zu ⌈repaymentRate · Erlös⌉ an den Kredithai, bis der Rest 0 ist. Das kommt mit den Handels-Endpunkten (T-106).

### POST `/loan-shark`

Kein Body. Antwort `201 { loan: { principal, repayTotal, outstanding, openedTick }, cash }`: Der Kredit wird als **Bargeld** ausgezahlt.

Fehler:

- `409 LOAN_NOT_ELIGIBLE`: Bedingungen nicht erfüllt, siehe `conditions`.
- `409 LOAN_ALREADY_OPEN`: Es gibt schon einen offenen Kredit.
- `409 PLAYER_BUSY`: Der Spieler ist auf Reise, auch bei offener Kontrolle (User-Entscheidung T-201, `money-laundering.md`).

## Reisen (T-202, travel.md)

Regeln: `docs/game-design/travel.md` (F-TRV-01…06), Entscheidungen in `backend/docs/TECHNICAL_DECISIONS.md` TD-026. Alle Zeiten laufen in Ticks; `…At`-Felder sind die passenden Zeitpunkte der Weltuhr. Fällige Schritte (Kontroll-Timeout, Ankunft) werden im Tick-Job **und** vor jeder Anfrage des Spielers aufgelöst. Der Client sieht also immer den aktuellen Stand.

### GET `/travel/quote?to=<slug>`

Vorschau von der aktuellen Stadt zum Ziel, je Modus (`TRAIN` immer, `VEHICLE` nur mit aktivem Fahrzeug):

```json
{
  "from": { "id": "…", "slug": "berlin", "name": "Pleitenberg" },
  "to": { "id": "…", "slug": "hamburg", "name": "Schmuddelhafen" },
  "distanceKm": 289,
  "nextTickAt": "2026-12-10T12:10:00.000Z",
  "options": [
    {
      "mode": "TRAIN",
      "vehicle": null,
      "ticks": 15,
      "durationSeconds": 9000,
      "cost": "4335",
      "affordable": true,
      "capacity": 60,
      "used": 40,
      "fits": true,
      "control": { "segments": 3, "perSegment": 0.0123, "trip": 0.0364 }
    }
  ]
}
```

- `cost`: Bahnticket (F-TRV-03) bzw. Treibstoff ab der Startstadt (F-TRV-02), Cent-String. `affordable` = Bargeld + Bank reichen.
- `capacity`/`used`/`fits`: Laderaum in Volumeneinheiten. Mit der Bahn zählt nur der Rucksack.
- `control`: Wahrscheinlichkeit einer Kontrolle je Segment und für die ganze Reise (F-TRV-04). Darin stecken Ladung, Heat in der Startstadt, Versteck des Fahrzeugs und Schmuggel-Level. Ohne Ladung findet keine Kontrolle statt (F-TRV-05), auch wenn hier eine Wahrscheinlichkeit steht.
- Fehler: `404 CITY_NOT_FOUND`, `404 NO_ROUTE` (keine Straßenverbindung, z. B. Weltraum oder dieselbe Stadt), `409 NOT_IN_CITY`.

### POST `/travel`

Body `{ "toCitySlug": "hamburg", "mode": "TRAIN" | "VEHICLE" }`, optional Header `Idempotency-Key`. Antwort `201 { travel }` (Form wie bei `GET /travel/current`).

- Bezahlt wird sofort, **erst aus Bargeld, dann von der Bank** (Buchungen `TRAVEL_TICKET` bzw. `TRAVEL_FUEL`, `refId` = Reise).
- Danach ist der Spieler `TRAVELING` ohne `currentCity`. Handel, Wäsche und eine weitere Abfahrt liefern `409 PLAYER_BUSY`.
- Fehler: `409 PLAYER_BUSY`, `409 NOT_IN_CITY`, `409 NO_ACTIVE_VEHICLE`, `404 CITY_NOT_FOUND`, `404 NO_ROUTE`, `422 CARGO_TOO_LARGE` (`details: { capacity, used }`), `422 INSUFFICIENT_FUNDS`.

### GET `/travel/current`

`{ travel: null }` ohne laufende Reise, sonst:

```json
{
  "travel": {
    "id": "…",
    "status": "IN_PROGRESS",
    "mode": "VEHICLE",
    "distanceKm": 289,
    "cost": "3208",
    "departTick": 100,
    "arriveTick": 118,
    "departedAt": "…",
    "arrivesAt": "…",
    "waitingForControl": true,
    "fromCity": { "id": "…", "slug": "berlin", "name": "Pleitenberg" },
    "toCity": { "id": "…", "slug": "hamburg", "name": "Schmuddelhafen" },
    "vehicle": { "id": "…", "vehicleType": { "slug": "kleinwagen", "…": "…" } },
    "control": {
      "tick": 106,
      "decideUntilTick": 109,
      "decideUntil": "…",
      "outcome": null,
      "cargoBaseValue": "1600000",
      "carriedCash": "500000",
      "bribeCost": "1300000",
      "bribeChance": 0.3475,
      "bribePossible": false
    }
  }
}
```

- `control` ist `null`, solange keine Kontrolle stattgefunden hat. Ob und wann eine Kontrolle kommt, bleibt bis dahin geheim.
- Bei einer **offenen** Kontrolle (`outcome: null`, `waitingForControl: true`) zeigt `control` das Angebot nach F-TRV-06. Der Spieler entscheidet bis vor `decideUntilTick`. Danach gilt Kooperieren (`TIMED_OUT`).
- Ist eine Kontrolle offen, wartet die Ankunft auf die Entscheidung. `arriveTick`/`arrivesAt` sind dann der geplante Zeitpunkt.
- `outcome`: `BRIBED`, `BRIBE_FAILED`, `COOPERATED`, `TIMED_OUT` oder `NOTHING_FOUND` (Ladung unterwegs ganz verdorben, keine Folgen).
- Nach der Ankunft ist die Reise nicht mehr „current“ (`{ travel: null }`); der Spieler steht in der Zielstadt.

### POST `/travel/control`

Body `{ "decision": "BRIBE" | "COOPERATE" }`, optional Header `Idempotency-Key`. Antwort `200 { control: { outcome, bribePaid, confiscated: { cash, goods } | null }, travel }`.

- `bribePaid` ist immer ein Cent-String, `"0"` ohne Bestechung (nie `null` oder fehlend).
- `confiscated` ist `null`, wenn nichts beschlagnahmt wurde (`BRIBED`, `NOTHING_FOUND`). Bei `BRIBE_FAILED`, `COOPERATED` und `TIMED_OUT` gilt `{ cash, goods }`:
  - `cash` ist ein Cent-String;
  - `goods` ist ein Objekt Warenschlüssel → Menge, z. B. `{ "heroin": 15 }`, kein Array.

- `BRIBE` zahlt die Kosten aus dem **mitgeführten Bargeld**.
  - Gelingt die Bestechung, bleiben Ladung und Restgeld.
  - Misslingt sie, sind die Kosten weg, und der Rest wird beschlagnahmt.
- `COOPERATE`: Alle Waren und das gesamte Bargeld werden beschlagnahmt. Das Bankkonto bleibt unberührt.
- Bei jeder Beschlagnahme steigt die Heat in der Zielstadt um `travel.heat_on_bust`.
- Ist die Ankunft schon fällig, kommt der Spieler mit derselben Anfrage an (`travel.status = "ARRIVED"`).
- Fehler: `409 NO_OPEN_CONTROL` (keine Kontrolle offen, zu früh oder schon entschieden), `409 BRIBE_NOT_POSSIBLE`.

## Nur Entwicklung (TD-028)

Diese Endpunkte gibt es nur mit `DEV_TOOLS=on`. Produktion startet damit nicht. Ohne den Schalter antworten sie mit `404`.

### POST `/dev/ticks`

Body `{ "count": 1…100 }`. Antwort `{ processed: [ticks], tick }`.

- Der Zeitraffer verarbeitet sofort die nächsten Ticks, mit demselben Code wie der Tick-Job: Märkte, Reisen, Kontrollen, Benachrichtigungen.
- Danach liegen `…At`-Zeitpunkte (z. B. `arrivesAt`) in der Zukunft der Wanduhr.
- `GET /world/clock` zeigt in `tick` weiter den Uhr-Tick; der vorgespulte Stand steht in `lastProcessedTick`. Ein Countdown im Dev-Modus lädt nach dem Aufruf einfach neu.
- Der Tick-Job wartet, bis die Wanduhr aufgeholt hat.
- Eine vorgespulte Dev-Datenbank lässt sich nicht zurückdrehen. Zum Neuanfang dient eine neue Datenbank.

## Türsteher-Kontrolle (T-806, F-FAIR-07) – geplant, noch nicht gebaut

Von Agent 1 freigegeben (2026-12-24). Gebaut wird erst, wenn T-802 (b) die Schwellen der Verdachtsstufen liefert (T-805). Entscheidungen: TD-036.

- **Auslöser:** Hat ein Konto Verdachtsstufe 2 (F-FAIR-06) und eine offene Kontrolle, antwortet jeder **schreibende** Spielzug mit `428 CHECKPOINT_REQUIRED` und `details: { checkpointId, expiresAt }`.
  - Der Spielzug hat keine Wirkung; ein `Idempotency-Key` bleibt wiederverwendbar.
  - Abfragen (GET, auch Kurs-Vorschauen) werden nicht blockiert, die bremst die Ratenbegrenzung. Laufende Reisen, Produktion und der Tick laufen weiter.
  - `GET /players/me` trägt `checkpoint: { id, expiresAt } | null`. Damit kann das UI den Dialog auch ohne fehlgeschlagenen Spielzug zeigen.
  - Häufigkeit: höchstens einmal je 6 Stunden und dreimal pro Kalendertag (Europe/Berlin).
- **GET `/checkpoint`** → `{ id, prompt, cards: [{ id, imageUrl }], textOptions: [{ id, label }], expiresAt }`. Ohne offene Kontrolle: `404 CHECKPOINT_NOT_FOUND`.
  - `prompt` nennt eine Kategorie, z. B. „Zeig mir alle Fahrzeuge“. `cards` sind 6 Bildkarten aus den Spielgrafiken.
  - `imageUrl` ist ein Einmal-Pfad `/checkpoint/:id/cards/:token`. Das Bild ist serverseitig gedreht und eingefärbt; Pfad, Größe und Inhalt verraten den Gegenstand nicht.
  - Die Karten haben **keinen Alt-Text**, sonst wäre die Bildaufgabe über den Alt-Text lösbar.
  - `textOptions` ist dieselbe Aufgabe als **Checkbox-Liste mit Mehrfachauswahl**, gleichwertig zur Kartenaufgabe.
  - **Pflicht für das UI:** Die Textvariante wird jederzeit prominent angeboten (Tastatur und Screenreader). Ein Wechsel zwischen den Varianten ist ohne Nachteil möglich.
- **POST `/checkpoint/:id`** mit genau einem von `{ cardIds: string[] }` oder `{ optionIds: string[] }`.
  - Richtig, also genau die gesuchte Menge: `{ ok: true }`. Danach sind die Spielzüge wieder frei.
  - Falsch: `{ ok: false, retryAt }`. Ein neuer Versuch mit neuer Aufgabe ist nach 1 Minute möglich, ohne Verlust.
  - Zu früh erneut: `409 CHECKPOINT_RETRY_LATER` mit Header `Retry-After` (Sekunden) und `details.retryAt`. Das ist dieselbe Countdown-Logik wie bei `429`.
  - Abgelaufen: `410 CHECKPOINT_EXPIRED`. Der nächste schreibende Spielzug legt eine neue Kontrolle an.
- **Ratenbegrenzung:** eigene Aktionsart `checkpoint` mit wenigen Versuchen pro Minute je Konto.
- Antwortzeit und Fehlermuster fließen als Signal in T-805 ein (Rohdaten höchstens 7 Tage).

## Noch nicht implementiert

Diese Endpunkte warten auf die Regeln des Game Designers. Das Frontend simuliert sie bis dahin (Entwurf: `docs/frontend/API-CONTRACT.md`).

- `POST /vehicles`, `/vehicles/:id/activate`, `/vehicles/:id/sell`
- `POST /equipment`
- `POST /clans`, `/clans/:id/invites`, `/clans/:id/leave`
- `POST /clan-invites/:id/accept|decline`

Dauer und Kosten je Verbindung liefert `GET /travel/quote` (T-202); an `GET /cities/:slug` kommen sie nicht.
