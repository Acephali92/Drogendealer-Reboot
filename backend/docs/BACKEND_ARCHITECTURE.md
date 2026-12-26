# Backend-Architektur

> Verantwortlich: Agent 3 (Backend). Ergänzt [`ARCHITECTURE.md`](../../ARCHITECTURE.md) von Agent 1, das die Zielarchitektur festlegt. Dieses Dokument beschreibt, wie das Backend **tatsächlich** aufgebaut ist, und enthält die Bestandsaufnahme.
> Stand: 2026-11-09, Branch `claude/nice-wright-ljm3zq`.

Weitere Backend-Dokumente: [DATA_MODELS](DATA_MODELS.md) · [API_DOCUMENTATION](API_DOCUMENTATION.md) · [SYSTEM_DEPENDENCIES](SYSTEM_DEPENDENCIES.md) · [BACKEND_TESTING](BACKEND_TESTING.md) · [TECHNICAL_DECISIONS](TECHNICAL_DECISIONS.md)

## 1. Schichten

```
HTTP ──► routes (Fastify)  ──► service (Prisma, Transaktionen) ──► domain (reine Regeln)
           zod-Validierung        lädt Zustand, ruft Regeln auf,      keine I/O, seedbarer
           Auth, Rate-Limit       schreibt Ergebnis + Journale         Zufall, Zeit als Parameter
                                  in EINER Transaktion
```

| Schicht     | Ordner                                       | Darf                                                                             | Darf nicht                                                            |
| ----------- | -------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Routes      | `src/modules/<bereich>/<bereich>.routes.ts`  | Eingaben mit zod prüfen, Service aufrufen, Statuscode setzen                     | Spiellogik, direkte Regelberechnung                                   |
| Service     | `src/modules/<bereich>/<bereich>.service.ts` | Prisma, Transaktionen, Journale schreiben, Domain-Funktionen aufrufen            | Spielregeln selbst implementieren (sobald es sie gibt)                |
| Domain      | `src/domain/`                                | reine Funktionen, `Rng`, BigInt-Arithmetik, Tick-Rechnung                        | DB, HTTP, `node:*`, `Date.now`/`new Date()`, `Math.random`, `process` |
| Querschnitt | `src/lib/`, `src/plugins/`, `src/config/`    | Passwort-Hashing, Tokens, Serialisierung, Fehlerformat, Auth, Prisma-Client, ENV | –                                                                     |

Die Domain-Regeln werden **per ESLint erzwungen** (`eslint.config.js`, Block für `src/domain/**/*.ts`). Hintergrund: Die Balancing-Simulation (`sim/`, Agent 6) importiert `src/domain/` direkt (ADR-012).

## 2. Verzeichnisstruktur

```
backend/
  prisma/schema.prisma              einziges DB-Schema (ADR-010)
  prisma/migrations/                Prisma-Migrationen + handgeschriebenes SQL (CHECK, Trigger, Indizes)
  src/
    server.ts                       Einstieg: ENV laden, App bauen, listen, Graceful Shutdown
    app.ts                          buildApp(env): Plugins + Routen (öffentlich / authentifiziert)
    config/env.ts                   zod-validierte Umgebungsvariablen (einzige Konfigurationsquelle)
    plugins/{prisma,auth,errors}.ts Prisma-Client, JWT + `authenticate`, einheitliches Fehlerformat
    lib/                            password (argon2id), tokens, serialize (BigInt→String), errors, pagination
    domain/                         rng, money, time, types (I/O-frei)
    modules/
      health  auth  account  player  world  inventory  vehicles  equipment
      travel  clans  rankings  notifications  ticker
  test/                             Integrationstests (Test-DB) + test/domain (ohne DB)
  docs/                             diese Dokumente
```

## 3. Ablauf einer Anfrage

1. **Fastify-Plugins** (`src/app.ts`): Fehler-Handler → Helmet → CORS → Rate-Limit (nur per Route aktiviert) → Prisma → JWT.
2. **Öffentlich:** `/api/v1/health`, `/api/v1/auth/*`.
3. **Authentifiziert:** ein gemeinsamer Scope mit `onRequest: app.authenticate`.
   - `authenticate` prüft das JWT.
   - Danach aktualisiert es `Player.lastSeenAt`, höchstens einmal pro Minute, und zwar per bedingtem `updateMany` (`src/plugins/auth.ts`).
