# Datenmodelle – technische Umsetzung

> Verantwortlich: Agent 3 (ADR-022, auch für das Fachmodell). Fachmodell, Invarianten und Löschregeln: [`docs/database/DATA_MODEL.md`](../../docs/database/DATA_MODEL.md). Dieses Dokument beschreibt, wie es im Code umgesetzt ist: Tabellen, Constraints, Trigger, handgeschriebenes SQL und Migrationsregeln.
> Quelle der Wahrheit: [`prisma/schema.prisma`](../prisma/schema.prisma) und [`prisma/migrations/`](../prisma/migrations/).

## 1. Konventionen

| Thema          | Regel                                                                                                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IDs            | `cuid()`-Strings, im Prisma-Client erzeugt. Ausnahmen: Zeilen aus Triggern verwenden `gen_random_uuid()::text`; Märkte aus `initMarkets()` haben UUIDs                                                                  |
| Geld           | `BigInt` in **ganzzahligen Cent** (ADR-019), im JSON als String                                                                                                                                                         |
| Zeit           | `TIMESTAMP(3)` in UTC, für Dauer-Aktionen Endzeitpunkte (`arrivesAt`, `statusUntil`); Spielzeit in Ticks (`WorldTick`, TD-023)                                                                                          |
| Floats         | Spielzustand (`stock`, `noise`, später Heat) **per Raw-SQL** schreiben (`exactFloat()`, `src/lib/float.ts`) und lesen (`readMarketStates()`). Prisma 6 rundet `Float` in beiden Richtungen auf etwa 16 Stellen (TD-023) |
| Namen          | Spalten in camelCase, wie Prisma sie erzeugt; handgeschriebenes SQL quotet sie (`"cityId"`)                                                                                                                             |
| Löschverhalten | Jede Relation hat ein explizites `onDelete` (siehe §4)                                                                                                                                                                  |

## 2. Tabellen nach Bereich (Datenmodell v2)

| Bereich          | Tabellen                                                                                                                                                                                                                    | Bemerkungen                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Konten & Auth    | `User`, `RefreshToken`                                                                                                                                                                                                      | `ageConfirmedAt` ist Pflicht (ADR-013); Refresh-Tokens nur gehasht                                                                                                             |
| Spieler          | `Player`, `PlayerCityHeat`                                                                                                                                                                                                  | `cash` = Bargeld, `bank` = Bankkonto (ADR-023); `userId` nullable und Status `DELETED` (ADR-017); Heat je Stadt (Float, gilt nach `heatTick`; Zerfall lazy beim Lesen, TD-032) |
| Katalog          | `City`, `Commodity`, `VehicleType`, `EquipmentType`                                                                                                                                                                         | **nur `id` + `slug`** (+ `slot`); Werte aus `parameters.toml`, synchronisiert beim Start (`syncCatalog`, `src/modules/catalog/catalog.ts`)                                     |
| Welt             | `World` (genau eine Zeile: Epoch, Seed-Fingerabdruck), `ParameterSet` (Text jeder geladenen `parameters.toml`), `WorldTick` (eine Zeile je begonnenem Tick)                                                                 | unveränderlich bzw. append-only; Tick 0 = Welterzeugung (TD-023)                                                                                                               |
| Markt            | `MarketState`                                                                                                                                                                                                               | `stock`/`noise` als Float, `activeEvent`, `eventTicksLeft`; Preise werden berechnet, nicht gespeichert                                                                         |
| Besitz           | `InventoryLot` (Stapel `quantity` = Q0, `acquiredTick` = t0; Verderb lazy, F-TRD-04), `Vehicle`, `PlayerEquipment`                                                                                                          | Lose je Kaufzeitpunkt mit `costBasis`                                                                                                                                          |
| Journale         | `MoneyTransaction` (`account` CASH/BANK), `InventoryMovement`, `TradeTransaction`, `MarketStateChange`, `ClanTreasuryTransaction`                                                                                           | append-only, Restrict-FKs; Journalkopf `seq`, `tick`, `correlationId`, Akteur (TD-022, §3.2)                                                                                   |
| Historie         | `Travel` (Modus TRAIN/VEHICLE, `departTick`/`arriveTick`, Kosten, Kontrollplan `segments`/`pSeg`/`controlSegment`/`controlTick`, Ergebnis `controlOutcome`/`controlResolvedTick`/`controlEventId`, `arrivedTick`), `Combat` | Restrict zum Spieler; Reiseplan wird bei Abfahrt gewürfelt und bleibt bis zur Kontrolle geheim (TD-026)                                                                        |
| Clans & Soziales | `Clan` (`treasuryCash`/`treasuryBank`, `dissolvedAt`), `ClanMember`, `ClanInvite`, `Message`, `Notification`, `TickerEvent`                                                                                                 | 5 Clan-Rollen (ADR-021)                                                                                                                                                        |

