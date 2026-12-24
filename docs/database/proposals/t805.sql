-- ═══════════════════════════════════════════════════════════════════════════════
-- Entwurf T-805: Verhaltenssignale, Türsteher-Signal, Verdachtsstufen (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Vorlage für Agent 3s Prisma-Migration (ADR-010/022), KEINE Migration.
-- Grundlage: ADR-026 Punkte 4, 5 und 7, fairness.md F-FAIR-06/07 (inkl. Nachtrag #146),
-- ADR-015/T-605 (Fristen), ADR-017 (Kontolöschung). Freigabe als Arbeitspaket: Agent 1, 2026-12-24.
-- Erklärung: proposals/T-805.md. Getestet auf PostgreSQL 16 gegen main @ ecd9a24 mit
-- proposals/t805-selftest.sql.
--
-- Leitlinien
--   * Nur Spielzüge (schreibende Aktionen), keine GETs (ADR-026 Punkt 4, Agent 1).
--   * Schwellenwerte sind Betriebs-Konfiguration (ADR-026 Punkt 7): Die DB speichert Messwerte und
--     Verteilungen, nie „über/unter Schwelle“. Welche Konfiguration eine Stufe ausgelöst hat, steht nur
--     als Hash in der Historie – nachvollziehbar, ohne die Werte zu veröffentlichen.
--   * Rohzeitpunkte höchstens 7 Tage, danach nur Tageskennzahlen (ADR-026 Punkt 4).
--   * Kontolöschung: alles davon sofort weg (ADR-017). Der Spieler bleibt als Pseudonym, deshalb
--     reicht ein FK-Cascade nicht; der Service löscht, die DB lässt das nur für gelöschte Spieler zu.
--
--   1. Rohsignale der Spielzüge          PlayerActionSample   (≤ 7 Tage)
--   2. Türsteher-Kontrollen              DoormanChallenge     (≤ 7 Tage)
--   3. Tageskennzahlen                   PlayerSignalDaily    (bis zur Kontolöschung)
--   4. Verdachtsstufe und Historie       PlayerSuspicion + SuspicionChange
--   5. Löschjob und Prüffunktionen       purge_behaviour_data(), behaviour_violations()
--   6. Verdachtsliste für den Betreiber  SuspicionList


-- ───────────── 1. Rohsignale der Spielzüge ─────────────
-- Eine Zeile je ausgeführtem Spielzug, geschrieben in runCommand() in derselben Transaktion.
-- Der Service liefert Spieler, Aktion, Tick und den Empfangszeitpunkt der Anfrage; die Abstände
-- berechnet der Trigger. Gemessen wird relativ zu
--   * dem vorigen Spielzug desselben Spielers (sincePrevMs),
--   * dem vorigen Spielzug derselben Aktion (sincePrevSameMs; Grundlage des Variationskoeffizienten),
--   * dem Beginn des Ticks (sinceTickMs; ein Bot handelt Millisekunden nach dem Takt).
CREATE TABLE "PlayerActionSample" (
  "id"              BIGSERIAL PRIMARY KEY,
  "playerId"        TEXT NOT NULL REFERENCES "Player"("id") ON DELETE RESTRICT,
  -- Aktionsart wie die rateClass bzw. der Befehl, z. B. TRADE, TRAVEL, LAUNDERING, LOAN, START_CITY
  "action"          TEXT NOT NULL CHECK ("action" ~ '^[A-Z][A-Z_]{1,31}$'),
  "tick"            INTEGER NOT NULL REFERENCES "WorldTick"("tick") ON DELETE RESTRICT,
  -- Empfang der Anfrage (Server-Uhr, UTC); nicht der Commit-Zeitpunkt
  "receivedAt"      TIMESTAMP(3) NOT NULL,
  "sincePrevMs"     INTEGER,
  "sincePrevSameMs" INTEGER,
  "sinceTickMs"     INTEGER,
  CONSTRAINT "PlayerActionSample_nonnegative"
    CHECK (COALESCE("sincePrevMs", 0) >= 0 AND COALESCE("sincePrevSameMs", 0) >= 0 AND COALESCE("sinceTickMs", 0) >= 0)
);
CREATE INDEX "PlayerActionSample_player_time_idx" ON "PlayerActionSample" ("playerId", "receivedAt");
CREATE INDEX "PlayerActionSample_receivedAt_idx" ON "PlayerActionSample" ("receivedAt");

CREATE FUNCTION "player_action_sample_fill"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_prev timestamp; v_same timestamp; v_tick timestamp;
BEGIN
  SELECT max("receivedAt") INTO v_prev FROM "PlayerActionSample"
   WHERE "playerId" = NEW."playerId" AND "receivedAt" <= NEW."receivedAt";
  SELECT max("receivedAt") INTO v_same FROM "PlayerActionSample"
   WHERE "playerId" = NEW."playerId" AND "action" = NEW."action" AND "receivedAt" <= NEW."receivedAt";
  SELECT "startedAt" INTO v_tick FROM "WorldTick" WHERE "tick" = NEW."tick";
  NEW."sincePrevMs"     := (extract(epoch FROM NEW."receivedAt" - v_prev) * 1000)::integer;
  NEW."sincePrevSameMs" := (extract(epoch FROM NEW."receivedAt" - v_same) * 1000)::integer;
  -- Eine Anfrage, die vor dem Tick-Beginn empfangen und erst danach verbucht wurde, zählt als 0.
  NEW."sinceTickMs"     := greatest(0, (extract(epoch FROM NEW."receivedAt" - v_tick) * 1000)::integer);
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PlayerActionSample_fill" BEFORE INSERT ON "PlayerActionSample"
FOR EACH ROW EXECUTE FUNCTION "player_action_sample_fill"();


-- ───────────── 2. Türsteher-Kontrollen (F-FAIR-07) ─────────────
-- Eine Zeile je ausgegebener Kontrolle. Die Lösung (die Kennungen der passenden Karten, zufällige
-- Namen) liegt nur hier; nach der Frist ist sie mit der Zeile weg. Mehrfachauswahl (#146): richtig nur
-- mit genau allen passenden Karten – geprüft im Service, hier steht das Ergebnis.
CREATE TABLE "DoormanChallenge" (
  "id"              TEXT PRIMARY KEY,
  "playerId"        TEXT NOT NULL REFERENCES "Player"("id") ON DELETE RESTRICT,
  "tick"            INTEGER NOT NULL REFERENCES "WorldTick"("tick") ON DELETE RESTRICT,
  "issuedAt"        TIMESTAMP(3) NOT NULL,
  -- IMAGE = Bildkarten, TEXT = barrierefreie Checkbox-Liste (gleichwertig, kein Nachteil)
  "mode"            TEXT NOT NULL CHECK ("mode" IN ('IMAGE', 'TEXT')),
  "solution"        TEXT[] NOT NULL CHECK (cardinality("solution") BETWEEN 1 AND 6),
  "attempts"        SMALLINT NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "lastAttemptAt"   TIMESTAMP(3),
  -- Zeit von der Ausgabe bis zur ersten Antwort (Signal: Antwortzeit)
  "firstAnswerMs"   INTEGER CHECK ("firstAnswerMs" >= 0),
  "solvedAt"        TIMESTAMP(3),
  CONSTRAINT "DoormanChallenge_solved_shape" CHECK ("solvedAt" IS NULL OR "attempts" >= 1),
  CONSTRAINT "DoormanChallenge_answer_shape" CHECK (("attempts" = 0) = ("lastAttemptAt" IS NULL))
);
CREATE INDEX "DoormanChallenge_player_time_idx" ON "DoormanChallenge" ("playerId", "issuedAt");
CREATE INDEX "DoormanChallenge_issuedAt_idx" ON "DoormanChallenge" ("issuedAt");


-- ───────────── 3. Tageskennzahlen ─────────────
-- Je Spieler und Kalendertag (Europe/Berlin, wie TD-031). Gespeichert werden Summen und Verteilungen,
-- aus denen sich jede Schwelle nachträglich anwenden lässt:
--   * je Aktion n, Summe und Quadratsumme der Abstände (→ Mittelwert, Standardabweichung, CV),
--   * Histogramme mit festen Klassengrenzen (bucketVersion), keine Schwellen,
--   * aktive Stunden (Bitmaske 0…23) und längste Folge aktiver Stunden,
--   * Türsteher: ausgegeben, gelöst, Fehlversuche, Antwortzeiten.
-- Klassengrenzen v1 in ms: <250 <500 <1000 <2000 <5000 <30000 <300000 ≥300000 (8 Klassen).
CREATE TABLE "PlayerSignalDaily" (
  "playerId"         TEXT NOT NULL REFERENCES "Player"("id") ON DELETE RESTRICT,
  "day"              DATE NOT NULL,
  "bucketVersion"    SMALLINT NOT NULL DEFAULT 1,
  "actions"          INTEGER NOT NULL CHECK ("actions" >= 0),
  -- {"TRADE": {"n": 41, "sum": 123456, "sumsq": 9.8e9}, …} über sincePrevSameMs
  "intervalStats"    JSONB NOT NULL,
  "sincePrevHist"    INTEGER[] NOT NULL CHECK (cardinality("sincePrevHist") = 8),
  "sinceTickHist"    INTEGER[] NOT NULL CHECK (cardinality("sinceTickHist") = 8),
  "activeHoursMask"  INTEGER NOT NULL CHECK ("activeHoursMask" BETWEEN 0 AND 16777215),
  "longestActiveRun" SMALLINT NOT NULL CHECK ("longestActiveRun" BETWEEN 0 AND 24),
  "doormanIssued"    SMALLINT NOT NULL DEFAULT 0,
  "doormanSolved"    SMALLINT NOT NULL DEFAULT 0,
  "doormanWrong"     SMALLINT NOT NULL DEFAULT 0,
  "doormanAnswerMs"  INTEGER[] NOT NULL DEFAULT '{}',
  "computedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("playerId", "day")
);
CREATE INDEX "PlayerSignalDaily_day_idx" ON "PlayerSignalDaily" ("day");

-- Klasse eines Abstands (v1)
CREATE FUNCTION "signal_bucket"(p_ms integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_ms IS NULL THEN NULL WHEN p_ms < 250 THEN 1 WHEN p_ms < 500 THEN 2 WHEN p_ms < 1000 THEN 3 WHEN p_ms < 2000 THEN 4
              WHEN p_ms < 5000 THEN 5 WHEN p_ms < 30000 THEN 6 WHEN p_ms < 300000 THEN 7 ELSE 8 END
$$;

-- Verdichtet einen Berlin-Kalendertag aus den Rohsignalen; idempotent (überschreibt den Tag).
-- Aufruf: täglich nach Mitternacht Berlin für den Vortag, sicher innerhalb der 7-Tage-Frist.
CREATE FUNCTION "aggregate_player_signals"(p_day date) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_rows integer;
BEGIN
  WITH s AS (
    SELECT a.*, ((a."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin') AS local_ts
    FROM "PlayerActionSample" a
    WHERE ((a."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::date = p_day
  ),
  per_action AS (
    SELECT "playerId", "action", count("sincePrevSameMs") AS n,
           COALESCE(sum("sincePrevSameMs"), 0)::float8 AS su,
           COALESCE(sum("sincePrevSameMs"::float8 * "sincePrevSameMs"), 0) AS sq
    FROM s GROUP BY 1, 2
  ),
  hours AS (
    SELECT "playerId", array_agg(DISTINCT extract(hour FROM local_ts)::int ORDER BY extract(hour FROM local_ts)::int) AS hs
    FROM s GROUP BY 1
  ),
  hist AS (
    SELECT "playerId", count(*)::int AS actions FROM s GROUP BY 1
  ),
  door AS (
    SELECT "playerId", count(*)::smallint AS issued, count("solvedAt")::smallint AS solved,
           COALESCE(sum(greatest("attempts" - CASE WHEN "solvedAt" IS NULL THEN 0 ELSE 1 END, 0)), 0)::smallint AS wrong,
           COALESCE(array_agg("firstAnswerMs" ORDER BY "issuedAt") FILTER (WHERE "firstAnswerMs" IS NOT NULL), '{}') AS answer_ms
    FROM "DoormanChallenge"
    WHERE (("issuedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::date = p_day
    GROUP BY 1
  ),
  players AS (SELECT "playerId" FROM hist UNION SELECT "playerId" FROM door)
  INSERT INTO "PlayerSignalDaily" ("playerId", "day", "actions", "intervalStats", "sincePrevHist", "sinceTickHist",
                                   "activeHoursMask", "longestActiveRun", "doormanIssued", "doormanSolved",
                                   "doormanWrong", "doormanAnswerMs", "computedAt")
  SELECT pl."playerId", p_day, COALESCE(h.actions, 0),
         COALESCE((SELECT jsonb_object_agg(pa."action", jsonb_build_object('n', pa.n, 'sum', pa.su, 'sumsq', pa.sq))
                   FROM per_action pa WHERE pa."playerId" = pl."playerId"), '{}'),
         array(SELECT (SELECT count(*) FROM s x WHERE x."playerId" = pl."playerId" AND "signal_bucket"(x."sincePrevMs") = b)::int
               FROM generate_series(1, 8) b ORDER BY b),
         array(SELECT (SELECT count(*) FROM s x WHERE x."playerId" = pl."playerId" AND "signal_bucket"(x."sinceTickMs") = b)::int
               FROM generate_series(1, 8) b ORDER BY b),
         COALESCE((SELECT sum(1 << x) FROM unnest(hr.hs) x), 0)::int,
         COALESCE((SELECT max(len) FROM (
                     SELECT count(*) AS len FROM (
                       SELECT x, x - row_number() OVER (ORDER BY x) AS grp FROM unnest(hr.hs) x) r
                     GROUP BY grp) runs), 0)::smallint,
         COALESCE(d.issued, 0), COALESCE(d.solved, 0), COALESCE(d.wrong, 0), COALESCE(d.answer_ms, '{}'),
         CURRENT_TIMESTAMP
  FROM players pl
  LEFT JOIN hist h USING ("playerId")
  LEFT JOIN hours hr USING ("playerId")
  LEFT JOIN door d USING ("playerId")
  ON CONFLICT ("playerId", "day") DO UPDATE SET
    "actions" = EXCLUDED."actions", "intervalStats" = EXCLUDED."intervalStats",
    "sincePrevHist" = EXCLUDED."sincePrevHist", "sinceTickHist" = EXCLUDED."sinceTickHist",
    "activeHoursMask" = EXCLUDED."activeHoursMask", "longestActiveRun" = EXCLUDED."longestActiveRun",
    "doormanIssued" = EXCLUDED."doormanIssued", "doormanSolved" = EXCLUDED."doormanSolved",
    "doormanWrong" = EXCLUDED."doormanWrong", "doormanAnswerMs" = EXCLUDED."doormanAnswerMs",
    "computedAt" = EXCLUDED."computedAt";
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;


-- ───────────── 4. Verdachtsstufe und Historie (F-FAIR-06) ─────────────
-- Stufen: 0 unauffällig, 1 gebremst, 2 Türsteher, 3 unter Prüfung (aus der Rangliste), 4 gesperrt.
-- Journal zuerst: Der Service fügt eine SuspicionChange-Zeile ein, der Trigger schreibt die Projektion.
-- Regeln in der DB:
--   * levelBefore muss der aktuellen Stufe entsprechen (keine verlorenen Änderungen),
--   * Stufe 4 setzen oder aufheben nur durch den Betreiber (actorType ADMIN),
--   * aus Stufe 3 herunter nur durch den Betreiber („bis jemand nachsieht“),
--   * automatische Änderungen (SYSTEM) nennen den Hash der Schwellen-Konfiguration.
CREATE TABLE "PlayerSuspicion" (
  "playerId"  TEXT PRIMARY KEY REFERENCES "Player"("id") ON DELETE RESTRICT,
  "level"     SMALLINT NOT NULL CHECK ("level" BETWEEN 0 AND 4),
  "since"     TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "SuspicionChange" (
  "id"            BIGSERIAL PRIMARY KEY,
  "playerId"      TEXT NOT NULL REFERENCES "Player"("id") ON DELETE RESTRICT,
  "levelBefore"   SMALLINT NOT NULL CHECK ("levelBefore" BETWEEN 0 AND 4),
  "levelAfter"    SMALLINT NOT NULL CHECK ("levelAfter" BETWEEN 0 AND 4),
  -- z. B. 'regular_intervals', 'round_the_clock', 'impossible_reaction', 'doorman_failed', 'decay', 'operator'
  "reason"        TEXT NOT NULL,
  -- SHA-256 der Schwellen-Konfiguration (Pflicht bei SYSTEM); die Werte selbst stehen nicht in der DB
  "configHash"    TEXT CHECK ("configHash" IS NULL OR "configHash" ~ '^[0-9a-f]{64}$'),
  -- Messwerte, die zur Entscheidung führten (Ausschnitt aus PlayerSignalDaily)
  "evidence"      JSONB,
  -- Freitext des Betreibers (nur ADMIN)
  "note"          TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tick"          INTEGER NOT NULL DEFAULT ("journal_context"('app.tick'))::integer REFERENCES "WorldTick"("tick"),
  "correlationId" UUID NOT NULL DEFAULT ("journal_context"('app.correlation_id'))::uuid,
  "actorType"     "ActorType" NOT NULL DEFAULT ("journal_context"('app.actor_type'))::"ActorType",
  CONSTRAINT "SuspicionChange_changes" CHECK ("levelBefore" <> "levelAfter"),
  CONSTRAINT "SuspicionChange_actor" CHECK ("actorType" IN ('SYSTEM', 'ADMIN')),
  CONSTRAINT "SuspicionChange_system_config" CHECK ("actorType" <> 'SYSTEM' OR "configHash" IS NOT NULL),
  CONSTRAINT "SuspicionChange_admin_only" CHECK (
    "actorType" = 'ADMIN' OR ("levelAfter" < 4 AND "levelBefore" < 4 AND NOT ("levelBefore" >= 3 AND "levelAfter" < 3)))
);
CREATE INDEX "SuspicionChange_player_idx" ON "SuspicionChange" ("playerId", "id");

CREATE FUNCTION "suspicion_change_apply"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_level smallint;
BEGIN
  INSERT INTO "PlayerSuspicion" ("playerId", "level", "since", "updatedAt")
  VALUES (NEW."playerId", 0, NEW."createdAt", NEW."createdAt") ON CONFLICT ("playerId") DO NOTHING;
  SELECT "level" INTO v_level FROM "PlayerSuspicion" WHERE "playerId" = NEW."playerId" FOR UPDATE;
  IF v_level <> NEW."levelBefore" THEN
    RAISE EXCEPTION 'SUSPICION_STALE: player % is at level %, change assumes %', NEW."playerId", v_level, NEW."levelBefore";
  END IF;
  UPDATE "PlayerSuspicion" SET "level" = NEW."levelAfter", "since" = NEW."createdAt", "updatedAt" = NEW."createdAt"
   WHERE "playerId" = NEW."playerId";
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SuspicionChange_apply" BEFORE INSERT ON "SuspicionChange"
FOR EACH ROW EXECUTE FUNCTION "suspicion_change_apply"();

-- Projektion nur über das Journal ändern (direktes UPDATE vom Client hat Trigger-Tiefe 1)
CREATE FUNCTION "player_suspicion_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'SUSPICION_DIRECT_WRITE: PlayerSuspicion changes only through SuspicionChange';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER "PlayerSuspicion_guard" BEFORE INSERT OR UPDATE ON "PlayerSuspicion"
FOR EACH ROW EXECUTE FUNCTION "player_suspicion_guard"();

-- Für die Rangliste (T-304/T-508): ab Stufe 3 nicht anzeigen
CREATE FUNCTION "player_ranking_excluded"(p_player text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT "level" >= 3 FROM "PlayerSuspicion" WHERE "playerId" = p_player), false)
$$;


-- ───────────── Unveränderlichkeit und Kontolöschung ─────────────
-- SuspicionChange ist append-only. Löschen (auch der Rohsignale, Tageskennzahlen und Projektion) ist nur
-- für gelöschte Spieler erlaubt (ADR-017: Service setzt erst DELETED, dann löscht er) – oder für die
-- Rohsignale durch den Löschjob nach Ablauf der Frist.
CREATE FUNCTION "behaviour_delete_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only (UPDATE not allowed)', TG_TABLE_NAME;
  END IF;
  IF current_setting('app.behaviour_purge', true) = 'on' AND TG_TABLE_NAME IN ('PlayerActionSample', 'DoormanChallenge') THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Player" WHERE "id" = OLD."playerId" AND "status" = 'DELETED') THEN
    RAISE EXCEPTION 'BEHAVIOUR_DELETE_REFUSED: % rows may only be deleted for deleted players or by the purge job', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "SuspicionChange_guard" BEFORE UPDATE OR DELETE ON "SuspicionChange"
FOR EACH ROW EXECUTE FUNCTION "behaviour_delete_guard"();
CREATE TRIGGER "PlayerSuspicion_delete_guard" BEFORE DELETE ON "PlayerSuspicion"
FOR EACH ROW EXECUTE FUNCTION "behaviour_delete_guard"();
CREATE TRIGGER "PlayerSignalDaily_delete_guard" BEFORE DELETE ON "PlayerSignalDaily"
FOR EACH ROW EXECUTE FUNCTION "behaviour_delete_guard"();
CREATE TRIGGER "PlayerActionSample_delete_guard" BEFORE DELETE ON "PlayerActionSample"
FOR EACH ROW EXECUTE FUNCTION "behaviour_delete_guard"();
CREATE TRIGGER "DoormanChallenge_delete_guard" BEFORE DELETE ON "DoormanChallenge"
FOR EACH ROW EXECUTE FUNCTION "behaviour_delete_guard"();
-- Rohsignale ändern sich nach dem Einfügen nicht
CREATE TRIGGER "PlayerActionSample_append_only" BEFORE UPDATE ON "PlayerActionSample"
FOR EACH ROW EXECUTE FUNCTION "journal_append_only"();


-- ───────────── 5. Löschjob und Prüfungen ─────────────
-- Stündlich, zusammen mit purge_network_data() aus T-605. Löscht Rohsignale und Türsteher-Zeilen, die
-- älter als 7 Tage sind, und – Empfehlung des Reviews – CommandLog-Zeilen nach 7 Tagen: Sie enthalten
-- ebenfalls Zeitpunkte von Spielzügen, und für die Idempotenz (Wiederholung einer Anfrage) genügen Minuten.
CREATE FUNCTION "purge_behaviour_data"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'))
RETURNS TABLE ("samplesDeleted" integer, "challengesDeleted" integer, "commandsDeleted" integer)
LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; c integer;
BEGIN
  PERFORM set_config('app.behaviour_purge', 'on', true);
  DELETE FROM "PlayerActionSample" WHERE "receivedAt" < p_now - interval '7 days';
  GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM "DoormanChallenge" WHERE "issuedAt" < p_now - interval '7 days';
  GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM "CommandLog" WHERE "createdAt" < p_now - interval '7 days';
  GET DIAGNOSTICS c = ROW_COUNT;
  PERFORM set_config('app.behaviour_purge', '', true);
  RETURN QUERY SELECT a, b, c;
END;
$$;

-- Prüfungen (künftig in invariants.sql); Toleranz = Abstand zwischen zwei Läufen des Löschjobs
CREATE FUNCTION "behaviour_violations"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'),
                                       p_tolerance interval DEFAULT interval '1 hour')
RETURNS TABLE (check_name text, subject text, detail text) LANGUAGE sql STABLE AS $$
  -- B-1 keine Rohzeitpunkte älter als 7 Tage
  SELECT 'B-1 raw_signal_expired', s."playerId", 'receivedAt ' || s."receivedAt"
  FROM "PlayerActionSample" s WHERE s."receivedAt" < p_now - interval '7 days' - p_tolerance
  UNION ALL
  SELECT 'B-1 doorman_expired', d."id", 'issuedAt ' || d."issuedAt"
  FROM "DoormanChallenge" d WHERE d."issuedAt" < p_now - interval '7 days' - p_tolerance
  UNION ALL
  SELECT 'B-1 command_log_expired', c."id", 'createdAt ' || c."createdAt"
  FROM "CommandLog" c WHERE c."createdAt" < p_now - interval '7 days' - p_tolerance
  UNION ALL
  -- B-2 gelöschte Spieler (ADR-017): keine Verhaltensdaten mehr
  SELECT 'B-2 deleted_player_behaviour', p."id", concat_ws(', ',
           CASE WHEN EXISTS (SELECT 1 FROM "PlayerActionSample" x WHERE x."playerId" = p."id") THEN 'samples' END,
           CASE WHEN EXISTS (SELECT 1 FROM "DoormanChallenge" x WHERE x."playerId" = p."id") THEN 'doorman' END,
           CASE WHEN EXISTS (SELECT 1 FROM "PlayerSignalDaily" x WHERE x."playerId" = p."id") THEN 'daily' END,
           CASE WHEN EXISTS (SELECT 1 FROM "PlayerSuspicion" x WHERE x."playerId" = p."id") THEN 'suspicion' END,
           CASE WHEN EXISTS (SELECT 1 FROM "SuspicionChange" x WHERE x."playerId" = p."id") THEN 'history' END)
  FROM "Player" p
  WHERE p."status" = 'DELETED'
    AND (EXISTS (SELECT 1 FROM "PlayerActionSample" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "DoormanChallenge" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "PlayerSignalDaily" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "PlayerSuspicion" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "SuspicionChange" x WHERE x."playerId" = p."id"))
  UNION ALL
  -- B-3 Stufe = letzte Änderung der Historie
  SELECT 'B-3 suspicion_projection', s."playerId", 'level ' || s."level" || ' vs history ' || COALESCE(l."levelAfter"::text, 'none')
  FROM "PlayerSuspicion" s
  LEFT JOIN LATERAL (SELECT "levelAfter" FROM "SuspicionChange" c WHERE c."playerId" = s."playerId" ORDER BY c."id" DESC LIMIT 1) l ON true
  WHERE l."levelAfter" IS DISTINCT FROM s."level"
  UNION ALL
  -- B-4 Historie lückenlos: levelBefore = levelAfter der Vorgängerzeile (Start bei 0)
  SELECT 'B-4 suspicion_chain', c."playerId", 'id ' || c."id" || ': levelBefore ' || c."levelBefore" || ' <> ' || COALESCE(c.prev::text, '0')
  FROM (SELECT x.*, lag(x."levelAfter") OVER (PARTITION BY x."playerId" ORDER BY x."id") AS prev FROM "SuspicionChange" x) c
  WHERE c."levelBefore" <> COALESCE(c.prev, 0)
  UNION ALL
  -- B-5 Türsteher-Häufigkeit (F-FAIR-07): höchstens 3 je Berlin-Kalendertag, Abstand ≥ 6 h
  SELECT 'B-5 doorman_too_often', d."playerId", d.day::text || ': ' || d.n || ' challenges'
  FROM (SELECT "playerId", (("issuedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::date AS day, count(*) AS n
        FROM "DoormanChallenge" GROUP BY 1, 2) d
  WHERE d.n > 3
  UNION ALL
  SELECT 'B-5 doorman_too_close', d."id", 'only ' || d.gap || ' after the previous challenge'
  FROM (SELECT x."id", x."issuedAt" - lag(x."issuedAt") OVER (PARTITION BY x."playerId" ORDER BY x."issuedAt") AS gap
        FROM "DoormanChallenge" x) d
  WHERE d.gap < interval '6 hours'
$$;


-- ───────────── 6. Verdachtsliste für den Betreiber ─────────────
-- Alle Spieler ab Stufe 2 mit letzter Änderung und den Kennzahlen der letzten 7 Tage.
CREATE VIEW "SuspicionList" AS
SELECT s."playerId", p."name", s."level", s."since",
       c."reason" AS "lastReason", c."actorType" AS "lastActor", c."evidence" AS "lastEvidence",
       (SELECT jsonb_agg(jsonb_build_object('day', d."day", 'actions', d."actions", 'activeHoursMask', d."activeHoursMask",
                                            'longestActiveRun', d."longestActiveRun", 'sinceTickHist', d."sinceTickHist",
                                            'doorman', jsonb_build_array(d."doormanIssued", d."doormanSolved", d."doormanWrong"))
                         ORDER BY d."day" DESC)
          FROM "PlayerSignalDaily" d
         WHERE d."playerId" = s."playerId" AND d."day" > current_date - 7) AS "last7Days"
FROM "PlayerSuspicion" s
JOIN "Player" p ON p."id" = s."playerId"
LEFT JOIN LATERAL (SELECT * FROM "SuspicionChange" x WHERE x."playerId" = s."playerId" ORDER BY x."id" DESC LIMIT 1) c ON true
WHERE s."level" >= 2;