4. **Route:** `schema.parse(request.body|query|params)`. Ein `ZodError` wird zu `400 VALIDATION_ERROR` (`src/plugins/errors.ts`).
5. **Service:** liest und schreibt über Prisma. Fachliche Fehler wirft der Service als `AppError(status, code, message)` (`src/lib/errors.ts`). Die Domain wirft später `DomainError(code)`, das der Service übersetzt.
6. **Antwort:** BigInt-Werte gehen über `serialize()` (`src/lib/serialize.ts`) als String ins JSON.

## 4. Querschnittsthemen

| Thema         | Umsetzung                                                                                                                                                                                                                                                                                  | Datei                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Konfiguration | nur ENV, beim Start mit zod validiert; ungültige Werte brechen den Start ab. In Produktion zusätzlich Pflicht: `WORLD_EPOCH`, `GAME_SEED`, `DEV_TOOLS=off` und ein starkes `JWT_SECRET` (kein Platzhalter aus `.env.example`, kein „change-me“, mindestens 10 verschiedene Zeichen, T-111) | `src/config/env.ts`, `.env.example`                                                                                                                                            |
| Auth          | argon2id; Access-JWT (`sub`, `pid`, `role`); Refresh-Token opak, nur SHA-256 gespeichert, Rotation, Wiederverwendung → alle Sitzungen widerrufen                                                                                                                                           | `src/modules/auth/auth.service.ts`                                                                                                                                             |
| Rate-Limits   | gleitendes Fenster je Aktionsart, je Konto und je IP (IPv6 je /64), Speicher im Arbeitsspeicher mit LRU-Grenze; 429 mit `Retry-After`; Grenzen per ENV `RATE_LIMIT_<ART>_ACCOUNT/_IP`, im Code nur Entwicklungswerte (T-804, TD-035)                                                       |
| Fehlerformat  | `{ error: { code, message, details? } }`, 404-Handler, Prisma P2002 → 409                                                                                                                                                                                                                  | `src/plugins/errors.ts`                                                                                                                                                        |
| Logging       | pino über Fastify; das Request-Log enthält Methode, URL und Host, **keine Client-IP** (`logSerializers`, ADR-015). Aufbewahrung höchstens 7 Tage (T-602)                                                                                                                                   |
| Takt-Cache    | Ranglisten, Online- und Clan-Liste höchstens einmal je Takt berechnet (`TickCache`), `updatedAt` = Takt-Beginn; ETag/304 für Listen und Markt (T-804, TD-035)                                                                                                                              |
| Geld          | ganzzahlige Cent (ADR-019), `BigInt` in DB und Domain, String im JSON; Rundung über `domain/money.ts`                                                                                                                                                                                      | –                                                                                                                                                                              |
| Reale Daten   | `data/real-world/*.json` (Agent 5) beim Start gelesen und per zod geprüft (Quelle, Lizenz, `game_mechanics: false`), fehlerhaft → Startabbruch. Nur `GET /cities/:slug/facts`; Domain und Spiel-Services lesen sie nie (ADR-025, TD-030, Test)                                             | `src/modules/real-world/`                                                                                                                                                      |
| Datenschutz   | Datenexport, Konto löschen (ADR-015). Achtung: Die Löschung läuft noch per Cascade, siehe D-1                                                                                                                                                                                              | `src/modules/account/`. Löschfristen (T-605, TD-037): IP/User-Agent 7 Tage im Klartext, HMAC-Kennungen 30 Tage, `CommandLog` 7 Tage, stündlicher Job `src/modules/maintenance` |

## 5. Zeit- und Tick-Modell

**Stand (T-104, TD-023):** Weltuhr, `WorldTick` und Markt-Tick sind umgesetzt (`src/modules/world/world-clock.ts`).