Schreibwege mit Invarianten:

- Jede schreibende Transaktion setzt zuerst `setJournalContext()` (`src/modules/journal/context.ts`).
- Geld nur über `bookMoney()` (`src/modules/money/ledger.ts`).
- Marktzustand nur nach `setMarketChangeContext()` (`src/modules/world/market-journal.ts`).

## 3. Handgeschriebenes SQL in Migrationen

Prisma kann diese Elemente nicht ausdrücken. Sie stehen deshalb nur in den Migrationen. **`prisma migrate diff` sieht sie nicht**, das heißt: Der Drift-Check bleibt leer, obwohl sie existieren.

| Migration                  | Element                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Zweck                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `…_init`                   | `Player_cash_nonnegative`, `Player_bank_nonnegative`, `Player_health_range`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | gültige Spielerwerte                                                 |
| `…_init`                   | `Combat_no_self_attack`, partieller Unique-Index `ClanInvite_one_pending_per_clan_player`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Plausibilität                                                        |
| `…_case_insensitive_names` | `User_username_lower_key`, `Player_name_lower_key`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | „Bob“ blockiert „bob“                                                |
| `…_data_model_v2`          | `Clan_treasuryCash_nonnegative` (umbenannt), `Clan_treasuryBank_nonnegative`, `MarketState_stock_nonnegative`, `MarketState_eventTicksLeft_nonnegative`, `PlayerCityHeat_heat_nonnegative`, `InventoryLot_quantity/costBasis_nonnegative`, `InventoryMovement_delta_nonzero`, `InventoryMovement_quantityAfter_nonnegative`, `MoneyTransaction_amount_nonzero`, `ClanTreasuryTransaction_amount_nonzero`                                                                                                                                                                | Wertebereiche                                                        |
| `…_data_model_v2`          | Trigger `MarketState_journal` → `market_state_journal()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | jede Änderung von Bestand, Rauschen oder Ereignis wird journalisiert |
| `…_data_model_v2`          | Funktion `journal_append_only()` + Trigger auf `MarketStateChange`, `MoneyTransaction`, `TradeTransaction`, `InventoryMovement`, `ClanTreasuryTransaction`                                                                                                                                                                                                                                                                                                                                                                                                              | Journale sind unveränderlich                                         |
| `…_data_model_v2`          | `DROP FUNCTION market_price_journal / market_price_change_append_only`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Aufräumen des alten Preisjournals (T-105 v1)                         |
| `…_journal_context`        | Funktionen `set_journal_context()`, `journal_context()`; Defaults von `tick`, `correlationId`, `actorType`; Trigger `*_actor_player` → `journal_actor_player()`; CHECKs `*_tick_check`, `*_actor_check`                                                                                                                                                                                                                                                                                                                                                                 | Journalkopf fail-closed (TD-022, §3.2)                               |
| `…_journal_context`        | Trigger `MarketState_version` → `market_state_version()`; `market_state_journal()` fail-closed ersetzt; CHECKs `MarketStateChange_no_unspecified`, `…_trade_ref`, `…_detail_keys` (NOT VALID für Altzeilen)                                                                                                                                                                                                                                                                                                                                                             | Marktjournal mit Version und Formel-Details (§3.1)                   |
| `…_journal_context`        | Funktion `journal_no_truncate()` + Statement-Trigger `*_no_truncate` auf allen Journalen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | TRUNCATE nur mit `app.allow_truncate` (G-3c)                         |
| `…_trade`                  | `InventoryLot.acquiredTick` (FK `WorldTick`); `TradeTransaction_values`; G-8: Trigger `MoneyTransaction_chain` → `money_chain_check()` (Kette, gelöschte Spieler), `ClanTreasuryTransaction_chain` → `clan_chain_check()`, aufgeschobene Constraint-Trigger `Player_money_projection`/`MoneyTransaction_projection` → `player_money_projection_check()` und `Clan_treasury_projection`/`ClanTreasuryTransaction_projection` → `clan_treasury_projection_check()`                                                                                                        | Saldo-Kette und Projektion (M-4, TD-025)                             |
| `…_laundering`             | `LaunderingEntry_rate_range` (Kurs in (0, 1]), `…_amounts` (`bankCredit ≤ cashIn`), `…_roll_gambling`, `GameEvent_occurred` (`occurred = roll < probability`), Wertebereiche; Journalkopf und Trigger (`*_actor_player`, `*_append_only`, `*_no_truncate`) auf `LaunderingEntry` und `GameEvent`; Teil-Index `LoanSharkLoan_one_open_per_player`, `LoanSharkLoan_amounts`/`_closed`; `PlayerProfession_xp_nonnegative`, `CommandLog_key_length`                                                                                                                         | Wäsche, Ereignisse, Kredithai, Idempotenz (TD-024)                   |
| `…_travel`                 | Schutz `TRAVEL_ROWS_EXIST` (Migration bricht ab, wenn schon Reisen existieren); `Travel_values` (Ankunft nach Abfahrt, Kosten ≥ 0, `pSeg` und `hide` in [0, 1), Heat ≥ 0), `Travel_mode` (Bahn ohne Fahrzeug), `Travel_control_plan` (Segment und Tick nur gemeinsam, innerhalb der Reise), `Travel_control_outcome` (Ergebnis, Auflösungs-Tick und `GameEvent` nur gemeinsam, nicht vor dem Kontroll-Tick), `Travel_arrival` (ARRIVED ⇔ `arrivedTick`; nie vor `arriveTick` und nie vor der Auflösung der Kontrolle); partieller Unique-Index `Travel_one_in_progress` | höchstens eine laufende Reise, Kontrollplan konsistent (TD-026)      |
| `…_world_tick`             | `World_singleton`, `World_epoch_nonnegative`, `WorldTick_tick_nonnegative`; Trigger `World_append_only`, `ParameterSet_append_only`, `WorldTick_guard` → `world_tick_guard()` (nur `finishedAt` einmal setzen; Löschen nur mit `app.allow_truncate`); `*_no_truncate` auf allen drei; Startzeilen `ParameterSet('legacy')` und `WorldTick` für Tick 0 und alle bereits verwendeten Ticks                                                                                                                                                                                | Weltuhr unveränderlich, Idempotenz der Ticks (TD-023)                |
| `…_journal_context`        | `Player_user_iff_not_deleted`, `Player_deletedAt_iff_deleted`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Löschstatus als Constraint (G-10a)                                   |
| `…_heat_tick`              | `PlayerCityHeat.heatTick` (Tick, nach dem der gespeicherte Wert gilt; T-133), Backfill = höchster `WorldTick` mit `startedAt ≤ updatedAt`, sonst 0; `PlayerCityHeat_heatTick_check` (≥ 0)                                                                                                                                                                                                                                                                                                                                                                               | Heat-Zerfall lazy (TD-032)                                           |
| `…_network_retention`      | `RefreshToken.ipHash`/`userAgentHash` (HMAC, 64 Hex, T-605), CHECKs `RefreshToken_ipHash_format`, `…_userAgentHash_format`, `RefreshToken_plain_needs_hash`; Indizes `createdAt`, Teil-Index `ipHash`; Funktionen `purge_network_data()`, `purge_command_log()`, `network_retention_violations()`; View `SharedIpCandidate`; vorhandene Klartexte geleert; UTC-Abbruch                                                                                                                                                                                                  | Löschfristen (TD-037)                                                |

### 3.1 Marktzustands-Journal (T-105, seit `…_journal_context` fail-closed)

- **Auslöser:** `AFTER INSERT OR UPDATE` auf `MarketState`. Eine Zeile entsteht, wenn sich `stock`, `noise`, `activeEvent`, Stadt oder Ware ändert. Dann zählt `MarketState.version` hoch (Trigger `MarketState_version`). Ein reiner Countdown von `eventTicksLeft` erzeugt weder eine Zeile noch eine neue Version.
- **Kontext:** `setMarketChangeContext(tx, { cause, refId?, detail? })` setzt `app.market_change_cause`, `…_ref` und `…_detail` transaktionslokal. Tick und `correlationId` kommen aus dem Journalkontext.
- **fail-closed:**
  - Ein UPDATE ohne Ursache bricht mit `MARKET_CONTEXT_MISSING` ab; ein INSERT gilt als `INITIAL`.
  - Ohne Journalkontext bricht die Änderung mit `JOURNAL_CONTEXT_MISSING` ab.
  - `UNSPECIFIED` ist per CHECK verboten. Der Enum-Wert bleibt nur für Altzeilen, die bei der Migration zu `ADMIN` wurden.
- **Ursachen:** `INITIAL | TRADE | TICK | EVENT | NPC | ADMIN`.
- **Spalten je Zeile:**
  - `version`: lückenlos je Markt, unique.
  - `seq`: global fortlaufend.
  - `newEventTicksLeft`: Restdauer des Ereignisses.
  - `detail`: Zwischenwerte der Formel.
- **Pflichtschlüssel in `detail`** (CHECK `MarketStateChange_detail_keys`, Wunsch von Agent 5, REVIEW-v2 §5, Namen wie in `verify.py`):

  | Ursache | Pflichtschlüssel                                   | zusätzlich              |
  | ------- | -------------------------------------------------- | ----------------------- |
  | `TICK`  | `S_before`, `S_target`, `x_before`, `z`, `x_after` |                         |
  | `EVENT` | `event`, `u`, `shock`, `duration`                  |                         |
  | `NPC`   | `from`, `to`, `q`, `margin`, `theta`, `f`, `k`     |                         |
  | `TRADE` | `q`, `l_handel`, `spread`                          | `refId` Pflicht (CHECK) |

- **Bedeutung der Schlüssel.** Damit lässt sich jede Zeile eindeutig nachrechnen (Abstimmung mit Agent 5). `"<stadt>/<ware>"` ist die Entität aus Slugs, `seed` der Server-Seed (TD-023):

  | Ursache | Schlüssel                        | Bedeutung                                                                                                                 |
  | ------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
  | `EVENT` | `u`                              | `uniform(seed, tick, "<stadt>/<ware>", 0)`, die Ziehung, die das Ereignis bestimmt hat (F-ECO-09)                         |
  | `EVENT` | `event`                          | Schlüssel aus `[events.*]`                                                                                                |
  | `EVENT` | `shock`                          | **Faktor** `stock_shock` des Ereignisses. Die Bestandsänderung durch den Schock ist `newStock − oldStock` derselben Zeile |
  | `EVENT` | `duration`                       | Dauer in Ticks (= `newEventTicksLeft` der Zeile)                                                                          |
  | `TICK`  | `S_before`                       | Bestand, der in `stockStep` (F-ECO-04) eingeht, also **nach** einem Ereignisschock im selben Tick                         |
  | `TICK`  | `S_target`                       | `targetStock(p, stadt, ware, mods)` inkl. Angebotsmultiplikator M_s des aktiven Ereignisses (F-ECO-03)                    |
  | `TICK`  | `z`                              | `normal(seed, tick, "<stadt>/<ware>", 1)` (F-GLB-02)                                                                      |
  | `TICK`  | `x_before`, `x_after`            | Rauschen vor und nach `noiseStep` (F-ECO-05)                                                                              |
  | `NPC`   | `k`                              | die zu diesem Tick gültige NPC-Intensität (F-NPC-04)                                                                      |
  | `NPC`   | `theta`                          | Schwelle θ **inklusive** km-Aufschlag, nicht nur θ₀ (F-NPC-01)                                                            |
  | `NPC`   | `from`, `to`, `q`, `margin`, `f` | Route, Menge und Kennzahlen des Flusses nach F-NPC-01 (Schreibweg mit T-506)                                              |
  | `TRADE` | `q`, `l_handel`, `spread`        | Ordermenge, Handelslevel und Spread nach F-TRD-03 (Schreibweg mit T-106)                                                  |

  Die Werte kommen direkt aus `marketTickSteps()` (`src/domain/economy.ts`), Floats als JSON in kürzester exakter Darstellung.

- **Schreibschutz:**
  - `UPDATE`/`DELETE` werfen `restrict_violation`.
  - `TRUNCATE` braucht `app.allow_truncate = 'on'`. Das setzt nur `truncateAll()` in den Tests, transaktionslokal.

### 3.2 Journalkontext (TD-022)

- **Aufruf:** `setJournalContext(tx, { tick, actor, correlationId? })` ruft `set_journal_context()` auf. Die Funktion setzt `app.tick`, `app.correlation_id`, `app.actor_type` und `app.actor_player_id` transaktionslokal.
- **Journalkopf:** Die Buchungsjournale (`MoneyTransaction`, `InventoryMovement`, `TradeTransaction`, `ClanTreasuryTransaction`) holen ihre Werte per DB-Default aus diesem Kontext:
  - `tick`, `correlationId` (UUID) und `actorType` per Default über `journal_context()`. Fehlt ein Wert, bricht die Anweisung mit `JOURNAL_CONTEXT_MISSING` ab.
  - `actorPlayerId` per BEFORE-INSERT-Trigger. Prisma introspektiert einen Default auf einer nullable Spalte nicht stabil, sonst gäbe es Drift.
  - CHECK `PLAYER ⇔ actorPlayerId`; FK `Restrict`.
- **`seq`** (BIGSERIAL, unique) ist die verlässliche Reihenfolge. `createdAt` ist innerhalb einer Transaktion gleich (G-3b). Lesende Abfragen nutzen `seq` als Tiebreaker.
- **Tick:** `currentTick(tx)` liefert den zuletzt begonnenen `WorldTick` (T-104). CHECK `tick ≥ 0`, FK auf `WorldTick` (Restrict).
- **Altzeilen** (vor der Migration): `tick = 0`, je eine eigene `correlationId`, `actorType = SYSTEM`. Die Version der Marktzeilen ist nach `createdAt, seq` nummeriert.

## 4. Löschverhalten

| Von → nach                                                                                                                                                                | onDelete     | Grund                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User` → `RefreshToken`                                                                                                                                                   | Cascade      | Sitzungen sind personenbezogen                                                                                                                                                  |
| `User` → `Player`                                                                                                                                                         | **SetNull**  | Spieler bleibt pseudonymisiert erhalten (ADR-017)                                                                                                                               |
| `Player` → `MoneyTransaction`, `TradeTransaction`, `InventoryMovement`, `Travel`, `Combat` (attacker/defender), `ClanTreasuryTransaction`, `actorPlayerId` aller Journale | **Restrict** | Journale und Historie bleiben vollständig                                                                                                                                       |
| `Player` → `InventoryLot`, `Vehicle`, `PlayerEquipment`, `PlayerCityHeat`, `ClanMember`, `ClanInvite` (Empfänger), `Message` (Empfänger), `Notification`                  | Cascade      | Zustand ohne Journalpflicht; die Kontolöschung entfernt ihn ohnehin explizit (`account.service.ts`). Eine laufende Reise wird dabei `CANCELLED`, eine offene Kontrolle verfällt |
| `Combat.winner`, `Message.sender`, `ClanInvite.invitedBy`, `Player.currentCity`, `Travel.vehicle`                                                                         | SetNull      | –                                                                                                                                                                               |
| Katalog → Markt, Journale, Historie                                                                                                                                       | Restrict     | Historie bleibt                                                                                                                                                                 |
| `Travel.departTick`/`arriveTick` → `WorldTick`                                                                                                                            | Restrict     | Ticks sind unveränderlich (TD-023)                                                                                                                                              |
| `Clan` → `ClanTreasuryTransaction`                                                                                                                                        | Restrict     | Clans werden aufgelöst (`dissolvedAt`), nicht gelöscht                                                                                                                          |

