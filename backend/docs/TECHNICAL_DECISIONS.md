# Technische Entscheidungen (Backend)

> Verantwortlich: Agent 3. Hier stehen **backend-interne** Entscheidungen. Architekturentscheidungen mit Wirkung über das Backend hinaus sind ADRs in [`DECISIONS.md`](../../DECISIONS.md) (Agent 1); hier wird nur auf sie verwiesen.
> Format: Kontext → Entscheidung → Konsequenzen. Neue Einträge kommen unten dazu, bestehende werden nicht umgeschrieben, sondern als „ersetzt durch TD-xxx“ markiert.

## TD-001 – Fastify, Prisma, zod, Vitest

- **Kontext:** Der Stack ist durch ADR-007 vorgegeben.
- **Entscheidung:** Fastify 5 mit `fastify-plugin` für die Decorators (`prisma`, `authenticate`), zod 4 für die Validierung in den Routen, Prisma 6 als ORM, Vitest für die Tests.
- **Konsequenzen:** Die Validierung passiert explizit per `schema.parse()` in der Route statt über Fastify-JSON-Schemas. Eine generierte OpenAPI-Spezifikation (ADR-011, zurückgestellt) würde später eine Typ-Provider-Anbindung brauchen.

## TD-002 – Refresh-Tokens: opak, gehasht, rotierend, Erkennung wiederverwendeter Tokens

- **Entscheidung:**
  - Das Refresh-Token besteht aus 32 Zufallsbytes (base64url). In der DB liegt nur sein SHA-256-Hash.
  - Jeder Refresh widerruft das alte Token (bedingtes `updateMany … revokedAt: null`, schützt vor Race Conditions) und gibt ein neues aus.
  - Wird ein bereits widerrufenes Token vorgelegt, werden alle Sitzungen des Kontos widerrufen.
- **Konsequenzen:** Ein Datenbank-Leak gibt keine nutzbaren Tokens preis. Clients müssen nach jedem Refresh das neue Token speichern.

## TD-003 – Geld als BigInt, im JSON als String

> **Teilweise ersetzt durch TD-012:** Die Einheit ist seit ADR-019 Cent, nicht mehr ganze Einheiten.

- **Kontext:** Die Welt läuft dauerhaft (ADR-016), Vermögen können über 2⁵³ wachsen.
- **Entscheidung:** `BigInt` in DB und Domain. Ausgabe über `serialize()` als Dezimalstring in ganzen Einheiten (keine Cent).
- **Konsequenzen:** Das Frontend rechnet mit Strings oder BigInt. Raw-SQL-Ergebnisse (`$queryRaw`) liefern BigInt, sie müssen ebenfalls serialisiert werden.

## TD-004 – Preisjournal per DB-Trigger mit transaktionslokalem Kontext

> **Weitergeführt in TD-018:** Mit Datenmodell v2 journalisiert derselbe Mechanismus den Marktzustand (`MarketStateChange`).

- **Kontext:** Jede Preisänderung muss rekonstruierbar sein (T-105, ADR-010), auch wenn Code am Service vorbei schreibt.
- **Entscheidung:**
  - Ein `AFTER INSERT OR UPDATE`-Trigger auf `MarketPrice` schreibt `MarketPriceChange`.
  - Ursache und Referenz kommen per `set_config(..., true)` aus der laufenden Transaktion (`setPriceChangeContext`).
  - Ein `BEFORE UPDATE OR DELETE`-Trigger macht das Journal unveränderlich.
- **Konsequenzen:**
  - Preisänderungen sollten innerhalb von `prisma.$transaction` mit gesetztem Kontext laufen, sonst lautet die Ursache `UNSPECIFIED`.
  - `TRUNCATE` umgeht den Schutz (bewusst, für Tests).
  - Für weitere Journale ist dasselbe Muster vorgeschlagen (D-2).

## TD-005 – Migrationen per `migrate diff` + Handkorrektur, kein `reset`