- **Spielzeit** wird in Ticks gezählt. Eine Umrechnung aus Serverzeit erfolgt nur über eine `TickClock` (`epochMs`, `tickLengthMs`). Die Tick-Länge ist ein Parameter von Agent 2 und kein Code-Wert.
- **Domain-Code** bekommt die Zeit immer übergeben. So vermischen sich Spielzeit und Serverzeit nicht unkontrolliert.
- **Weltuhr:** `WORLD_EPOCH` und `GAME_SEED` stehen in der Tabelle `World` fest. Bei einer Abweichung bricht der Start ab (ADR-016).
- **Datenbank-Zeitzone UTC** (TD-032, TD-033): Das Prisma-Plugin setzt `-c timezone=UTC` je Verbindung (`withUtcSession`), und der Start bricht ab, wenn die Sitzung trotzdem nicht in UTC läuft (`assertDatabaseUtc`).
- **Scheduler** im Backend-Prozess: bestimmt mit `dueTicks(clock, lastProcessedTick, now)` die fälligen Ticks und holt nach einem Neustart alle verpassten auf.
- **Ein Tick, eine Transaktion:** Die Tick-Nummer ist Primärschlüssel in `WorldTick`, zusätzlich gibt es ein Advisory-Lock. So wird kein Tick doppelt verarbeitet und keiner ausgelassen.
- **Tick-Lock** (T-134, TD-033): Der Tick nimmt das Advisory-Lock exklusiv, jeder Spielzug geteilt (zentral in `runCommand`), beide als ersten Lock. Spielzüge verschränken sich so nie mit einem Tick. Sperrreihenfolge: Tick-Lock → `Player` → `MarketState`/Heat/Reise.
- **Schritte:** game-design README §4. Bisher umgesetzt sind 1 (Ereignisse, dazu Ticker-Meldungen zum Beginn eines Kalender-Events, T-131), 2 (Märkte) und 3 (Reisen, T-202); direkt nach den Reisen kommt der Clan-Schritt `clanBallotStep` (fällige Wahlen und Misstrauensvoten beenden, inaktive Paten prüfen; T-309, TD-038). Schritt 7 (Heat-Zerfall, T-133, TD-032) läuft lazy beim Lesen und vor jedem Schreiben (`src/modules/player/heat.ts`), ohne eigenen Tick-Schritt; die übrigen folgen mit ihren Aufgaben.
- **Kalender-Events** (F-CTY-04, TD-031): Das Datum in Europe/Berlin zum Beginn des aktuellen Ticks bestimmt Nachfragefaktor (Handel) und π_eff (Kontrollen bei Abfahrt). Das wird ohne gespeicherten Zustand aus `domain/calendar.ts` berechnet.
- **Aktionen mit Dauer** (Reise, Status) speichern einen Endzeitpunkt. Aufgelöst werden sie beim nächsten Zugriff oder im Tick (ADR-006). Reisen tun das seit T-202: Schritt 3 des Tick-Jobs (`travelStep`) und lazy vor jeder Spieleranfrage (`resolveDueTravelFor`, eigener `preHandler`), beide mit dem fälligen Tick (TD-026). Der allgemeine Spielerstatus fehlt noch (B-1).

---

## 6. Bestandsaufnahme (2026-11-09)

Es zählt nur, was im Code existiert. Belege sind als Datei:Zeile angegeben. Testzahlen stehen in [BACKEND_TESTING](BACKEND_TESTING.md).

### A – Vorhanden und funktionsfähig