## 5. Migrationen erstellen (Arbeitsablauf)

`prisma migrate dev` verlangt bei Warnungen eine interaktive Bestätigung. `migrate reset` ist für KI-Agenten gesperrt. Deshalb gilt:

1. `schema.prisma` ändern, dann `npx prisma format && npx prisma validate`.
2. SQL erzeugen:
   ```bash
   npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
   ```
3. Das SQL **von Hand prüfen und korrigieren**, dann als `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql` speichern.
   - Umbenennungen als `RENAME COLUMN` statt Drop/Add.
   - Enum-Änderungen mit Mapping der alten Werte.
   - Handgeschriebene Constraints und Trigger ergänzen.
4. `npx prisma migrate deploy && npx prisma generate`.
5. Drift-Check (wie in der CI): Die folgende Prüfung muss „No difference detected“ ausgeben.
   ```bash
   npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code
   ```
6. Review durch Agent 5 und Agent 1 vor dem Merge (ADR-010).

**Nie** eine bereits angewendete Migration nachträglich ändern. Korrekturen kommen immer als neue Migration.

### 5.1 Neue Stadt hinzufügen (T-127)

Eine neue Stadt (oder eine neue Ware bzw. ein neuer Weltraumort) braucht **keine Migration**. Sie kommt allein über `docs/game-design/parameters.toml` in eine laufende Welt:

1. Im Parameter-PR (Agent 2/5):
   - Abschnitt `[city.<schlüssel>]` mit allen Pflichtfeldern wie bei den bestehenden Städten.
   - Distanzen zu **allen** anderen Städten in `[distances]`. Schlüssel alphabetisch sortiert (`"a-b"` mit a < b).
   - Golden Vectors mit dem Skript neu erzeugen: `python3 -I backend/scripts/export-golden-vectors.py`.
   - Keine neuen Parameter-Schlüssel ohne Schema-Änderung (ADR-024).
2. Beim nächsten Start des Servers:
   - `parameters.toml` wird geprüft. Fehlt eine Distanz, verweigert der Server den Start („distance missing“, fail-closed).
   - Die geänderte Datei wird als neue `ParameterSet`-Zeile gespeichert. Ab dann verweisen neue Ticks darauf (TD-023).
   - `syncCatalog` legt die `City`-Zeile an.
   - `initMarkets` legt je handelbarer Ware einen Markt mit Zielbestand an. Journal: `INITIAL`, Akteur SYSTEM, im aktuellen Tick.
   - Bestehende Märkte bleiben bitgenau unverändert (ADR-016). Der nächste Tick bewegt die neuen Märkte wie alle anderen.
3. Das Frontend bekommt die Stadt über `GET /cities`. Startstadt-Wahl und Reisen funktionieren sofort.