- **Kontext:** `prisma migrate dev` fragt bei Warnungen interaktiv nach. `migrate reset` ist für KI-Agenten gesperrt, und die Welt wird nie zurückgesetzt (ADR-016).
- **Entscheidung:** Ablauf laut [DATA_MODELS §5](DATA_MODELS.md#5-migrationen-erstellen-arbeitsablauf). Umbenennungen als `RENAME`, Enum-Umbauten mit Werte-Mapping. Tests verwenden `migrate deploy` und `TRUNCATE`.
- **Konsequenzen:** Jede Migration wird gelesen, bevor sie angewendet wird. Die CI prüft den Drift gegen eine Shadow-DB.

## TD-006 – Domain-Schicht `src/domain/`, durch Lint erzwungen

- **Kontext:** ARCHITECTURE §3 und ADR-012: Die Regeln müssen ohne I/O laufen, damit die Simulation sie importieren kann.
- **Entscheidung:**
  - Eigener Ordner `src/domain/`.
  - ESLint verbietet dort Imports von Prisma, Fastify, `node:*` und den Anwendungsschichten sowie `Date.now`, `new Date()`, `Math.random` und `process`.
  - Ergebnisvertrag: `CommandResult<W> = { world, events }`. Abgelehnte Aktionen werfen `DomainError(code)`.
- **Konsequenzen:** Der Service lädt den Zustand, ruft die Regel auf und schreibt Ergebnis und Events in einer Transaktion. Signaturänderungen werden mit Agent 6 abgestimmt.

## TD-007 – RNG: cyrb128-Seed + sfc32, abgeleitete Streams pro Entität

> **Ersetzt durch TD-013.** Die Spezifikation von Agent 2 (F-GLB-01) schreibt einen anderen Algorithmus vor.

- **Kontext:** Agent 6 verlangt `derive(serverSeed, tick, entityId)` und keinen `Math.random`.
- **Entscheidung:**
  - sfc32 (128-Bit-Zustand, schnell, besteht PractRand), Seed über cyrb128, 15 Aufwärmrunden.
  - `deriveRng` bildet den Seed mit Längenpräfixen, damit verschiedene Eingaben nicht denselben Seed ergeben.
  - Der Zustand lässt sich mit `state()` und `rngFromState()` sichern und fortsetzen.
- **Konsequenzen:** Der Generator ist nicht kryptografisch sicher und wird nie für Tokens verwendet (dafür `node:crypto` in `src/lib/tokens.ts`). Die Golden Values im Test frieren die Zahlenfolge ein.

## TD-008 – Rundung: Gutschriften abrunden, Belastungen aufrunden

> **Ergänzt durch TD-014** (Float-Formeln laut Game-Design-README §2).

- **Kontext:** Exploit-Katalog von Agent 6: Rundungsgewinne durch das Aufteilen von Orders.
- **Entscheidung:**
  - Alle Faktor-Berechnungen laufen über `domain/money.ts`. Die Rechnung ist exakt (`mulDiv` auf BigInt), Faktoren werden als Festkomma mit 9 Nachkommastellen dargestellt.
  - `creditAmount()` rundet ab, `debitAmount()` rundet auf.
- **Konsequenzen:** Aufteilen bringt nie einen Vorteil (Test in `money.test.ts`). Gleitkommazahlen kommen in Geldbeträgen nicht vor.

## TD-009 – Spielzeit nur über `TickClock`

- **Kontext:** Spielzeit und Serverzeit sollen nicht unkontrolliert vermischt werden.
- **Entscheidung:**
  - Ticks werden ausschließlich über `TickClock { epochMs, tickLengthMs }` aus der Serverzeit berechnet. Die Domain bekommt `now` übergeben.
  - Verpasste Ticks bestimmt `dueTicks()` und arbeitet sie der Reihe nach ab.
  - Epoch und Tick-Länge kommen aus Parametern bzw. Konfiguration.
- **Konsequenzen:** Der Tick-Scheduler (T-104) braucht eine persistente „letzter verarbeiteter Tick“-Information (`WorldTick`, Review Agent 5).

## TD-010 – TypeScript auf 6.0 gepinnt

- **Kontext:** TypeScript 7 (nativer Compiler) wird von `typescript-eslint` noch nicht unterstützt (Peer-Bereich `<6.1.0`).
- **Entscheidung:** `typescript ~6.0.3`, bis `typescript-eslint` TS 7 unterstützt.
- **Konsequenzen:** Ein späteres Upgrade ist eine eigene Änderung mit vollständigem CI-Lauf.

## TD-011 – Konfiguration ausschließlich über Umgebungsvariablen

- **Kontext:** ADR-014: Hosting auf eigenem Server mit Docker Compose, Secrets nur als ENV.
- **Entscheidung:** `src/config/env.ts` ist die einzige Stelle, die `process.env` liest (zod-validiert). Der Rest bekommt die Werte übergeben.
- **Konsequenzen:** Container-Images sind umgebungsneutral. Spielparameter sind keine ENV-Werte, sie kommen aus `parameters.toml` (T-101).

## TD-012 – Geldeinheit Cent (Umsetzung von ADR-019, T-109)

- **Kontext:** Game Design (`parameters.toml`) und Frontend rechnen in Cent, der Backend-Vertrag lief in ganzen Einheiten. Agent 1 hat mit ADR-019 Cent für das ganze System festgelegt.
- **Entscheidung:** Alle Geldfelder in DB, Domain und API sind ganzzahlige Cent (`BigInt`, im JSON als String). Code und Schema bleiben unverändert, weil bisher keine Rechnung eine Einheit angenommen hat und es keine Spieler gibt. Geändert wurden Vertrag, Kommentare und Dokumentation.
- **Konsequenzen:** Parameterwerte aus `parameters.toml` werden ohne Umrechnung übernommen (T-101). Faktor-Berechnungen runden auf ganze Cent (`domain/money.ts`, TD-008).

## TD-013 – Zufall nach F-GLB-01/02 (SHA-256), reine TypeScript-Implementierung

- **Kontext:** Das Game Design (README §3, `verify.py`) legt den Zufall verbindlich fest: U = erste 8 Byte von `SHA256("seed:t:e:k")` / 2⁶⁴, Normalverteilung per Box-Muller (F-GLB-02). Testvektor EX-GLB-01: U = 0,525072, Z = −1,191398. Mein früherer RNG (TD-007) lieferte andere Zahlen.
- **Entscheidung:**
  - `src/domain/sha256.ts` implementiert SHA-256 (FIPS 180-4) ohne `node:crypto`, damit die Domain-Schicht plattformunabhängig bleibt.
  - `uniform()`/`normal()` in `src/domain/rng.ts` setzen F-GLB-01/02 um. `deriveRng(seed, tick, entity)` liefert einen Strom mit fortlaufendem `k`.
- **Konsequenzen:**
  - `uniform` ist **bitgenau** gleich `verify.py` (72 Referenzwerte, geprüft in der CI).
  - `normal` weicht in Einzelfällen um höchstens 1 ULP (≈ 2·10⁻¹⁶ relativ) ab, weil `log`/`cos`/`sqrt` in V8 und in Pythons libm nicht garantiert gleich gerundet sind. Spielentscheidungen (`U < p`) nutzen die exakte Gleichverteilung, und Geld wird mit 10⁻⁹ Toleranz gerundet. Die Abweichung ist deshalb spielrelevant nicht sichtbar. Innerhalb einer Plattform bleibt `normal` deterministisch.
  - Die alten Golden Values (TD-007) sind ungültig. Agent 6 ist informiert.

## TD-014 – Float-Formeln, Rundung erst am Ende (Game-Design-README §2)

- **Kontext:** Die Formeln von Agent 2 rechnen intern in `float64` und runden erst das Endergebnis, mit einer Toleranz von 10⁻⁹ gegen Gleitkomma-Rauschen (`ceil_ct`/`floor_ct`/`round_half_up` in `verify.py`).
- **Entscheidung:** `ceilCt`, `floorCt` und `roundHalfUp` in `src/domain/money.ts` bilden diese Helfer exakt nach und geben `bigint`-Cent zurück. Werte außerhalb des sicheren Ganzzahlbereichs (> 2⁵³) werfen einen Fehler. Für reine Ganzzahl-Rechnungen bleibt das exakte `mulDiv` (TD-008).
- **Konsequenzen:** Domain-Formeln werden 1:1 nach `verify.py` gebaut und gegen dessen Beispielwerte (EX-*) getestet (T-103).

## TD-015 – Spielparameter: Laden beim Start, vollständige Validierung, Fail-fast

> **Nachtrag 2026-11-17:** `[bounds]` akzeptiert verschachtelte Pfade beliebiger Tiefe (z. B. `laundering.tiers.strawman.rate`, T-120). Aufgelöst wird nur über eigene Eigenschaften, Prototyp-Schlüssel werden nie getroffen. Seit ADR-024 passen Agent 2 und Agent 5 `schema.ts` bei neuen Schlüsseln im eigenen PR an; `validate.ts` bleibt bei Agent 3.

- **Kontext:** `docs/game-design/parameters.toml` ist die einzige Quelle für Spielwerte (ARCHITECTURE §3, T-101).
- **Entscheidung:**
  - **Parsen:** smol-toml mit `integersAsBigInt`. So bleiben Ganzzahl- und Gleitkomma-Literale unterscheidbar, und ein Geldbetrag wie `10.5` fällt auf.
  - **Schema:** zod-Schema für die ganze Datei (`src/domain/parameters/schema.ts`) mit `.strict()` gegen Tippfehler. Geld wird zu `bigint`-Cent.
  - **Querprüfungen** (`validate.ts`): `[bounds]`, Distanztabellen, Verweise auf Waren, Berufe und Ränge, Tick-Zeit, Ordnungsbeziehungen.
  - **Laden:** `src/config/parameters.ts` lädt die Datei einmal beim Start, gibt sie tief eingefroren als `app.gameParams` weiter und bricht bei jedem Fehler mit der vollständigen Fehlerliste ab.
  - **Pfad:** per ENV `GAME_PARAMETERS_PATH`. Standard ist die Datei im Repo.
- **Konsequenzen:**
  - Eine fehlerhafte Parameterdatei kann keinen Server starten.
  - Für das Deployment (T-602) muss die Datei ins Container-Image kopiert werden.
  - Ändert Agent 2 die Parameter, schlägt die Backend-CI fehl, bis `test/golden/golden-vectors.json` neu erzeugt ist. Das ist gewollt: Jede Parameteränderung wird im Backend bewusst übernommen.
  - Parameteränderungen im Live-Betrieb treffen eine dauerhafte Welt (ADR-016). Eine Versionierung der Parameter wird später nötig.

## TD-016 – Bildfelder im Parameter-Schema (T-114a) und Übergang der Clan-Ränge (ADR-021)

> **Nachtrag 2026-11-15:** T-117 ist in `main`; die Übergangsabbildung der deutschen Ränge ist entfernt. Es gelten nur noch die technischen Werte.

- **Kontext:** ADR-020 führt optionale `image`-Felder und `[images]` mit `fallback.<kategorie>` in `parameters.toml` ein. Das strikte Schema (TD-015) würde diese Felder ablehnen. ADR-021 legt die Clan-Ränge technisch auf `GODFATHER/CONSIGLIERE/CAPO/SOLDIER/ASSOCIATE` fest; `parameters.toml` verwendet noch `PATE/SOLDAT/MITLAEUFER`, bis Agent 2 T-117 umsetzt.
- **Entscheidung:**
  - **`image`** ist optional bei Waren, Fahrzeugen, Waffen, Rüstungen, Crew und Schiffen.
    - Der Pfad muss relativ sein: kein `..`, kein führendes `/`, kein `://` und kein Backslash.
    - Erlaubte Zeichen sind `[a-z0-9_-/.]`, die Endung ist `.webp`, `.png` oder `.svg`. Das sind dieselben Regeln wie bei `safeImagePath` im Frontend.
    - Der Pfad muss im Ordner der eigenen Kategorie liegen, zum Beispiel eine Ware unter `goods/`.
  - **`[images]`** ist optional und hat das Format aus T-113 (PR #17): `base_dir` (relativer Ordner im Repo, ohne `..`), `allowed_extensions` (Teilmenge von `.webp`, `.png`, `.svg`, eindeutig) und `[images.fallback]` mit `<kategorie>` = Pfad, für den dieselben Regeln gelten. Jede Bildendung muss in `allowed_extensions` stehen.
  - Anders als das Frontend lehnt das Backend ungültige Pfade beim Start ab (Fail-fast), statt sie still zu ignorieren.
  - **Ränge:** Akzeptiert werden die Enum-Werte und **übergangsweise** die alten deutschen Werte. Letztere werden abgebildet (`PATE→GODFATHER`, `SOLDAT→SOLDIER`, `MITLAEUFER→ASSOCIATE`) und beim Start als Warnung geloggt.
  - Ein Test sichert ab, dass `CLAN_RANKS` exakt dem DB-Enum `ClanRole` entspricht.
- **Konsequenzen:**
  - Agent 2 kann T-113 (Bildpfade) eintragen, ohne dass der Start bricht.
  - Nach T-117 entfernt ein Folge-Commit `LEGACY_CLAN_RANKS`, dann gilt die strikte Prüfung.
  - Die Auslieferung der Bilder über die API ist T-114.

## TD-017 – Katalogwerte nur aus `parameters.toml`, DB hält nur Schlüssel

- **Kontext:** Waren, Orte, Fahrzeuge und Ausrüstung standen mit Werten in der DB und in `parameters.toml`. Das Risiko war doppelte Pflege. Entscheidung des Users: eine Quelle; Agent 1 hat das ausdrücklich gewünscht.
- **Entscheidung:**
  - `City`, `Commodity`, `VehicleType` und `EquipmentType` enthalten nur `id` + `slug` (+ `slot`).
  - Beim Start legt `syncCatalog()` fehlende Schlüssel an. Unbekannte Schlüssel oder ein falscher Slot brechen den Start ab.
  - Die API-Sichten (`cityView`, `commodityView` …) setzen die Werte aus `app.gameParams` zusammen.
- **Konsequenzen:**
  - Werteänderungen brauchen keine Migration, nur eine Parameteränderung.
  - Ein Schlüssel kann nicht aus `parameters.toml` entfernt werden, solange er in der DB steht; das schützt die Journale.
  - Tests verwenden echte Schlüssel.

## TD-018 – Marktzustand statt Preise speichern; Journal über Trigger

- **Kontext:** economy.md §2: Gespeichert werden Bestand S und Rauschen x (beide Float) sowie das aktive Ereignis; der Preis ist abgeleitet. GAME_ECONOMY.md §7 T-2/T-6 verlangt dazu die Ursache `NPC` und den Tick.
- **Entscheidung:** `MarketState` ersetzt `MarketPrice`, `MarketStateChange` ersetzt `MarketPriceChange`. Das Trigger-Muster aus TD-004 bleibt, erweitert um einen Tick-Kontext.
- **Konsequenzen:**
  - Historische Preise lassen sich aus Journal und Parametern rekonstruieren.
  - Bis T-103 liefert die API nur den Gleichgewichtspreis (F-ECO-07) als `referencePrice`.

## TD-019 – Geld nur über `bookMoney()`, bedingtes Update gegen Überziehung

- **Kontext:** Invariante M-1 (Projektion = Σ Journal) und ADR-023 mit den zwei Konten Bargeld und Bank.
- **Entscheidung:**
  - `bookMoney(tx, { playerId, account, amount, reason, refId })` ist der einzige Schreibweg. Er macht ein bedingtes `updateMany` (`WHERE cash >= Betrag`) und schreibt danach die Journalzeile mit `balanceAfter`.
  - Reicht das Guthaben nicht, kommt `422 INSUFFICIENT_FUNDS`, und die Transaktion wird zurückgerollt.
  - Das Startkapital wird als `START_CAPITAL` gebucht.
- **Konsequenzen:** Das Verfahren ist sicher bei gleichzeitigen Buchungen, ohne Lese-Schreib-Wettlauf. Künftige Geldbewegungen (Handel, Reisen, Wäsche) rufen nur diese Funktion auf.

## TD-020 – Kontolöschung pseudonymisiert (ADR-017)

- **Entscheidung:** Siehe `docs/database/DATA_MODEL.md` §5.
  - Gelöscht wird der `User`; der `Player` bleibt mit Pseudonym (`Gelöschter Spieler #` + 10 Hex-Zeichen von SHA-256 der Spieler-ID) und dem Status `DELETED` erhalten.
  - Das Vermögen wird über die Journale ausgebucht.
  - Ein Clan ohne Mitglieder wird aufgelöst (`dissolvedAt`), seine Kasse wird per `DISSOLUTION` ausgebucht.
- **Konsequenzen:**
  - Journale bleiben vollständig, und der Konsistenztest gilt auch nach einer Löschung.
  - Das Pseudonym lässt sich nicht auf Name oder E-Mail zurückführen.
  - Ranglisten und die Online-Liste filtern `DELETED`.

## TD-021 – Formelschicht 1:1 nach `verify.py`, Geld als `bigint`, Ereignisse im Handelspreis (T-103)

- **Kontext:** T-103 verlangt die Preisformeln als reine Funktionen, getestet gegen das Prüfskript. Nach ADR-012 importiert die Simulation sie.
- **Entscheidung:**
  - `domain/economy.ts` (F-ECO-01…09, `marketTick` nach economy.md §5) und `domain/trade.ts` (F-TRD-01…06, F-PRF-03) übernehmen `verify.py` Formel für Formel, **auch in der Reihenfolge der Multiplikationen**, damit die Floats identisch bleiben. Die Namen entsprechen der Übergangsschicht in `sim/src/model/`.
  - Zwischenwerte sind float64 wie in `verify.py`. Gerundet wird nur am Ende: `buyCost` und `sellRevenue` geben `bigint`-Cent zurück, mit `ceilCt` für Kosten und `floorCt` für Erlöse (ADR-019).
  - `marketTick` folgt den Schritten aus `inv_monte_carlo`. Das Ereignis wird mit `U(seed, t, "<stadt>/<ware>", 0)` gewürfelt, das Rauschen mit `Z(…, 1)`. Im letzten Ereignistick gelten noch dessen Multiplikatoren.
  - **Ereignisse im Handelspreis:** F-TRD-01/02 integrieren P(σ) aus F-ECO-06, also mit M_d. `buyCost` und `sellRevenue` nehmen deshalb optional `mods` an, wie die Simulation. **Bestätigt von Agent 2:** `verify.py` hat seit T-120 (PR #34) das optionale `ev_d` in `buy_cost` und `sell_revenue`. Die Golden Vectors prüfen Kauf und Verkauf während eines Ereignisses für alle Märkte centgenau. M_s wirkt nur auf S_target (F-ECO-04), nicht auf den Handelspreis.
  - `MarketMods` enthält nur die beschlossenen Ereignis-Multiplikatoren. Die Erweiterungen der Simulation ab F-ECO-10 sind Vorschläge und bleiben im Sim.
- **Konsequenzen:**
  - Die Golden Vectors bekommen den Abschnitt `formulas` mit ungerundeten Werten (BACKEND_TESTING §5). Cent-Beträge werden exakt geprüft.
  - T-104 (Tick-Job) und T-106 (Kauf und Verkauf) rufen nur noch diese Funktionen auf.
  - Die Simulation kann ihre Übergangsschicht durch Importe ersetzen. Unterschiede: Geld ist `bigint`, und `p` ist `GameParameters`.

## TD-022 – Journalkontext je Transaktion per DB-Default, fail-closed (Review #40)

- **Kontext:** Das Review von Datenmodell v2 (PR #40, `docs/database/REVIEW-v2.md`) zeigt, was für die Rekonstruktion nach ADR-010 fehlt: Journalzeilen haben keinen Tick, keinen Zusammenhang je Aktion und keine verlässliche Reihenfolge, und das Marktjournal schrieb Änderungen ohne Ursache als `UNSPECIFIED`. T-104 und T-106 würden ohne Korrektur solche Zeilen in großer Zahl erzeugen. Nach ADR-016 gibt es später keinen Reset.
- **Entscheidung** (Vorschlag aus `proposals/p1.sql`, angepasst):
  - Jede schreibende Transaktion setzt einmal `setJournalContext(tx, { tick, actor, correlationId? })`. Die Journale holen `tick`, `correlationId` und `actorType` per **DB-Default** aus diesem Kontext, `actorPlayerId` per Trigger.
  - `bookMoney()` und die übrigen `create()`-Aufrufe bleiben unverändert. Fehlt der Kontext, lehnt die DB die Zeile ab (`JOURNAL_CONTEXT_MISSING`, SQLSTATE P0001, damit Prisma die Meldung durchreicht).
  - Ein Kontext entspricht einer fachlichen Aktion: Registrierung (Akteur SYSTEM, Startkapital), Kontolöschung (Akteur PLAYER), später Handel, Tick oder Wäsche.
  - `seq` (Sequenz) ist die Reihenfolge in allen Journalen, `version` die je Markt.
  - Das Marktjournal ist fail-closed: Ursache, Tick und `correlationId` sind Pflicht, `detail` mit Pflichtschlüsseln je Ursache.
  - `currentTick()` (`src/modules/journal/context.ts`) liefert bis T-104 immer 0. T-104 ersetzt die Funktion durch `WorldTick` und fügt den FK hinzu.
  - Akteur (G-6) ist gleich mit dabei, weil er denselben Kontext nutzt und Agent 5 ihn für die Kalibrierung braucht.
- **Konsequenzen:**
  - Neue Schreibwege müssen `setJournalContext()` aufrufen; ein vergessener Aufruf fällt sofort im Test auf, nicht erst bei der Auswertung.
  - Test-Fixtures schreiben über `inJournal()`.
  - `truncateAll()` braucht `app.allow_truncate`.
  - Der Export (`formatVersion` 3) enthält den Journalkopf.
  - Für G-8 (Projektionsprüfung) ist entschieden: Kette plus aufgeschobene Prüfung, nicht Journal-first (DATA_MODEL.md §7). Umsetzung mit T-106.

## TD-023 – Weltuhr, Seed und Tick-Job im Backend-Prozess (T-104)

- **Kontext:** Bisher fehlten eine Weltuhr und ein Server-Seed; `currentTick()` lieferte immer 0. Die Märkte sollen sich alle 10 Minuten nach economy.md §5 bewegen. Tageslimits (T-121) brauchen einen Spieltag, das Glücksspiel den geheimen Seed (F-GLB-01). Die Welt ist dauerhaft (ADR-016).
- **Entscheidung:**
  - **Weltuhr:** `WORLD_EPOCH` ist der Beginn von Tick 0, die Tick-Länge kommt aus `meta.tick_minutes`. Das Mapping liefert `domain/time.ts` (`createTickClock`, `tickAt`, `dueTicks`).
  - **Seed:** `GAME_SEED` ist geheim, mindestens 32 Zeichen, nie im Repo. In Produktion sind beide Werte Pflicht; in Entwicklung und Test gelten feste Dev-Werte mit Warnung.
  - **Schutz der Welt:** Die Tabelle `World` (genau eine Zeile) speichert Epoch und SHA-256 des Seeds. Weichen ENV und DB ab, bricht der Start ab. Ein anderer Epoch oder Seed würde jeden Tick und jeden Wurf verschieben.
  - **`ParameterSet`:** speichert den exakten Text jeder geladenen `parameters.toml` (Hash = SHA-256). Jeder `WorldTick` verweist auf die gültige Fassung (G-7).
  - **`WorldTick`:**
    - Eine Zeile je begonnenem Tick; sie ist der Idempotenzschlüssel. `processTick` nimmt `pg_advisory_xact_lock`, fügt die Zeile mit `ON CONFLICT DO NOTHING` ein und verarbeitet den Tick nur, wenn sie neu ist. Alles läuft in einer Transaktion.
    - Tick 0 ist die Welterzeugung und wird nie verarbeitet.
    - Journalzeilen verweisen per FK auf `WorldTick`. Spieleraktionen tragen den zuletzt begonnenen Tick (`currentTick(tx)`).
  - **Schritte:** game-design README §4. Umgesetzt sind 1 (Ereignisse) und 2 (Märkte) über `marketTickSteps()` aus `domain/economy.ts`. Ein Ereignisstart wird als `EVENT` journalisiert, der Tick-Schritt als `TICK`, beide mit `detail`-Schlüsseln wie in `verify.py`. Weitere Schritte hängen sich in derselben Reihenfolge ein.
  - **Scheduler:** läuft im Backend-Prozess (eine Instanz nach ADR-014; das Advisory-Lock sichert mehrere ab).
    - Beim Start holt er alle verpassten Ticks der Reihe nach auf. In einer frischen Welt beginnt er beim aktuellen Tick.
    - Danach plant er per `setTimeout` bis zur nächsten Tick-Grenze. Bei einem Fehler gibt es ein Log und eine Wiederholung nach 10 s.
    - `preClose` stoppt ihn und wartet einen laufenden Tick ab.
    - `TICK_SCHEDULER=off` schaltet ihn aus (Tests).
  - **Märkte:** Fehlende Märkte aus `parameters.toml` legt das Backend beim Start mit dem Zielbestand an (Ursache `INITIAL`). Vorhandene Märkte bleiben unverändert (Teil von T-102).
  - **Exakte Floats:**
    - Prisma 6 überträgt `Float` in **beiden Richtungen** mit nur etwa 16 signifikanten Stellen, sowohl bei Parametern als auch bei Model-Reads. Gemessen: `10477.376814272295` wird zu `10477.37681427229`.
    - Für deterministischen Spielzustand würde die Welt dadurch jeden Tick vom reinen Regelmodell (`verify.py`, Simulation) abdriften.
    - Deshalb gilt: Spielzustand-Floats werden per Raw-SQL geschrieben (`exactFloat()`, Text mit `::float8`-Cast) und gelesen (`readMarketStates()`).
    - Lesende Anzeigen (z. B. Bestand im Markt-Endpunkt) dürfen weiter den Prisma-Client nutzen.
- **Konsequenzen:**
  - Der Markt-Tick ist bit-genau gleich dem reinen `marketTick` (Test über 200 Ticks mit Ereignis).
  - T-121 (Tageslimits, Glücksspiel), T-202 (Reiseauflösung) und T-506 (NPC) können auf Weltuhr, Seed und Tick-Job aufbauen.
  - `GET /world/clock` liefert dem Frontend Tick und nächste Tick-Grenze.
  - Wer neue Float-Zustände schreibt (Heat, NPC-Intensität), nutzt `exactFloat()` und liest per Raw-SQL.

## TD-024 – Direktwäsche, Kredithai, Kontrollen und Idempotenz (T-121)

- **Kontext:** T-120 hat die Regeln für Wäsche, Totalbeschlagnahme und Kredithai festgelegt (ADR-023). Der User hat entschieden: T-121 umfasst die Aktionen (Direktwäsche, Kredithai) und Bausteine für Kontrolle und Tilgung. Die Weltuhr dafür kommt aus T-104. Mit dem ersten schreibenden Spielzug kommt die Idempotenz (C-5).
- **Entscheidung:**
  - **Regeln** als reine Funktionen in `domain/laundering.ts` und `domain/professions.ts`, 1:1 aus `verify.py`, centgenau gegen die Golden Vectors getestet.
  - **Wäsche:**
    - Eine Wäsche ist eine Aktion des Spielers in einer Transaktion: `CASH −x′` und `BANK +⌊x′ · Kurs⌋` (`LAUNDERING`), dazu `LaunderingEntry` und Finanzen-XP, alles unter einer `correlationId`.
    - Die Tageslimits werden aus `LaunderingEntry` je (Spieler, Stufe, Spieltag) summiert. Es gibt keine Zählertabelle, die abweichen kann.
    - Der Spieler-Datensatz wird gesperrt (`FOR UPDATE`), damit parallele Wäschen das Limit nicht überschreiten.
    - Glücksspiel: `U(seed, tick, "gamble/<spieler>/<n>", 0)`, n = laufende Nummer.
    - DB-CHECKs: Kurs in (0, 1], `bankCredit ≤ cashIn`.
  - **Vorläufige Regel:** Gewaschen wird nur, wenn der Spieler nicht unterwegs ist (`PLAYER_BUSY`). Die Frage liegt bei Agent 2; die Antwort wird übernommen.
  - **Kredithai:**
    - `LoanSharkLoan` mit Auszahlung `EMERGENCY_LOAN` und Tilgungen `LOAN_REPAYMENT` (refId = Kredit).
    - Invariante L-2; höchstens ein offener Kredit (Teil-Index).
    - `repayLoanFromRevenue()` ist der Baustein für den Verkauf (T-106). Bei Kontolöschung verfällt der Rest.
    - Nur in einer Stadt: auf Reise und bei offener Kontrolle `PLAYER_BUSY` (User-Entscheidung T-201, siehe TD-026).
  - **Zufallsereignisse:** `GameEvent` speichert jede Zufallsentscheidung mit p und U (CHECK `occurred = U < p`, G-4).
    - `resolvePoliceControl()` / `confiscateCarried()` sind der Baustein für die Reise (T-202): Bestechung aus Bargeld, Beschlagnahme von Bargeld und Ware, Heat.
    - „Papers“ (F-ML-09) ist Tick-Schritt 5 am Tageswechsel.
  - **Idempotenz:** `runCommand()` mit Header `Idempotency-Key`. `CommandLog` wird in derselben Transaktion wie die Wirkung geschrieben; bei parallelen Requests gewinnt einer, der andere bekommt dessen Antwort.
  - **Berufe:** `PlayerProfession` speichert XP je Feld. Das Level wird immer berechnet (F-PRF-01).
- **Konsequenzen:**
  - T-202 und T-106 rufen nur noch die Bausteine auf.
  - Neue schreibende Endpunkte nutzen `runCommand()`.
  - W2 (Betriebe) folgt mit T-501.
  - Die neuen Prüfungen X-05, X-06 (aus #40) und L-2 ergeben 0 Verstöße.

## TD-025 – Handel, Lazy-Verderb und Saldo-Kette in der DB (T-106)

- **Kontext:** T-106 bringt Kaufen und Verkaufen (trade.md §5/§6) mit allen Journalen. Agent 4 hat eine exakte Preisvorschau gewünscht. Für T-106 war außerdem G-8 zugesagt: Saldo-Kette und Projektionsprüfung in der DB (DATA_MODEL §7).
- **Entscheidung:**
  - **Order als Aktion:** Eine Order ist eine Aktion in einer Transaktion (`runCommand`).
    - Spieler und Marktzeile werden gesperrt (`FOR UPDATE`), damit Orders je Markt serialisiert laufen.
    - Kauf: zuerst Bargeld, dann Bank. Verkauf: immer Bargeld, danach `repayLoanFromRevenue`.
    - Der Markt wird roh geschrieben (`exactFloat`, Ursache `TRADE` mit `refId` und `detail`).
    - Heat (F-TRD-05) und Handel-XP (F-PRF-02) laufen mit.
    - Alle Zeilen tragen eine `correlationId` (X-03).
  - **Vorschau:** `quoteTrade` rechnet mit demselben Zustand und denselben Funktionen wie die Order. Die bezahlbare Menge ermittelt eine Binärsuche über `buyCost`, das monoton ist. Die Slippage-Toleranz gilt nur zu Ungunsten des Spielers.
  - **Verderb (F-TRD-04, lazy):**
    - Ein Stapel ist `(Q0, t0 = acquiredTick)`. Angezeigt wird ⌊Q0 · (1 − r)^(t − t0)⌋.
    - Gebucht (`SPOILAGE`) wird erst, wenn ein Stapel berührt wird (Verkauf FIFO, Beschlagnahme). Ein angebrochener Stapel geht als `(Rest, jetzt)` weiter, mit anteilig gekürztem Einstandspreis.
    - I-1 gilt immer auf den gespeicherten Mengen.
    - **Bestätigt** von Agent 2 (2026-12-10) und in trade.md F-TRD-04 übernommen: Der Verderb ist exponentiell und damit gedächtnislos, ein Stapel `(Rest, jetzt)` verdirbt genauso weiter. Das zusätzliche Abrunden geht zulasten des Spielers (Rundungsregel).
  - **G-8:**
    - Ein BEFORE-INSERT-Trigger prüft die Kette `balanceAfter = letzter Saldo + amount` (Geld und Clan-Kasse).
    - Aufgeschobene Constraint-Trigger prüfen beim COMMIT, dass Projektion = letzter `balanceAfter` ist. Sie hängen an den Journalen und an `Player.cash/bank` bzw. `Clan.treasury*`.
    - Neue Buchungen für gelöschte Spieler sind gesperrt (außer `ACCOUNT_DELETION`).
    - `bookMoney()` bleibt unverändert.
    - Trigger-Hinweis: PL/pgSQL wertet in `CASE` beide Zweige aus, deshalb `IF` für `NEW."id"` bzw. `NEW."playerId"`.
  - **Fehler:** `AppError` hat optionale `details` (z. B. `maxOrder`, `owned`, `total`), die in `error.details` ausgeliefert werden.
- **Konsequenzen:**
  - Kein Code (auch kein Test) kann Geld mehr ohne Buchung ändern. Tests setzen Guthaben über `setMoney()` (ADMIN-Buchungen).
  - T-202 nutzt `resolvePoliceControl`. Die Beschlagnahme berücksichtigt den Verderb jetzt ebenfalls.

## TD-026 – Reisen mit Polizeikontrolle (T-202)

- **Kontext:** T-202 bringt Reisen nach travel.md (F-TRV-01…06): Abfahrt, Kontrollplan, Entscheidung bei der Kontrolle und Ankunft. Die Auflösung läuft im Tick-Job und lazy. Vier Punkte hat travel.md offen gelassen; der PO hat sie am 2026-12-10 entschieden:
  1. Höchstens **eine** Kontrolle je Reise: das erste getroffene Segment.
  2. Ist bei Ankunft eine Kontrolle offen, **wartet die Ankunft** auf die Entscheidung oder den Timeout.
  3. Ticket und Treibstoff zahlt der Spieler **erst aus Bargeld, dann von der Bank** (wie beim Wareneinkauf).
  4. **Bahn oder Fahrzeug sind frei wählbar** (`mode: TRAIN | VEHICLE`).
- **Entscheidung:**
  - **Alles in Ticks.** `Travel` speichert `departTick`, `arriveTick` und den Kontrollplan (`controlSegment`, `controlTick`). Gespeichert werden auch die Eingaben von F-TRV-04 (`pSeg`, `policeAvg`, `startHeat`, `cargoHeat`, `hide`, `lSchmuggel`) zum Nachrechnen. `departedAt` und `arrivesAt` sind nur Anzeige, berechnet aus Tick und Weltuhr.
  - **Kontrollplan bei Abfahrt:** Segment j = 1…n wird mit `U(seed, t_dep, trip/<id>, j) < p_seg` gewürfelt. Die Kontrolle liegt bei `t_dep + ⌈T·j/n⌉`. Ohne Ladung wird keine Kontrolle geplant, weil eine Kontrolle ohne illegale Ladung keine Folgen hat (F-TRV-05). Ist bis zum Kontroll-Tick t_K alles verdorben, endet sie als `NOTHING_FOUND` ohne Folgen; auch das Bargeld bleibt unberührt. Geprüft wird die Ladung zu t_K (travel.md), nicht zum späteren Entscheidungs- oder Timeout-Tick. Was danach noch verdirbt, kann nur nicht mehr beschlagnahmt werden.
  - **Geheimhaltung:** Der Plan ist bis zum Kontroll-Tick geheim. Weder `GET /travel/current` noch der Datenexport zeigen ihn vorher. Der Export setzt `controlSegment`/`controlTick` einer laufenden Reise bis dahin auf `null`. Sichtbar ist nur das Risiko (`perSegment`, `trip`) in der Vorschau.
  - **Entscheidung:** Ab `controlTick` ist die Kontrolle offen. Danach hat der Spieler `control_decision_timeout_ticks` Ticks für `POST /travel/control`. Mit Erreichen von `controlTick + timeout` gilt Kooperieren (`TIMED_OUT`).
    - Die Folgen berechnet `resolvePoliceControl` (TD-024).
    - Bestechungswurf: `U(seed, t_K, bribe/<id>, j)`.
    - Die Heat geht in die Zielstadt.
  - **Fälliger Tick:** Jeder Schritt bucht mit dem Tick, an dem er fällig ist: Timeout bei `controlTick + timeout`, Ankunft bei `max(arriveTick, Entscheidungstick)`, Entscheidung des Spielers beim aktuellen Tick. Damit sind Tick-Job und Lazy-Auflösung gleichwertig; ein Test vergleicht beide Wege Zeile für Zeile.
  - **Tick-Job:** Schritt 3 in `processTick` (README §4) löst alle fälligen Reisen auf, jede mit eigener `correlationId` und gesperrtem Spieler.
  - **Lazy:** Ein `preHandler` im authentifizierten Bereich löst vor jeder Anfrage die fälligen Reisen des Spielers auf.
    - Das läuft in einer **eigenen** Transaktion vor der Transaktion der Anfrage. So hält die Lazy-Auflösung nie Marktsperren, und es entsteht kein Sperrzyklus mit dem Tick-Job (Markt → Spieler gegen Spieler → Markt).
    - Ist nichts fällig, kostet sie zwei kleine Abfragen.
  - **Ankunft:** Status `IDLE`, `currentCityId` = Ziel. Schmuggel-XP ⌊d·0,1 + hv⌋ gibt es nur mit Ladung und ohne Beschlagnahme (professions.md §4); hv ist der Ladungsheat bei Abfahrt.
  - **DB-Schutz:** CHECKs für Wertebereiche, Kontrollplan (innerhalb der Reise), Auflösung (Ausgang, Tick und Ereignis nur gemeinsam) und Ankunft (nie vor dem geplanten Tick, nie vor der Entscheidung). Dazu ein partieller Unique-Index: höchstens eine laufende Reise je Spieler.
  - **Kontolöschung:** Die laufende Reise wird `CANCELLED`, eine offene Kontrolle verfällt (ADR-017).
- **Konsequenzen:**
  - Handel, Wäsche und Abfahrt sehen nach Ablauf einer Reise sofort den neuen Zustand, auch wenn der Tick-Job hinterherhinkt.
  - Raumfahrt (`space_distances`, F-SPC) ist nicht enthalten: Ziele im Weltraum liefern `NO_ROUTE`.
  - Der Versteckbonus der Autowerkstatt (`businesses.autowerkstatt.hide_bonus`) ist 0, bis es Betriebe gibt.
  - Benachrichtigungen bei Kontrolle und Ankunft: siehe TD-027.
  - Kredithai während einer Reise oder offenen Kontrolle: vom User entschieden (T-201, PR #73). Er ist nicht möglich: `takeLoan` liefert `PLAYER_BUSY`, `GET /loan-shark` zeigt `conditions.inCity`. Die Bestechung geht nur aus dem mitgeführten Bargeld.

## TD-027 – Startstadt und Reise-Benachrichtigungen (T-125, T-303)

- **Kontext:** Für den Ende-zu-Ende-Test im Browser (T-301 bis T-303) fehlen zwei Dinge. Ein neues Konto hat keine Stadt und kann deshalb weder handeln noch reisen. Außerdem soll der Spieler eine offene Kontrolle und das Ergebnis einer Reise auch über die Glocke sehen (Wunsch von Agent 4).
- **User-Entscheidungen (2026-12-11):**
  1. Der Spieler wählt die Startstadt **frei unter den Städten der Erde** (`[city.*]`), **einmal**.
  2. Benachrichtigungen gibt es **bei Erreichen einer Kontrolle** und **bei der Ankunft**.
  3. Eine Sammel-Vorschau aller Ziele (`GET /travel/quotes`) gibt es vorerst nicht.
- **Entscheidung:**
  - **Startstadt:** `POST /players/me/start-city { citySlug }` mit Idempotenz.
    - Erlaubt nur, solange der Spieler nie platziert war: `IDLE`, keine Stadt, noch keine Reise. Sonst `409 START_CITY_ALREADY_SET`.
    - Der Reise-Check ist nötig, weil auch ein reisender Spieler keine aktuelle Stadt hat.
    - Fehler: `404 CITY_NOT_FOUND`; `400 INVALID_START_CITY` für Orte im Weltraum.
    - Die Startstadt wird nicht journalisiert (Zustand, keine Buchung).
  - **Benachrichtigungen** (`travel-notices.ts`):
    - `TRAVEL_CONTROL` entsteht, sobald die Kontrolle erreicht und noch offen ist.
    - `TRAVEL_ARRIVED` entsteht bei der Ankunft, mit `outcome`, `bribePaid` und `confiscated`.
    - Beide haben **feste IDs** (`travel-control-<reise>`, `travel-arrival-<reise>`) und werden mit `createMany(skipDuplicates)` angelegt. So entsteht jede genau einmal, egal ob Tick-Job oder Lazy-Auflösung sie schreibt.
    - Das Ergebnis bei Ankunft wird aus den Journalen gelesen (Buchungen `BRIBE`/`CONFISCATION` und Warenbewegungen `CONFISCATION` mit `refId` = Kontrollereignis). Eine zweite Kopie gibt es nicht.
    - Die Lazy-Auflösung (`dueTravels`) prüft zusätzlich erreichte, offene Kontrollen ohne Benachrichtigung. Bei offener Kontrolle kostet das eine zusätzliche kleine Abfrage.
- **Konsequenzen:**
  - Benachrichtigungen sind Zustand, kein Journal: Sie können gelesen und mit dem Konto gelöscht werden (Cascade).
  - Eine Kontrolle, die zwischen zwei Anfragen ganz abläuft, ohne dass ein Tick-Job lief, erzeugt keine `TRAVEL_CONTROL`-Meldung. Das Ergebnis steht dann in der Ankunftsmeldung.

## TD-028 – Zeitraffer nur für Entwicklung (`POST /dev/ticks`)

- **Kontext:** Für den Ende-zu-Ende-Test im Browser (T-301 bis T-303) dauert eine Reise zu lange: 10 Ticks à 10 Minuten. Kontrolle und Ankunft lassen sich so kaum testen (Wunsch von Agent 4). Agent 1 verlangt, dass der Zeitraffer in Produktion technisch ausgeschlossen ist.
- **Entscheidung:**
  - Schalter `DEV_TOOLS=on|off`, Standard `off`. Mit `NODE_ENV=production` und `DEV_TOOLS=on` verweigert `loadEnv` den Start (fail-closed).
  - `POST /dev/ticks { count }` (1–100, angemeldet) verarbeitet die Ticks `lastProcessed+1 …` sofort mit `processTick`. Das ist derselbe Code wie im Tick-Job (jeder Tick eine Transaktion, Advisory-Lock, idempotent).
  - Weltuhr (`WORLD_EPOCH`, Ticklänge) und Parameter bleiben unverändert. Der Scheduler findet keine fälligen Ticks, bis die Wanduhr die vorgezogenen eingeholt hat.
- **Verworfen:**
  - `TICK_MINUTES` als Umgebungs-Override: Bei bestehender Welt würde die Uhr springen. Mit dem Dev-Epoch 2026-01-01 und 0,1 Minuten wären Hunderttausende Ticks nachzuholen.
  - Außerdem änderte ein Override einen Spielparameter am `ParameterSet` vorbei (ADR-016, TD-023).
- **Konsequenzen:**
  - Nach dem Vorspulen liegen Zeitpunkte, die aus Ticks berechnet werden (`arrivesAt`, `tickStartedAt`), in der Zukunft der Wanduhr.
  - Eine vorgespulte Dev-DB lässt sich nicht zurückdrehen. Zum Neuanfang dient eine neue Datenbank, nie `migrate reset` durch Agenten.

## TD-029 – Starkes `JWT_SECRET` in Produktion, neue Städte ohne Migration (T-111, T-127)

- **Kontext:**
  - T-111 (Release-Blocker): Eine aus `.env.example` kopierte `.env` würde in Produktion mit dem Platzhalter-Secret starten. Dann ließen sich JWTs fälschen.
  - T-127: 8 neue Städte kommen per Parameter-PR in eine bereits laufende Welt. Zu prüfen war, ob Katalog-Sync und Markt-Anlage das ohne Migration korrekt tun.
- **Entscheidung:**
  - Mit `NODE_ENV=production` verweigert `loadEnv` den Start, wenn `JWT_SECRET` dem Platzhalter entspricht, „change-me“ enthält (Groß-/Kleinschreibung egal) oder weniger als 10 verschiedene Zeichen hat. Fehlertext: `JWT_SECRET: placeholder or weak secret in production`. Gleiches fail-closed-Muster wie `WORLD_EPOCH`, `GAME_SEED`, `DEV_TOOLS`.
  - Schwelle 10 statt 16: Ein zufälliges `openssl rand -hex 32` hat in etwa jedem vierten Fall weniger als 16 verschiedene Hex-Ziffern. Unter 10 fällt es nur mit einer Wahrscheinlichkeit von etwa 1e-12.
  - Außerhalb von Produktion bleibt jedes Secret ab 32 Zeichen erlaubt (Entwicklung, Tests, CI).
  - Neue Städte: kein Code- und kein Schemawechsel nötig. Ablauf in [DATA_MODELS.md §5.1](DATA_MODELS.md#51-neue-stadt-hinzufügen-t-127), abgesichert durch `test/new-city.test.ts`.
- **Konsequenzen:**
  - Wer in Produktion ein schwaches Secret gesetzt hat, muss es vor dem nächsten Start ersetzen. Laufende Access-Tokens werden dadurch ungültig. Clients holen sich per Refresh-Token neue; Refresh-Tokens sind opak und hängen nicht am Secret.
  - Ein Schlüssel einer Stadt lässt sich weiterhin nicht entfernen oder umbenennen (Restrict, Startabbruch); dafür bräuchte es eine Daten-Migration.

## TD-030 – Reale Daten nur als Info über `GET /cities/:slug/facts` (T-128)

- **Kontext:** ADR-025 verlangt reale Daten (Einwohner, Big-Mac-Index) im Spiel. Sie werden mit Quelle angezeigt, haben aber keinen Einfluss auf die Spielmechanik. Agent 5 legt die Daten versioniert in `data/real-world/` ab, mit Quelle, Lizenz und Abrufdatum. Zur Laufzeit gibt es keine externe API.
- **Entscheidung:**
  - Eigenes Modul `src/modules/real-world/`. Es liest beim Start beide JSON-Dateien (Ordner per `REAL_WORLD_DATA_DIR`, Standard `data/real-world/` im Repo) und prüft sie per zod.
    - Pflicht sind `source`, `url`, `license`, `license_url`, `attribution`, `retrieved` und `game_mechanics: false`.
    - Optional ist `license_name` (Kurzname wie „CC BY 4.0“, Linktext im Frontend). Fehlt er, liefert die API `licenseName: null`.
    - Fehlerhafte oder fehlende Dateien verweigern den Start (fail-closed wie `parameters.toml`).
  - Einziger Verbraucher ist `GET /cities/:slug/facts`.
    - Jeder Wert trägt `source` (Attribution, Lizenz, Lizenz-Link, Abrufdatum), dazu der Hinweis „Reale Daten, kein Einfluss aufs Spiel“.
    - Dezimalwerte gehen als String raus, ungerundet.
  - Ausgegeben werden nur Schlüssel aus `parameters.toml`. Vorläufige Schlüssel der neuen Städte (vor T-127) bleiben verborgen und werden beim Start nur geloggt.
  - Ein Test stellt sicher, dass außer dem Modul, `app.ts` und `env.ts` kein Code die Daten erwähnt. So kann keine Spielregel sie lesen.
- **Konsequenzen:**
  - Neue Datensätze (z. B. EUDA, sobald die Lizenz belegt ist) brauchen ein eigenes Schema im Modul und eine Vertragsänderung.
  - Bei einem Container-Deployment muss `data/real-world/` mitkopiert werden, wie `parameters.toml`.
  - Die Backend-CI läuft auch bei Änderungen an `data/real-world/**`. Eine fehlerhafte Datendatei fällt so schon im PR auf, nicht erst beim Serverstart.

## TD-031 – Kalender-Events: Wirkung ohne gespeicherten Zustand (T-131)

- **Kontext:** F-CTY-04 (T-129) bringt 17 echte Großevents mit festen oder an Ostern gebundenen Terminen. Solange ein Event läuft, steigen in seiner Stadt die Nachfrage einzelner Waren (M_d) und die Polizeipräsenz (π_eff = min(1, π · ∏ police)). Maßgeblich ist das Datum in Europe/Berlin zum Tick-Beginn. Die Simulation (Agent 5) rechnet dasselbe in `sim/src/model/calendar.ts`.
- **Entscheidung:**
  - Reines Domain-Modul `src/domain/calendar.ts`, 1:1 aus verify.py: `easterSunday`, `berlinDate`/`tickDate`, `calendarActive`, `calendarEffects`, `policeEff`, dazu konkrete Termine für die Anzeige (`occurrenceInYear`, `upcomingOccurrences`, `startedCalendarEvents`). Die Simulation kann es importieren (ADR-012).
  - Faktoren gleichzeitiger Events werden in TOML-Reihenfolge ab 1 multipliziert, wie verify.py und die Simulation. Float-Multiplikation ist nicht assoziativ; ein künstlicher Golden-Fall mit drei überlappenden Events nagelt die Reihenfolge fest.
  - Das Datum kommt aus `Intl.DateTimeFormat` mit `Europe/Berlin`, also aus der Zeitzonendatenbank von Node, inklusive Sommerzeit. Eine eigene Sommerzeitregel gibt es nicht.
  - **Kein gespeicherter Zustand, keine Migration.** Die Wirkung hängt nur vom Datum des Ticks ab:
    - Handel (`trade.service`): `M_d = (Marktereignis.demand_mult ?? 1) · ∏ f_{e,g}` des aktuellen Ticks, in Kurs-Vorschau und Order. Reihenfolge wie in der Simulation (erst Ereignis, dann Kalender). Das Journal der Order (`MarketStateChange` TRADE) trägt `calendar_demand`, solange der Faktor ≠ 1 ist, damit sich der Preis nachrechnen lässt. M_d wirkt nur auf den Preis (S_ref), nicht auf den Tick-Zustand der Märkte; P* (F-ECO-07, Anzeige) bleibt ohne Kalender.
    - Kontrollen: `controlProbability` hat einen optionalen, additiven Parameter `policeOf(cid)`. `travel.service` übergibt π_eff des aktuellen Ticks bei Vorschau und Abfahrt. Das Ergebnis (`pSeg`, `policeAvg`) wird wie bisher bei der Abfahrt in `Travel` gespeichert; damit gilt der Abfahrts-Tick auch für die Bestechung. Die Begrenzung auf 1 gilt je Stadt vor der Mittelung (wie in der Simulation).
  - Ticker: Im Tick-Schritt 1 schreibt `calendarStep` für jedes Event, das an Tick t aktiv ist und an Tick t−1 nicht, einen `TickerEvent` vom Typ `CALENDAR_EVENT_STARTED`. Die ID `calendar-<key>-<Startdatum>` und `createMany` mit `skipDuplicates` verhindern Doppelmeldungen, auch beim Aufholen.
  - `GET /calendar-events` zeigt aktive und kommende Events. Die Wirkung erscheint nur qualitativ (`demandGoods`, `morePolice`), ohne Faktoren und ohne π_eff (Anzeige-Regel von Agent 2).
- **Konsequenzen:**
  - Die Dev-Welt beginnt am 01.01.2026 und damit mitten in „Silvester am Brandenburger Tor“. Tests rechnen ihre Erwartungen deshalb mit π_eff des Ticks, nicht mit π.
  - Heat-Zerfall (F-CTY-01) und Razzien (F-RE-05) nutzen π_eff, sobald es sie gibt: `policeEff` ist dafür vorbereitet (Heat-Zerfall T-133, Razzien T-501).
  - Ändert sich die Sommerzeitregel, folgt das Datum automatisch der Zeitzonendatenbank der Node-Version.

## TD-032 – Heat-Zerfall: lazy ab `heatTick`, stückweise je Berlin-Tag mit π_eff (T-133)

> **Ergänzt durch TD-033:** Die Sitzungszeitzone UTC wird seit T-134 je Verbindung im Code gesetzt, nicht mehr nur empfohlen.

- **Kontext:** Heat (`PlayerCityHeat`) stieg im Backend nur: durch Handel (F-TRD-05), Beschlagnahme (F-TRV-06) und „Papers“ (F-ML-09). F-CTY-01 (H·(1−δ0·(1−d·π))^n) fehlte, Kontrollrisiko und Profilwert blieben dauerhaft hoch. Seit T-131 ändert sich π tageweise (π_eff, F-CTY-04). Die Wanduhr (`updatedAt`) taugt nicht als Bezug, weil Ticks per Zeitraffer und Aufholen von ihr abweichen.
- **Entscheidung** (abgestimmt mit Agent 5 und Agent 2, freigegeben von Agent 1):
  - **Spalte `PlayerCityHeat.heatTick`:** Der gespeicherte Wert gilt nach diesem Tick. Lazy, ohne Tick-Schritt: Schritt 7 aus Game-Design-README §4 läuft nur beim Lesen und vor dem Schreiben.
  - **Semantik:** Gelesen bei Tick T zerfällt jeder Tick k = heatTick+1 … T mit π_eff am Berlin-Datum von k (Tick-Beginn, wie TD-031). Aufeinanderfolgende Tage mit gleichem π_eff bilden einen Schritt. Bei konstantem π ist das Ergebnis deshalb bitgleich zu `heatDecay(H, n)` (verify.py `heat_decay`). Segmente mit verschiedenem π werden chronologisch multipliziert.
  - **Domain:**
    - Kern `heatDecaySegments(p, H, cid, from, to, nextDayStart, policeOn)` in `domain/travel.ts`, ohne Kalender- und Uhrabhängigkeit. Die Simulation nutzt ihn mit Spieltagen (`nextDayStart = (⌊t/144⌋+1)·144`).
    - Backend-Hülle `heatAt(p, clock, cid, H, from, to)` in `domain/calendar.ts`: Tagesgrenzen über `firstTickOfNextDay` (Berlin-Mitternacht mit Sommerzeit), π über `policeEff(calendarEffects(tickDate))`.
  - **Services** (`src/modules/player/heat.ts`), alle Zugriffe per Raw-SQL (bitgenau, TD-023):
    - `heatOf` liest den Wert zum gegebenen Tick und schreibt nichts. Nutzer: Profil (`player.heat`), Reise-Vorschau und Abfahrt (Startheat in F-TRV-04).
    - `addHeat` arbeitet in der Transaktion des Aufrufers: zuerst die `Player`-Zeile sperren (gelöscht oder fehlend → 404 `PLAYER_NOT_FOUND`), dann die Heat-Zeile anlegen (Heat 0, `ON CONFLICT DO NOTHING`), mit `FOR UPDATE` sperren, auf den Tick zerfallen, addieren, auf `heat.max` begrenzen, `heat` und `heatTick` schreiben. Das ist dieselbe Reihenfolge wie `addHeat` der Simulation.
    - **Sperrfolge Player → Heat** (DB-Review): Alle Heat-Schreibvorgänge eines Spielers laufen damit nacheinander. Kein Deadlock, auch wenn eine Aktion künftig Heat in zwei Städten schreibt, und eine Kontolöschung kann den Spieler nicht zwischendurch entfernen.
    - Weil die Heat-Zeile vor ihrer Sperre existiert, überschreiben sich zwei gleichzeitige Erst-Schreiber nicht mehr. Vorher ging ein Delta verloren (Upsert ohne Sperre auf eine noch nicht vorhandene Zeile).
    - Nie rückwärts: Liegt der Tick vor `heatTick` (die lazy Reiseauflösung arbeitet im Kontext des früheren Fälligkeits-Ticks, während „Papers“ schon später geschrieben haben kann), gilt der gespeicherte Wert, und `heatTick` bleibt.
    - Handel, Beschlagnahme (`resolvePoliceControl` über `clock`) und „Papers“ (`papersStep` bekommt die Welt) übergeben die Uhr.
  - **Migration `…_heat_tick`:** rein additiv. Spalte zuerst nullable, Backfill, dann `NOT NULL` und CHECK `heatTick ≥ 0`. Backfill = höchster gestarteter Tick mit `WorldTick.startedAt ≤ updatedAt`, ohne passenden Tick 0. Das ist der Tick, der beim letzten Schreiben aktuell war (so arbeitet `currentTick`); genauer als „letzter verarbeiteter Tick“ und auch nach dem Zeitraffer richtig. Zerfall ab dort ist kein rückwirkender Zerfall, sondern der, der bisher nur wegen des Fehlers fehlte (von Agent 1 bestätigt). Bestehende Heat-Werte sinken deshalb beim ersten Lesen nach der Migration. Das betrifft nur Dev- und Testdaten, eine öffentliche Welt gibt es noch nicht.
    - **Betriebsannahme: Datenbank-Zeitzone UTC.** Der Backfill vergleicht `updatedAt` (Prisma schreibt UTC) mit `WorldTick.startedAt` (`CURRENT_TIMESTAMP` in der Sitzungszeitzone); `addHeat` schreibt `updatedAt = now()`. Abgesichert im Code, nicht nur dokumentiert (Agent 1): Die Migration bricht ab, wenn `TimeZone` nicht `UTC`/`Etc/UTC` ist, und der Backend-Start ebenso (`assertDatabaseUtc`, fail-closed wie Epoch und Seed). CI läuft auf `postgres:16-alpine` mit Etc/UTC. Betriebsempfehlung: `options=-c%20timezone%3DUTC` in `DATABASE_URL`, dann ist die Server-Einstellung egal.
  - Export (`formatVersion` 6): Heat-Zeilen tragen `heatTick`; exportiert wird der gespeicherte Wert.
- **Konsequenzen:**
  - Kein Tick-Schritt und keine Massen-Updates; Kosten pro Lesen höchstens ein `heatDecay` je Segment (in der Regel eines).
  - Die Simulation wechselt von „π des Lesezeitpunkts für das ganze Intervall“ auf den Kern. Agent 5 rechnet den balance-check neu und meldet die Abweichung (eigener PR).
  - Razzien (F-RE-05, T-501) können `policeEff` und `heatOf` direkt nutzen.

## TD-033 – Tick-Lock: Spielzüge teilen, der Tick sperrt exklusiv; Sitzungen in UTC (T-134)

> **Nachtrag (DB-Review nach dem Merge):** Wer den Tick-Lock hält, verwendet nur `tx` und öffnet keine zweite Transaktion oder Verbindung (also nicht `prisma` statt `tx`, kein verschachteltes `$transaction`/`runCommand`). Auf so ein Warten in Node kann die Datenbank keinen Deadlock erkennen: Die Anfrage hinge bis zum Transaktions-Timeout, solange ein Tick wartet. Heute gibt es keinen solchen Pfad.

- **Kontext:**
  - Der Handel sperrt erst die `Player`-Zeile und dann `MarketState` (Kurs mit `FOR UPDATE`).
  - Der Tick-Job sperrt erst alle Märkte (`tickMarkets`) und am Tagesbeginn danach in „Papers“ den Spieler (`bookMoney`, `addHeat`).
  - Zwei Transaktionen mit denselben zwei Zeilen in umgekehrter Reihenfolge blockieren sich gegenseitig: 40P01, vom DB-Reviewer am 2026-12-15 nachgestellt. Folge: ein 500er für einen Papers-Kandidaten, der im Tageswechsel-Tick handelt. Trifft es den Tick, wird er nachgeholt.
  - Künftige Tick-Schritte (Betriebe, Clans) hätten dasselbe Problem.
- **Entscheidung** (Agent 1, Vorschlag des DB-Reviewers):
  - Ein Advisory-Lock `TICK_LOCK_KEY` (104) in `src/modules/world/tick-lock.ts`. Der Tick nimmt ihn exklusiv (`lockTickExclusive`), jeder zustandsändernde Spielzug geteilt (`lockTickShared`), **beide als ersten Lock ihrer Transaktion**.
  - Spielzüge laufen weiter parallel zueinander, aber nie verschränkt mit einem Tick: Der Tick wartet auf laufende Spielzüge, neue Spielzüge warten auf den Tick.
  - **Zentral in `runCommand`**, damit kein Pfad vergessen wird: Handel, Reise, Kontrolle, Wäsche, Kredithai, Startstadt.
  - Zusätzlich in den Schreibpfaden außerhalb von `runCommand`: lazy Reiseauflösung (`resolveDueTravelFor`), Registrierung (legt Spieler an und bucht Geld) und Kontolöschung.
  - Nicht betroffen sind reine Lesezugriffe und Schreibvorgänge ohne Spielzustand (Login, Tokens, Benachrichtigungen als gelesen).
  - **Sperrreihenfolge** in jeder schreibenden Transaktion: Tick-Lock → `Player` → alles andere (`MarketState`, `PlayerCityHeat`, `Travel`, …). Vor dem Tick-Lock darf nichts gesperrt sein. Sonst wartet eine Transaktion mit Zeilensperren hinter einem wartenden Tick, und die Verklemmung kommt zurück.
  - **Sitzungszeitzone UTC im Code** (Nachtrag zu TD-032): Das Prisma-Plugin hängt `-c timezone=UTC` an den libpq-Parameter `options` der `DATABASE_URL` (`withUtcSession`). Vorhandene Optionen bleiben erhalten, ein späteres `-c timezone` gewinnt. Damit läuft jede Sitzung des Pools in UTC, egal wie der Server eingestellt ist. `assertDatabaseUtc` beim Start bleibt als Sicherung.
- **Konsequenzen:**
  - Ein langer Tick (Aufholen nach einem Neustart) hält Spielzüge an, bis er fertig ist. Das ist gewollt: Spielzüge sehen einen Tick ganz oder gar nicht.
  - Neue Tick-Schritte und neue Spielzüge brauchen keine eigene Sperrlogik, solange Spielzüge über `runCommand` laufen.
  - Ein neuer Schreibpfad außerhalb von `runCommand` muss `lockTickShared` selbst als Erstes aufrufen.
  - Der Nebenläufigkeitstest (`test/tick-lock.test.ts`) handelt parallel zu Tagesbeginn-Ticks mit „Papers“-Treffer, also mit `bookMoney` und `addHeat`. Ohne den Lock bricht er in 5 von 5 Läufen mit 40P01 ab, mit dem Lock ist er grün.

## TD-034 – Rangliste nach Nettovermögen (F-GLB-03), live berechnet (T-304)

> **Ergänzt durch TD-035:** Seit T-804 wird jede Rangliste höchstens einmal je Takt berechnet; `updatedAt` ist der Beginn des Takts statt `null`.

- **Kontext:** `type=wealth` sortierte bisher nach `cash + bank` (Platzhalter). F-GLB-03 legt das Nettovermögen fest, mit derselben Definition für Anfängerschutz, Vermögensband, Weltraum und Rangliste. Seit #122 (Agent 2) wird die offene Kredithai-Restschuld abgezogen, NW kann also negativ sein. Das Frontend (Agent 4, #121/#123) zeigt negative Werte rot und erwartet `me` und `updatedAt`.
- **Entscheidung:**
  - Domain `src/domain/networth.ts`, 1:1 aus verify.py `networth`:
    - `netWorth(p, …)` in BigInt-Cent; der Clan-Anteil wird wie `floor_ct(s · Kasse / max(1, Mitglieder))` berechnet;
    - `assetValue(p, …)` aus den Kaufpreisen in `[vehicles|weapons|armor.*]`.
    - Tests gegen EX-GLB-02 und EX-GLB-03.
  - Raumschiffe und Betriebe (Kaufpreis + Ausbau) fehlen, weil es sie im Datenmodell noch nicht gibt. Sie kommen mit ihren Aufgaben dazu.
  - Service `src/modules/player/networth.ts` (`rankedPlayersWithNetWorth`):
    - eine Abfrage je Bestandteil: Spieler mit Clan, Fahrzeuge, Ausrüstung, offene Kredite, Stapel;
    - Waren mit der **effektiven Menge zum aktuellen Tick** (lazy Verderb, F-TRD-04) zum Basispreis.
    - Gedacht auch für Anfängerschutz und Vermögensband (F-CMB-06).
  - **Live berechnet, nicht gespeichert:** `updatedAt: null`. Die Kosten wachsen mit O(Spieler + Zeilen) je Anfrage. Ein Zwischenspeicher je Tick mit ETag kann mit T-804 kommen; dann trägt `updatedAt` den Stand.
  - **Reihenfolge** für alle Typen: `value` absteigend, dann Name aufsteigend, dann id (bei `level` vorher die Erfahrung). Das ist stabil über Seiten. `me` ist der eigene Platz in genau dieser Reihenfolge, bei `clans` der des eigenen Clans.
  - Die Clan-Rangliste bleibt der Platzhalter (Kasse + Geld der Mitglieder). Eine Summe der Mitglieder-NW würde den Kassenanteil doppelt zählen; die Regel ist bei Agent 2 offen.
- **Konsequenzen:**
  - Die Rangliste ändert sich bei verderbender Ware auch ohne eigene Aktion.
  - Neue Sachwerte (Raumschiffe, Betriebe) müssen in `assetValue` und in der Abfrage ergänzt werden.

## TD-035 – Ratenbegrenzung, Antworten je Takt und ETag (T-804, ADR-026 Punkte 2 und 3)

> **Nachtrag (Agent 1 nach dem Merge):**
>
> - **Speicher im ungünstigsten Fall:** Das Zeitstempel-Log hält je Schlüssel bis zu `limit` Einträge. Bei `RATE_LIMIT_MAX_KEYS` = 100 000 und dem größten IP-Limit (1 200) sind das etwa 1,2 · 10⁸ Zahlen, grob 1 GB, etwa bei einem Angreifer mit vielen /64-Präfixen.
> - Abhilfe spätestens mit dem Redis-Schritt: ein Speicherbudget statt einer reinen Schlüsselzahl, oder das gleitende Fenster als Näherung mit zwei Zählern (aktuelles und voriges Fenster, gewichtet).
> - **Datensparsamkeit:** Ein Schlüssel (Konto-ID, IPv4-Adresse oder IPv6-/64-Präfix) wird nur gebraucht, solange eine seiner Anfragen im Fenster liegt. `sweep` entfernt abgelaufene Schlüssel; das Plugin ruft es jede Minute auf. Keine Adresse bleibt länger als Fenster + 1 Minute im Arbeitsspeicher (Nachfrage A4 zur Datenschutzerklärung). Vorher blieben Schlüssel bis zur LRU-Verdrängung oder bis zum Neustart.
> - **Kurs-Vorschau und Order teilen sich die Klasse `trade`** (Agent 4 nach einem Test gegen #140). Ein Handelsdialog kostet zwei Vorschauen (Maximum und Menge, mit 300 ms Entprellung) und den Kauf. Ein sehr schneller Händler mit etwa 15 Käufen pro Minute käme an die Entwicklungsgrenze von 60/min. Beim Festlegen der Produktionswerte (T-602) beachten; falls es im Test auffällt, bekommt die Vorschau eine eigene Klasse.

- **Kontext:** ADR-026 verlangt drei Dinge.
  - Ratenbegrenzung je Konto und je IP mit gleitendem Fenster, je Aktionsart. Der Speicher liegt hinter einer Schnittstelle und vorerst im Arbeitsspeicher.
  - Antworten höchstens im Stand des Takts.
  - Listen nur seitenweise.
  - Bisher gab es Grenzen nur für Anmeldung und Konto (`@fastify/rate-limit`, feste Fenster). Die wealth-Rangliste wurde seit T-304 bei jeder Anfrage live in O(N) berechnet.
- **Entscheidung** (Plan von Agent 1 freigegeben, Auflagen eingearbeitet):
  - **Speicher** `src/lib/rate-limit/store.ts`: Schnittstelle `RateLimitStore.hit(key, limit, windowMs, now)`.
    - `MemoryRateLimitStore` ist ein Zeitstempel-Log je Schlüssel mit höchstens `limit` Einträgen. Es zählen nur zugelassene Anfragen; wer weiter anfragt, verlängert seine Sperre also nicht.
    - **Speicher begrenzt** (Auflage 1): höchstens `RATE_LIMIT_MAX_KEYS` Schlüssel. Jeder Zugriff schiebt seinen Schlüssel nach hinten, über der Grenze fällt der am längsten ungenutzte weg.
    - Redis ersetzt später nur die Implementierung.
  - **IP-Schlüssel** (Auflage 2): IPv4 bleibt, wie es ist; `::ffff:a.b.c.d` wird zu IPv4; IPv6 zählt **je /64**, weil ein Anschluss meist einen ganzen /64-Block bekommt.
  - **Plugin** `src/plugins/rate-limit.ts`:
    - Die IP-Prüfung läuft in `onRequest`, also vor der Token-Prüfung, damit auch Anfragen ohne gültiges Token zählen.
    - Die Konto-Prüfung läuft in `preHandler` mit `request.user.pid`.
    - Die Aktionsart kommt aus der Routen-Konfiguration `rateClass`: `auth`, `account`, `trade`, `travel`, `finance`, `lists`, `read` (Standard) oder `none` (Health).
    - Reine Abfragen zählen mit (Scraping); für die Verhaltenssignale T-805 zählen sie nicht (Agent 1).
  - **429-Format:** Header `Retry-After` in ganzen Sekunden, Body mit `details { action, scope, retryAfterSeconds }`. **Keine `RateLimit-*`-Header** (Agent 1): Ein Bot soll sein Restbudget nicht ablesen können.
  - **Konfiguration:** `RATE_LIMIT=on|off` (in Produktion ist `off` verboten) und `RATE_LIMIT_<ART>_ACCOUNT` / `_IP` im Format `<Anzahl>/<Fenster>`.
    - Im Code stehen nur **Entwicklungswerte**: trade 60, travel 30, finance 20, lists 60, read 240 je Minute und Konto, IP jeweils ×5; auth je IP `AUTH_RATE_LIMIT_MAX`, account `ACCOUNT_RATE_LIMIT_MAX`.
    - Produktion setzt eigene, nicht veröffentlichte Werte (ADR-026 Punkt 7, T-602). Hinter Caddy ist `TRUST_PROXY=true` Pflicht.
  - **Antworten je Takt** `src/lib/tick-cache.ts`:
    - je Schlüssel nur der neueste Takt, also wenige Einträge;
    - gleichzeitige Anfragen teilen sich eine Berechnung; Fehler werden nicht gemerkt.
    - Ranglisten (die ganze sortierte Liste je Typ), Online-Liste und Clan-Liste werden je Takt berechnet und daraus seitenweise ausgeliefert. `me` stammt aus derselben Liste (Agent 1), `updatedAt` ist der Beginn des Takts.
    - Bei einer Kontolöschung wird der Cache sofort geleert, damit der alte Name nicht bis zum nächsten Takt sichtbar bleibt (ADR-017).
  - **ETag** `src/plugins/etag.ts`:
    - schwacher Tag über den serialisierten Body; `If-None-Match` → 304 ohne Body; `Cache-Control: private, no-cache`.
    - Gilt für Ranglisten, Online, Clans, Ticker, Kalender und Markt einer Stadt.
    - Der Body-Hash deckt auch den Markt ab, der sich durch Handel ändert, ohne eigene Versionsabfrage.
  - **Seitengrenzen:** `/players/online` hat jetzt `limit`/`offset` (Standard 100 wie bisher, höchstens 100). Alle anderen Listen nutzen schon `paginationSchema` mit `MAX_PAGE_SIZE` 100.
- **Konsequenzen:**
  - Ranglisten sind bis zu einem Takt alt. Wer in diesem Takt neu dazukommt, hat bis zum nächsten Takt `me: null`.
  - Die Grenzen bremsen Server-Last und Scraping, aber kaum Bots mit menschlichem Tempo (Messung A5). Dafür sind die Verhaltenssignale von T-805 da.
  - Mehrere Serverprozesse brauchen einen gemeinsamen Speicher (Redis) für Grenzen und Takt-Cache.
  - Ein neuer Endpunkt bekommt ohne Angabe die Aktionsart `read`. Schreibende Spielzüge brauchen eine passende `rateClass`.

## TD-036 – Türsteher-Kontrolle: Vertrag und Bildvarianten (T-806, geplant)

> **Stand:** Vertrag von Agent 1 freigegeben (2026-12-24). Gebaut wird nach T-802 (b), zusammen mit T-805.

- **Kontext:** F-FAIR-07 verlangt eine Spielprüfung in Stufe 2 („Türsteher“).
  - Sie ist selbst gehostet, ohne Drittanbieter (ADR-015) und wird serverseitig geprüft.
  - 6 Bildkarten aus den Spielgrafiken; eine gleichwertige barrierefreie Textvariante.
  - Höchstens einmal je 6 h und dreimal pro Tag.
- **Entscheidung** (Vertrag im API-CONTRACT, Abschnitt „Türsteher-Kontrolle“):
  - `428 CHECKPOINT_REQUIRED` nur bei **schreibenden** Spielzügen (Agent 1). Abfragen und Kurs-Vorschauen bremst T-804. `GET /players/me` zeigt eine offene Kontrolle.
  - `GET /checkpoint` liefert Karten **und** `textOptions` in einer Antwort. Die Textvariante ist eine Checkbox-Liste mit Mehrfachauswahl (Agent 1), gleichwertig zur Kartenaufgabe.
  - Die Karten haben keinen Alt-Text, deshalb **muss das UI die Textvariante jederzeit prominent anbieten** (Auflage Agent 1).
  - `POST /checkpoint/:id`: richtig → frei. Falsch → neuer Versuch nach 1 min, ohne Verlust. Zu früh → `409 CHECKPOINT_RETRY_LATER` mit `Retry-After` wie bei 429. Abgelaufen → `410`.
  - Eigene Ratenklasse `checkpoint`.
  - **Bilder nicht wiedererkennbar** (Auflage Agent 1): Jede Ausgabe wird serverseitig neu erzeugt, unter einem Einmal-Pfad mit zufälligem Token.
    - Zufällige Drehung, Einfärbung, Ausschnitt und Rauschen, neu kodiert.
    - Die Varianz ist so groß, dass weder Dateigröße noch Hash noch Bildmaße auf den Gegenstand schließen lassen. Das wird beim Bau mit einem Test über viele Ausgaben je Gegenstand geprüft (keine wiederkehrenden Hashes, sich überschneidende Größenbereiche).
    - Keine Metadaten, kein Dateiname mit Schlüssel.
  - Antwortzeit und Fehlermuster werden als Signal für T-805 gespeichert, mit derselben Frist (Rohdaten ≤ 7 Tage).
- **Konsequenzen:**
  - Die Prüfung hält einen entschlossenen Bot mit Sprachmodell nicht auf (F-FAIR-07). Sie unterbricht unbeaufsichtigten Dauerbetrieb und liefert ein Signal.
  - Die Bildvarianz kostet Rechenzeit je Ausgabe. Das ist unkritisch, weil es höchstens drei Kontrollen pro Tag und Konto gibt.

## TD-037 – Löschfristen für IP-Adresse, User-Agent und CommandLog (T-605)

- **Kontext:**
  - ADR-015 (Nachtrag 2026-12-10, Entscheidung des PO): IP-Adresse und User-Agent 7 Tage im Klartext (Missbrauchsschutz); danach 30 Tage nur ein HMAC-Hash zur Erkennung von Mehrfachkonten; bei Kontolöschung sofort alles.
  - Bisher blieben `RefreshToken.ip`/`userAgent` so lange wie die Token-Zeile, also unbegrenzt.
  - Dazu kommt ein Befund aus dem T-805-Entwurf (#148): `CommandLog` hält Zeitpunkte von Spielzügen unbefristet. ADR-026 begrenzt solche Rohzeitpunkte auf 7 Tage.
  - Vorlage: Entwurf des DB-Reviewers `docs/database/proposals/t605.sql` (#67).
- **Entscheidung:**
  - **Migration `…_network_retention`** nach der Vorlage:
    - Spalten `ipHash`/`userAgentHash` mit Format-CHECK;
    - CHECK „Klartext nur mit Hash“, sonst bliebe nach 7 Tagen keine Spur;
    - Funktionen `purge_network_data()` und `network_retention_violations()` (künftige Invariante T-1) sowie die View `SharedIpCandidate` (gemeinsamer IP-Hash, nur ein Hinweis).
    - Neu dazu: `purge_command_log()`. Die Prüffunktion meldet auch `CommandLog`-Zeilen über der Frist.
  - **Altdaten:** Vorhandene Klartexte wurden in der Migration geleert. Der HMAC lässt sich in SQL nicht berechnen, weil der Schlüssel nur in der ENV liegt. Es gab noch keine Produktion; betroffen waren nur Dev- und Testdaten (Agent 1).
  - **HMAC im Backend** (`src/lib/fingerprint.ts`):
    - `HMAC-SHA256(FINGERPRINT_SECRET, "ip:" + ipKey(IP))`; IPv6 je /64 über dieselbe Funktion wie die Ratenbegrenzung (TD-035), damit wechselnde Adressen eines Anschlusses zusammenfallen. Dazu `"ua:" + User-Agent`.
    - Ein HMAC statt eines einfachen Hashes, damit sich IPv4-Adressen nicht durch Durchprobieren zurückrechnen lassen.
    - `FINGERPRINT_SECRET` ist in Produktion Pflicht und darf **nie geändert** werden (T-602), sonst passen alte Hashes nicht mehr.
    - Registrierung, Login und Refresh schreiben Klartext und Hash zusammen.
  - **Job** `src/modules/maintenance/maintenance.ts`:
    - beim Start und dann stündlich, im Prozess des Tick-Jobs (`TICK_SCHEDULER=on`);
    - idempotent, ins Log kommen nur Anzahlen.
    - Damit gelten die Fristen auf höchstens 7 Tage + 1 h bzw. 30 Tage + 1 h. T-805 hängt `purge_behaviour_data()` hier an.
  - **`CommandLog` nach 7 Tagen:**
    - Die Idempotenz gilt damit 7 Tage; für Wiederholungen nach einem Netzfehler reichen Minuten.
    - Langzeit-Auswertungen nutzt Agent 5 künftig über `PlayerSignalDaily` aus T-805 (90 Tage), nicht über `CommandLog` (Agent 1).
  - **Export** `formatVersion` 7: Sitzungen mit `ipHash`/`userAgentHash`, das sind pseudonyme personenbezogene Daten (ADR-015 Nr. 4).
  - Das Request-Log enthält seit #149 keine IP mehr.
- **Konsequenzen:**
  - Ohne laufenden Job (z. B. mit `TICK_SCHEDULER=off`) laufen die Fristen über. Die Prüffunktion `network_retention_violations()` macht das sichtbar und kommt nach `invariants.sql`.
  - Ein Wechsel von `FINGERPRINT_SECRET` beendet die Mehrfachkonto-Erkennung für alle bisherigen Hashes.

## TD-038 – Wahl des Paten, Misstrauensvotum, Sperren während der Wahl (T-309)

- **Kontext:**
  - Regeln: clans.md F-CLN-08/09, „Während der Wahl“; Inaktivität und Rückkehr des Paten seit #163 (Agent 2), Beispiele EX-CLN-05/06/08.
  - Vorlage: Entwurf des DB-Reviewers `docs/database/proposals/T-309.md`, `t309.sql`, `t309-selftest.sql` (#68).
  - Im Backend gibt es noch keine Clan-Aktionen (Beitritt, Austritt, Ausschluss, Ränge). Mitglieder gehen bisher nur durch Kontolöschung. Schnitt mit Agent 1: Auslöser heute sind Kontolöschung, Rücktritt, Misstrauensvotum und Inaktivität; Austritt und Ausschluss (T-402) rufen später dieselben Funktionen auf.
- **Entscheidung:**
  - **Migration `…_clan_elections`** nach der Vorlage:
    - Tabellen `ClanBallot`, `ClanBallotCandidate`, `ClanBallotVoter`, `ClanBallotVote` (append-only, es zählt die letzte Stimme je Wähler) und das Journal `ClanMembershipEvent`;
    - Kandidaten und Wahlberechtigte werden beim Öffnen festgeschrieben. Wer später beitritt, stimmt nicht mit; wer geht, dessen Stimme verfällt (View `ClanBallotValidVote`).
    - Auszählung in der DB (`clan_election_standing`, `clan_no_confidence_result`), dieselbe Rangfolge wie `electionResult` in der Domain: Stimmen, Rangindex, Mitgliedsdauer, ID. Ein Trigger lässt beim Abschluss nur den Sieger auf Platz 1 zu.
    - Sperren PAYOUT, UPGRADE, DISTRICT, WAR (Kassenabgänge), RANK, KICK als Trigger für Spieleraktionen (`actorType` PLAYER), solange eine Wahl offen ist. Automatische Abrechnungen (SYSTEM), Einzahlungen und der eigene Austritt laufen weiter.
    - Abweichungen von der Vorlage, mit dem DB-Reviewer abgestimmt:
      - Auslöser `GODFATHER_INACTIVE` und `ClanBallot.triggerDetail` (Nachweis, z. B. `{ godfatherId, lastSeenAt, thresholdTick }`);
      - `ClanMember.joinedTick` für Bestandsmitglieder aus `joinedAt` über `WorldTick.startedAt` nachgetragen (sonst 0), mit UTC-Prüfung.
    - Dazu, nach verify.py `no_confidence`: Ein Misstrauensvotum ohne Wahlberechtigte gilt nie als angenommen (sonst 0 ≥ 0).
  - **Mitgliedsdauer in Ticks** (`tick − joinedTick`), nicht in Zeit: Lücken im Tick-Job zählen nicht.
  - **Service** `src/modules/clans/election.service.ts`:
    - `startElection`: ein einzelnes Mitglied wird sofort Pate; sonst öffnet eine Wahl über `election_duration_ticks`. Ein offenes Misstrauensvotum wird abgebrochen.
    - Jeder Einstieg sperrt zuerst die Clan-Zeile (`FOR UPDATE`, DB-Review): gleichzeitige Starts, etwa Rücktritt und Kontolöschung des Paten, laufen nacheinander statt mit 23505 abzubrechen.
    - `castVote`, `openNoConfidence` (Rang ≥ `no_confidence_min_rank`, nicht der Pate selbst; Sperrfrist `no_confidence_cooldown_ticks` ab Beginn des letzten **beendeten** Votums, ein durch eine Wahl abgebrochenes zählt nicht, #166), `resign` (Pate → CAPO, Wahl), `leaveOnDeletion` (Kontolöschung).
    - Tick-Schritt `clanBallotStep` nach der Reise: fällige Abstimmungen beenden, dann inaktive Paten prüfen. Ein angenommenes Misstrauensvotum setzt den Paten auf CAPO und startet sofort eine Wahl ohne ihn als Kandidaten.
  - **Inaktivität:** Der Pate ist inaktiv, wenn max(`lastSeenAt`, Amtsbeginn) vor dem Beginn von Tick (t − `inactive_pate_ticks`) liegt. `lastSeenAt` zählt jede angemeldete Anfrage, auch Ansehen; der Amtsbeginn (letztes `ClanMembershipEvent` mit `roleAfter` GODFATHER, sonst `joinedAt`) gibt einem frisch Gewählten eine Schonfrist (#166). Höchstens eine Wahl je Abwesenheit. Er behält GODFATHER bis zum Ergebnis, ist wählbar und gewinnt einen Gleichstand über den Rang; verliert er, wird er CAPO.
  - **API:** `GET /clans/:id/ballot`, `POST /clans/:id/ballot/vote`, `/no-confidence`, `/resign`; `GET /clans/:id` mit `ballot`. Zwischenstände werden nicht gezeigt, erst nach dem Ende `votesCounted`. Schreibende Aufrufe in der eigenen Ratenklasse `clan` (Agent 1).
  - **Benachrichtigungen** `CLAN_BALLOT` an alle Mitglieder bei Beginn und Ende.
  - **Export** `formatVersion` 8: eigene Stimmen (`clanVotesCast`) und das eigene Mitgliedschaftsjournal (`clanMembershipEvents`).
- **Konsequenzen:**
  - Die Sperren greifen erst, wenn T-402 Auszahlung, Ausbau, Viertel, Krieg, Ränge und Ausschluss bringt. Bis dahin prüft sie nur der Selbsttest; die API meldet sie dann als `409 CLAN_LOCKED_BY_ELECTION`.
  - Wer abstimmt, ist personenbezogen: nur der Wähler selbst sieht seine Stimme (Ansicht, Export).