| #    | System                                                                                                                                                 | Beleg                                                                                 | Tests                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| A-1  | App-Gerüst, Plugins, Graceful Shutdown                                                                                                                 | `src/app.ts`, `src/server.ts`                                                         | `auth.test.ts` (Health, 404)                                |
| A-2  | Konfiguration ausschließlich über ENV                                                                                                                  | `src/config/env.ts`                                                                   | Start bricht bei ungültiger ENV ab                          |
| A-3  | Registrierung (inkl. Altersbestätigung ADR-013), Login, Refresh-Rotation, Logout                                                                       | `src/modules/auth/*`                                                                  | 22 in `auth.test.ts`                                        |
| A-4  | Lese-Endpunkte Spieler, Welt/Markt, Inventar, Fahrzeuge, Ausrüstung, Reise, Clans, Ranglisten, Benachrichtigungen, Ticker                              | `src/modules/*`                                                                       | `world.test.ts`, `social.test.ts`                           |
| A-5  | Preisjournal per Trigger, append-only, Ursache per Transaktionskontext                                                                                 | Migration `20261108180000_market_price_journal`, `src/modules/world/price-journal.ts` | 6 in `price-journal.test.ts`                                |
| A-6  | Integritäts-Constraints: kein negatives Geld/Inventar, Heat 0–100, keine Selbstangriffe, max. 1 offene Clan-Einladung, Namen case-insensitiv eindeutig | Migrationen `…_init`, `…_case_insensitive_names`, `…_game_fields_and_clan_roles`      | indirekt                                                    |
| A-7  | Datenexport (ADR-015)                                                                                                                                  | `src/modules/account/account.service.ts`                                              | `account.test.ts`                                           |
| A-8  | Domain-Bausteine: Zufall nach F-GLB-01/02 (bitgenau zu `verify.py`), Geldrundung inkl. `ceilCt`/`floorCt`, Tick-Uhr, SHA-256                           | `src/domain/*`                                                                        | 217 in `test/domain/`                                       |
| A-10 | Spielparameter laden und validieren (T-101): Schema für alle Abschnitte, Querprüfungen, Fail-fast beim Start, `app.gameParams`                         | `src/domain/parameters/*`, `src/config/parameters.ts`                                 | `test/domain/parameters.test.ts`, `test/parameters.test.ts` |
| A-9  | Lint/Format/CI                                                                                                                                         | `eslint.config.js`, `.github/workflows/backend.yml`                                   | CI-Lauf steht noch aus (Workflow neu)                       |

### B – Vorhanden, aber unvollständig