Was **nicht** geht: einen Schlüssel entfernen oder umbenennen.

- Steht in der DB ein Schlüssel, den die Parameter nicht mehr kennen, verweigert der Server den Start. Markt, Journale und Historie hängen per Restrict daran.
- Dafür bräuchte es eine eigene Daten-Migration mit Abstimmung (Agent 1).
- Abgesichert durch `test/new-city.test.ts`.

## 6. Schema-Vorschläge: Stand

Seit ADR-022 entscheidet Agent 3 selbst über das Datenmodell (Review durch Agent 1).

| Vorschlag                                                                                              | Stand                                                                                           |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Pseudonymisierte Kontolöschung, Journale auf Restrict (ADR-017, D-1)                                   | ✅ v2                                                                                           |
| Append-only für alle Journale (D-2)                                                                    | ✅ v2                                                                                           |
| `InventoryMovement` + Lose (C-6)                                                                       | ✅ v2                                                                                           |
| `MoneyTransaction.account`, Gründe nach Quellen/Senken (B-5)                                           | ✅ v2                                                                                           |
| Schwarz-/Weißgeld (B-9)                                                                                | ✅ entschieden per ADR-023: `cash`/`bank`; Wäsche- und Beschlagnahme-Logik mit T-120/T-121      |
| Heat pro Stadt, Volumen, Float-Bestand, Katalog aus Parametern (B-11 … B-14)                           | ✅ v2                                                                                           |
| Clan-Kasse mit Journal (ADR-018)                                                                       | ✅ Schema v2; Endpunkte mit T-309                                                               |
| Journalkopf: Tick, `correlationId`, Akteur, `seq`; Marktjournal fail-closed (Review #40, G-1/2/3/3b/6) | ✅ `…_journal_context` (TD-022)                                                                 |
| TRUNCATE-Schutz (G-3c), Löschstatus als CHECK (G-10a)                                                  | ✅ `…_journal_context`                                                                          |
| `WorldTick`, `ParameterSet`, `World` (idempotente Ticks, G-1/G-7, T-104)                               | ✅ `…_world_tick` (TD-023), FK `tick` → `WorldTick` an allen Journalen                          |
| `CommandLog` (Idempotenz-Schlüssel, C-5)                                                               | ✅ `…_laundering` (T-121)                                                                       |
| Wäsche- und Ereignisjournal, Kredithai, Berufe-XP (G-4, T-121)                                         | ✅ `…_laundering`: `LaunderingEntry`, `GameEvent`, `LoanSharkLoan`, `PlayerProfession` (TD-024) |
| Reisen mit Kontrollplan, Ticks und Ergebnis (T-202)                                                    | ✅ `…_travel` (TD-026)                                                                          |
| `Npc`/`WorldState` mit Journal für die NPC-Intensität k (T-506)                                        | offen                                                                                           |
| Partitionierung/Archivierung der Journale (T-507)                                                      | Konzept in `docs/database/DATA_MODEL.md` §6                                                     |
