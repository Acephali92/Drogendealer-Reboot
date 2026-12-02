# Backend-Tests

> Verantwortlich: Agent 3. Stand: 2026-11-15 (Datenmodell v2). Insgesamt 338 Testfälle, alle grün: 93 Integrationstests und 245 Unit-Tests der Domain-Schicht. Gezählt sind Testfälle, also bei `it.each` jede Zeile einzeln.

## 1. Testarten

| Art          | Ordner           | Datenbank | Befehl                                                                       | Zweck                                                                                         |
| ------------ | ---------------- | --------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Domain-Unit  | `test/domain/`   | nein      | `npm run test:unit`                                                          | reine Regeln: Determinismus, Rundung, Grenzfälle                                              |
| Integration  | `test/*.test.ts` | Test-DB   | `npm test` (alle)                                                            | Endpunkte über `app.inject`: Auth, Validierung, Datenbank-Constraints, Trigger, Transaktionen |
| Statisch     | –                | –         | `npm run lint`, `npm run typecheck`, `npm run format:check`                  | Architekturregeln (Domain-Importsperre), Typen, Formatierung                                  |
| Schema-Drift | –                | Shadow-DB | siehe [DATA_MODELS §5](DATA_MODELS.md#5-migrationen-erstellen-arbeitsablauf) | `schema.prisma` und Migrationen passen zusammen                                               |

Die CI (`.github/workflows/backend.yml`) führt alles in dieser Reihenfolge aus: Format → Lint → Typecheck → Migrationen → Drift → Tests → Build.

## 2. Test-Datenbank

- `TEST_DATABASE_URL` muss sich von `DATABASE_URL` unterscheiden. Sonst bricht `test/global-setup.ts` ab.
- `global-setup.ts` führt einmal pro Lauf `prisma migrate deploy` aus. Das ist nicht destruktiv.
- Jede Testdatei leert vor jedem Test alle Tabellen mit `truncateAll()` aus `test/helpers.ts`. Dabei bleibt `_prisma_migrations` erhalten, und `TRUNCATE` umgeht den Schreibschutz der Journale bewusst.
- Die Testdateien laufen nacheinander (`fileParallelism: false`), weil sie sich eine Datenbank teilen.

## 3. Hilfsmittel

| Datei              | Inhalt                                                                                                                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/helpers.ts`  | `createTestApp(overrides)` (App mit Test-ENV), `truncateAll`, `register`, `validUser`                                                                                                                                                                           |
| `test/fixtures.ts` | Factories: `createUser`, `createCity`/`createCommodity`/`createVehicleType`/`createEquipmentType` (Upsert **echter Schlüssel** aus `parameters.toml`), `setMarket`, `addLot` (Los + Warenbewegung), `createClan`, `auth()`, `TEST_PASSWORD`. **Nur für Tests.** |

## 4. Bestand nach Datei

| Datei                       | Tests | Schwerpunkte                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.test.ts`              | 22    | Registrierung inkl. Altersbestätigung und **Startkapital als Journalbuchung**, Login, Refresh-Rotation, Erkennung wiederverwendeter Tokens, Logout, 404, Rate-Limit                                                                                                                                                                                                                                                                                                                                                                           |
| `social.test.ts`            | 35    | 401 auf allen geschützten Routen, Profil, Online-Liste, Kontobuch, Clans, Ranglisten, Benachrichtigungen, Ticker                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `world.test.ts`             | 9     | Städte, Verbindungen und Markt mit Werten aus `parameters.toml`, `referencePrice` gegen EX-ECO-01, Float-Bestand, Inventar in Volumeneinheiten (Rucksack + Fahrzeug), Katalog Fahrzeuge/Ausrüstung, Reise                                                                                                                                                                                                                                                                                                                                     |
| `world-clock.test.ts`       | 14    | Konfiguration (Pflicht in Produktion, Dev-Defaults), Weltschutz bei abweichendem Epoch oder Seed, `ParameterSet`, Märkte anlegen (idempotent), `processTick` idempotent und parallel nur einmal, **bit-genau gleich dem reinen `marketTick`** über 200 Ticks inkl. `EVENT`/`TICK`-Journal, `currentTick`, FK und Schutz von `WorldTick`, exakte Floats, Aufholen, Scheduler, `GET /world/clock`                                                                                                                                               |
| `laundering.test.ts`        | 13    | **Raw-SQL-Schreibwege fail-closed** (Waschjournal, Ereignisse, Marktzustand ohne Journalkontext abgelehnt); `GET`/`POST /laundering`: Freischaltung je Finanzen-Level, Mindestbetrag, Tageslimit je Spieltag, Glücksspiel deterministisch, beide Buchungen und Eintrag als eine Aktion, XP; Ablehnungen ohne Buchung; **Idempotency-Key** (parallel, Wiederholung, anderer Inhalt); DB-CHECKs Kurs ≤ 1; Kredithai (Bedingungen, Tilgung bis REPAID, L-2, Verfall bei Löschung); Kontrolle (Beschlagnahme, Bestechung, Heat); „Papers“ im Tick |
| `journals.test.ts`          | 12    | Marktjournal **fail-closed** (ohne Ursache oder Journalkontext abgelehnt), Version lückenlos, `detail`-Pflichtschlüssel je Ursache, `TRADE` braucht `refId`; Journalkopf (Tick, `correlationId`, Akteur, `seq`) bei Registrierung und Buchung, Buchung ohne Kontext abgelehnt; append-only inkl. TRUNCATE-Schutz; Restrict; Löschstatus-CHECK; `bookMoney` mit Überziehungsschutz und M-1                                                                                                                                                     |
| `account.test.ts`           | 6     | Export v2 ohne Hashes; Löschung nach ADR-017: Pseudonym, Vermögen per Journal ausgebucht, **Konsistenztest Σ Journal = Projektion**, Ranglisten ohne gelöschte Spieler, Clan-Auflösung mit Kassenbuchung; eine `correlationId` je Löschung, Akteur PLAYER; Export v3 mit Journalkopf                                                                                                                                                                                                                                                          |
| `password.test.ts`          | 4     | argon2id, Token-Hash, `serialize`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `domain/rng.test.ts`        | 154   | F-GLB-01 bitgenau und F-GLB-02 innerhalb von 4 ULP gegen 72 Referenzwerte aus `verify.py`, EX-GLB-01, Strom-API, Grenzen                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `domain/sha256.test.ts`     | 10    | FIPS-180-4-Testvektoren, Abgleich mit `node:crypto`, UTF-8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `domain/parameters.test.ts` | 55    | echte `parameters.toml` gültig, Parser-Konformität zu Python `tomllib`, 15 Negativfälle mit genauem Pfad, Fail-fast; Waschkurse in (0, 1], Mindestbetrag ≤ Tageslimit, eindeutige Stufen (T-121)                                                                                                                                                                                                                                                                                                                                              |
| `parameters.test.ts`        | 4     | Start mit echten Parametern, `hp_max` für neue Spieler, Startabbruch bei fehlender oder fehlerhafter Datei                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `catalog.test.ts`           | 2     | Katalog-Sync legt alle Schlüssel an (idempotent), unbekannte Schlüssel oder falscher Slot brechen den Start ab                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `images.test.ts`            | 4     | `image` in Markt, Übersicht, Inventar, Fahrzeugen, Reise, Ausrüstung je Slot; `GET /images`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `domain/economy.test.ts`    | 102   | F-ECO-01…09 gegen EX-ECO-01…06 und ungerundet für **alle 87 Märkte** (Bestände, Preise mit Rauschen und Ereignissen, Schock), `pickEvent` an den Intervallgrenzen, Reihenfolge der `[events]` wie in der Datei, `marketTick` über 3 000 Ticks für drei Märkte gegen `verify.py`                                                                                                                                                                                                                                                               |
| `domain/trade.test.ts`      | 104   | F-TRD-01…06 gegen EX-TRD-01…06, Kauf und Verkauf **centgenau** für alle Märkte, Mengen und Handelslevel, auch während eines Ereignisses (`ev_d`), `priceIntegral` über alle drei Clamp-Bereiche, Ordergrenzen, Aufteilen einer Order wird nie billiger, Ereignis im Handelspreis                                                                                                                                                                                                                                                              |
| `domain/laundering.test.ts` | 12    | F-ML-04/05/07/08/09/10, F-TRV-06, F-PRF-01/02 gegen EX-ML-03/05/06/07/08, EX-TRV-03, EX-PRF-01/02 und ungerundete Raster (Glücksspiel, Festkurse, Kredithai, Kontrolle, Level), centgenau                                                                                                                                                                                                                                                                                                                                                     |
| `domain/images.test.ts`     | 4     | `imageFor` inkl. Prototyp-Schlüssel, Fallbacks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `domain/money.test.ts`      | 24    | Rundung bei negativen Werten, Rundungsrichtung, **Aufteilen eines Handels erzeugt kein Geld**, Faktor-Grenzen, Parsing und `ceilCt`/`floorCt`/`roundHalfUp` mit Toleranz 10⁻⁹ wie `verify.py`                                                                                                                                                                                                                                                                                                                                                 |
| `domain/time.test.ts`       | 7     | Tick-Grenzen, ungültige Eingaben, Aufholen verpasster Ticks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## 5. Golden Vectors aus `verify.py`

`docs/game-design/tools/verify.py` (Agent 2) ist die Referenzimplementierung aller Formeln. `backend/scripts/export-golden-vectors.py` importiert sie nur lesend und schreibt `test/golden/golden-vectors.json`. Die Datei enthält:

- alle EX-Beispielwerte,
- das `tomllib`-Parse-Ergebnis von `parameters.toml`,
- 72 exakte Zufallswerte,
- `formulas` (T-103): **ungerundete** Werte der Wirtschafts- und Handelsformeln für jeden Markt und ein Raster von Eingaben, dazu drei Markt-Verläufe über 3 000 Ticks (economy.md §5, gleiche Schritte wie `inv_monte_carlo` in `verify.py`),
- Hashes der beiden Quelldateien.

```bash
python3 -I backend/scripts/export-golden-vectors.py
```

Den Prüfmodus mit `--check` führt die CI aus. Ändert Agent 2 `parameters.toml` oder `verify.py`, schlagen der CI-Schritt und `test/domain/parameters.test.ts` fehl, bis die Datei neu erzeugt und eingecheckt ist. Die Datei ist von Prettier ausgenommen, sonst würde der Byte-Vergleich scheitern.

Jede neue Domain-Formel wird gegen die passenden EX-Werte getestet und, wo möglich, gegen ungerundete Werte aus `formulas`. Toleranzen:

- Geldbeträge in Cent: **exakt**.
- Floats: relativ 10⁻¹².
- Markt-Verläufe: relativ 10⁻⁹. `normal` weicht um bis zu 1 ULP von Python ab (TD-013), und das summiert sich über die AR(1)-Kette. Ereignisse und Restdauern müssen exakt übereinstimmen.

## 6. Pflicht-Testfälle für neue Funktionen

Jede Spielaktion, die Geld, Waren oder Zustand verändert, braucht mindestens diese Tests:

1. **Erfolgsfall** mit Prüfung **aller** betroffenen Projektionen und Journale.
2. **Ungültige Eingaben:** negative Mengen, Kommazahlen, fehlende Felder, fremde IDs → 400/404.
3. **Regelverletzung:** zu wenig Geld, falsche Stadt, Kapazität überschritten, falscher Status → definierter Fehlercode, **keine** Änderung in der DB.
4. **Doppelte Ausführung:** gleicher Idempotenz-Schlüssel → gleiche Antwort, keine zweite Buchung (sobald `CommandLog` existiert).
5. **Nebenläufigkeit:** zwei parallele Anfragen auf denselben Bestand → kein Doppelverkauf, kein negativer Bestand (Exploit X11 bzw. E-07 im Katalog von Agent 6).
6. **Rollback:** Fehler mitten in der Transaktion → keine Teil-Buchung.
7. **Konsistenz:** Summe der Journalbuchungen = Projektion (Geld, Inventar). Das gilt auch nach einer Kontolöschung (Anforderung Agent 1).
8. **Domain-Regeln:** Golden Vectors von Agent 2 (`verify.py`), sobald verfügbar.

## 7. Konventionen

- Keine realen Orts-, Marken- oder Personennamen in Testdaten (ADR-013).
- Domain-Tests dürfen keine Datenbank verwenden, sonst laufen sie nicht in `test:unit`.
- Die Golden Values des RNG (`rng.test.ts`) werden **nie** einfach aktualisiert. Eine Änderung verändert alle Replays und Simulationsergebnisse und braucht deshalb die Abstimmung mit Agent 6.
- Assertions dürfen nicht von zufälliger Reihenfolge abhängen. Bei Listen ohne festgelegte Sortierung ein Element per Schlüssel suchen.