| #    | Befund                                                                                                                                                                                                                       | Beleg                                                                                                        | Nächster Schritt                        |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| B-1  | Spielerstatus ohne Zustandsautomat; `statusUntil` wird nie ausgewertet                                                                                                                                                       | `schema.prisma` (`PlayerStatus`), kein Code liest `statusUntil`                                              | T-203                                   |
| B-2  | ✅ Reisen werden aufgelöst (T-202, TD-026): Kontrolle, Timeout und Ankunft im Tick-Job und lazy beim Zugriff                                                                                                                 | `src/modules/travel/travel.service.ts`, `src/modules/world/world-clock.ts`                                   | T-202                                   |
| B-3  | Lagerkapazität nur aus dem aktiven Fahrzeug, Ausrüstungsgewicht zählt nicht, keine Basiskapazität                                                                                                                            | `src/modules/inventory/inventory.service.ts:7`                                                               | Regeln Agent 2                          |
| B-4  | `InventoryItem.avgBuyPrice` existiert, wird aber von keinem Code gepflegt                                                                                                                                                    | `schema.prisma`, `inventory.service.ts:14`                                                                   | T-106                                   |
| B-5  | `MoneyTransaction` wird nirgends geschrieben. `balanceAfter` ist mehrdeutig (Bargeld oder Bank?), und die Gründe decken die Quellen/Senken aus dem Balancing-Konzept nicht ab                                                | `schema.prisma:225-250`                                                                                      | Vorschlag an Agent 5                    |
| B-6  | `Commodity.basePrice/minPrice/maxPrice` in der DB, obwohl Spielwerte aus `parameters.toml` kommen sollen; es droht doppelte Pflege                                                                                           | `schema.prisma` (`Commodity`)                                                                                | T-101/T-102: DB nur als Seed-Projektion |
| B-7  | Startwerte und XP-Kurve sind Platzhalter im Code                                                                                                                                                                             | `src/modules/player/player.service.ts:11, 29`                                                                | T-101                                   |
| B-8  | Kontolöschung funktioniert, entspricht aber nicht ADR-017 (siehe D-1)                                                                                                                                                        | `src/modules/account/account.service.ts`                                                                     | Review Agent 5                          |
| B-9  | Das Datenmodell kennt nur `cash`/`bank`. Game Design unterscheidet Schwarz- und Weißgeld (`start_cash_black`, `start_cash_white`, Geldwäsche)                                                                                | `schema.prisma` (`Player`), `docs/game-design/parameters.toml:20-21`, `docs/game-design/money-laundering.md` | Schema-Vorschlag an Agent 5, mit T-101  |
| B-10 | Weißgeld darf laut Game Design negativ werden (Schulden, README §7.1), aber `Player_cash_nonnegative` verbietet das                                                                                                          | Migration `…_init`, `docs/game-design/README.md` §7.1                                                        | mit B-9 an Agent 5                      |
| B-11 | Heat gilt laut Game Design **pro (Spieler, Stadt)**, im Modell aber pro Spieler (`Player.heat`)                                                                                                                              | `schema.prisma` (`Player`), `parameters.toml` `[heat]`                                                       | Schema-Vorschlag an Agent 5             |
| B-12 | Kapazität in **Volumeneinheiten** (`goods.*.volume`, `vehicles.*.capacity`, `player.backpack_capacity`), im Modell und API-Vertrag aber in Gramm (`unitWeightG`, `capacityG`)                                                | `schema.prisma`, `docs/api/API-CONTRACT.md`                                                                  | Agent 5 + Agent 4                       |
| B-13 | Waren- und Stadtattribute aus dem Game Design fehlen im Modell (`realm`, `consumption`, `volatility`, `spoil_rate`, `heat`; `pop`, `wealth`, `police`, `fuel_price`, `spaceport`)                                            | `schema.prisma` (`Commodity`, `City`)                                                                        | vor T-102 mit Agent 5                   |
| B-14 | Marktbestände sind laut Spezifikation `float64`, `MarketPrice.supply` ist aber `Int`                                                                                                                                         | `schema.prisma` (`MarketPrice`), README §2                                                                   | vor T-103/T-104 mit Agent 5             |
| B-15 | Clan-Ränge: **entschieden per ADR-021** – technische Werte `GODFATHER … ASSOCIATE`, deutsche Namen nur Anzeige. `parameters.toml` wird umgestellt (T-117); bis dahin bildet der Loader die alten Werte ab und warnt (TD-016) | `src/domain/parameters/schema.ts` (`LEGACY_CLAN_RANKS`)                                                      | nach T-117 Übergang entfernen           |

### C – Noch nicht implementiert

| #    | System                                                                                                                                                                                                            | Abhängig von                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| C-1  | Schreibende Spielaktionen: umgesetzt mit T-121 (Wäsche, Kredithai), T-106 (Kaufen/Verkaufen) T-202 (Reisen mit Polizeikontrolle) und T-125 (Startstadt). Offen: Fahrzeug/Ausrüstung kaufen, Kampf, Clan-Aktionen  | Regeln A2, Schema A5            |
| C-3  | ✅ Preis- und Handelsformeln als Domain-Funktionen (T-103): `domain/economy.ts` (F-ECO-01…09, `marketTick`), `domain/trade.ts` (F-TRD-01…06). Reise-, Städte-, Kampf- und Wäscheformeln folgen mit ihren Aufgaben | Formeln + Golden Vectors von A2 |
| C-4  | ✅ Tick-Scheduler, `WorldTick`, Markt-Tick (T-104, TD-023), Reise-Schritt (T-202, TD-026), Clan-Abstimmungen (T-309, TD-038). Weitere Tick-Schritte (NPC, Betriebe, Clan-Einnahmen) folgen mit ihren Aufgaben     | C-2, C-3, Schema A5             |
| C-5  | ✅ Idempotenz-Schlüssel für Spielzüge: `CommandLog`, Header `Idempotency-Key`, `runCommand()` (T-121, TD-024)                                                                                                     | –                               |
| C-6  | Inventarjournal (Ein- und Ausgänge nachvollziehbar)                                                                                                                                                               | Schema A5                       |
| C-7  | NPC- und Händlersystem, NPC-Intensität k (T-506)                                                                                                                                                                  | Regeln A2/A6, Schema A5         |
| C-8  | Immobilien (T-501), Fähigkeiten/Attribute, Aufträge, laufende Ausgaben, Wirtschaftsereignisse (T-502)                                                                                                             | Regeln A2                       |
| C-9  | Seed-Daten für Städte, Verbindungen, Waren (T-102)                                                                                                                                                                | C-2                             |
| C-10 | Deployment (T-602)                                                                                                                                                                                                | M6                              |

### D – Vorhanden, aber technisch problematisch

| #   | Problem                                                                                                               | Beleg                                   | Risiko                                                              | Maßnahme                                                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| D-1 | `onDelete: Cascade` von Player auf Journale und Historie (`MoneyTransaction`, `TradeTransaction`, `Travel`, `Combat`) | `schema.prisma:246, 284, 340, 405, 406` | Kontolöschung entfernt Journalzeilen; verstößt gegen ADR-010/017    | Restrict + Pseudonymisierung, Vorschlag bei Agent 5                                                                    |
| D-2 | `MoneyTransaction` und `TradeTransaction` sind nicht technisch append-only (anders als `MarketPriceChange`)           | Migrationen                             | Journale könnten per Code geändert oder gelöscht werden             | Trigger wie bei T-105, Vorschlag an Agent 5                                                                            |
| D-3 | IP und User-Agent unbefristet an `RefreshToken` gespeichert                                                           | `schema.prisma:52-53`                   | ADR-015 (Datensparsamkeit)                                          | T-605 (Release-Blocker)                                                                                                |
| D-4 | Gegner verlieren ihre Kampfhistorie, wenn ein Spieler sein Konto löscht                                               | `schema.prisma:405-406`                 | Datenverlust für Dritte                                             | wird mit D-1 gelöst                                                                                                    |
| D-5 | Abgeleitete Projektionen (z. B. `Player.cash`) sind nicht gegen die Journale abgesichert                              | –                                       | Projektion und Journal können auseinanderlaufen, sobald Geld fließt | jede Geldbewegung nur über einen Service-Helfer, der Projektion + Journal gemeinsam schreibt; Konsistenztest (Agent 1) |

Behoben: Testdaten nutzen fiktive Namen (ADR-013); Lint/Format/CI ergänzt; C-2 (Parameter laden) erledigt mit T-101 (A-10).

### Nachtrag: Stand nach Datenmodell v2 (2026-11-15)

**Erledigt** (Details in [`docs/database/DATA_MODEL.md`](../../docs/database/DATA_MODEL.md) und TD-017 bis TD-020):

- **D-1, D-4:** Journale und Historie hängen per Restrict am Spieler; die Kontolöschung pseudonymisiert nach ADR-017.
- **D-2:** Alle Journale sind append-only.
- **D-5:** Geld läuft nur noch über `bookMoney()` (Invariante M-1, mit Test).
- **B-5:** `account` CASH/BANK und Gründe nach Quellen und Senken.
- **B-6, B-13:** Katalog nur aus `parameters.toml`.
- **B-9, B-10:** per ADR-023 entschieden (Bargeld/Bankkonto, keine Schulden durch Strafen).
- **B-11:** Heat pro Stadt.
- **B-12:** Volumeneinheiten.
- **B-14:** Bestand als Float.
- **B-15:** ADR-021.
- **B-4:** Einstandspreis aus den Losen.
- **C-6:** Inventarjournal.
- **B-2:** Reisen werden aufgelöst (T-202).

**Weiter offen:**

- **D-3:** IP-Löschfrist (T-605).
- **B-1:** Der allgemeine Spielerstatus wird nicht aufgelöst (Reisen schon, B-2).
- **C-1:** Schreibende Spielzüge: Wäsche und Kredithai (T-121), Kaufen und Verkaufen (T-106), Reisen mit Polizeikontrolle (T-202), alle mit Idempotenz (C-5). Clan-Aktionen (T-309) fehlen noch.
- **C-4:** Tick-System (`WorldTick`).
- **C-7, C-8:** NPCs, Immobilien und weitere Systeme.

Abhängigkeiten zwischen den Systemen: siehe [SYSTEM_DEPENDENCIES](SYSTEM_DEPENDENCIES.md).
