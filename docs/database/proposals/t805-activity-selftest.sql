-- ═══════════════════════════════════════════════════════════════════════════════
-- Selbsttest für proposals/t805-activity.sql (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Voraussetzung: leere DB mit allen Migrationen von main, danach t805.sql und t805-activity.sql.
-- Kein Superuser nötig (Gegenproben schalten den Trigger als Tabelleneigentümer ab). ROLLBACK am Ende.
-- Aufruf (aus docs/database/proposals/): psql "$URL" -f t805-activity-selftest.sql

\set ON_ERROR_STOP on
\set QUIET on
\set VERBOSITY terse
\o /dev/null
BEGIN;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF;
  RAISE NOTICE 'ok  %', p_msg;
END $$;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM !~ p_pattern THEN RAISE EXCEPTION 'FAIL: expected /%/ got %', p_pattern, SQLERRM; END IF;
    RAISE NOTICE 'ok  rejected: %', left(SQLERRM, 100); RETURN;
  END;
  RAISE EXCEPTION 'FAIL: accepted: %', p_sql;
END $$;
-- Gegenprobe: Änderung am Trigger vorbei ausführen, Prüfungen lesen, zurückrollen
CREATE FUNCTION pg_temp.expect_violation(p_sql text, p_now timestamp, p_check text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  BEGIN
    ALTER TABLE "ActivityHistogramDaily" DISABLE TRIGGER "ActivityHistogramDaily_guard";
    EXECUTE p_sql;
    SELECT string_agg(DISTINCT check_name, ',' ORDER BY check_name) INTO got FROM activity_violations(p_now);
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = COALESCE(got, '');
  EXCEPTION WHEN no_data_found THEN got := SQLERRM;
  END;
  IF got IS DISTINCT FROM p_check THEN RAISE EXCEPTION 'FAIL: % → expected [%] got [%]', p_sql, p_check, got; END IF;
  RAISE NOTICE 'ok  detected [%]', got;
END $$;
-- Eine Tageszeile mit h aktiven Stunden (ab Mitternacht) und t Fahrten
CREATE FUNCTION pg_temp.daily(p_player text, p_day date, p_hours int, p_travels int, p_actions int DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO "PlayerSignalDaily" ("playerId","day","dayHours","actions","actionCounts","intervalStats","sincePrevHist",
                                   "sinceTickHist","activeHoursMask","longestActiveRun","longestIdleRunHours",
                                   "trailingIdleHours","idleCarryKnown")
  VALUES (p_player, p_day, 24, COALESCE(p_actions, greatest(p_hours, p_travels, 1)),
          CASE WHEN p_travels > 0 THEN jsonb_build_object('TRAVEL', p_travels) ELSE '{}' END, '{}',
          array_fill(0, ARRAY[8]), array_fill(0, ARRAY[8]), (1 << p_hours) - 1, p_hours, 24 - p_hours, 24 - p_hours, false);
$$;

-- ── Spieler ───────────────────────────────────────────────────────────────────
INSERT INTO "User" ("id","email","username","passwordHash","updatedAt","ageConfirmedAt")
  SELECT 'u_a' || i, 'a' || i || '@example.test', 'a' || i, 'x', now(), now() FROM generate_series(1, 13) i;
INSERT INTO "Player" ("id","userId","name","updatedAt")
  SELECT 'p_a' || i, 'u_a' || i, 'A' || i, now() FROM generate_series(1, 13) i;

-- 19.12.: nur 4 aktive Spieler
SELECT pg_temp.daily('p_a' || i, '2026-12-19', 3, 1) FROM generate_series(1, 4) i;
-- 20.12.: 12 aktive Spieler, dazu einer nur mit Türsteher-Kontrolle (0 Züge, zählt nicht)
--   Stunden: 1 1 2 | 4 4 | 7 7 7 8 | 12 | 16 20  → 0–2:3  3–5:2  6–9:4  10–14:1  ≥15:2
--   Fahrten: 0×6 | 1 | 2 2 | 4 | 7 | 25         → 0:6  1:1  2:2  3–4:1  5–7:1  8–12:0  ≥13:1
SELECT pg_temp.daily('p_a' || i, '2026-12-20', h, t)
FROM unnest(ARRAY[1,1,2,4,4,7,7,7,8,12,16,20], ARRAY[0,0,0,0,0,0,1,2,2,4,7,25]) WITH ORDINALITY AS x(h, t, i);
SELECT pg_temp.daily('p_a13', '2026-12-20', 0, 0, 0);

-- ── Erzeugung ─────────────────────────────────────────────────────────────────
SELECT pg_temp.ok(generate_activity_histogram('2026-12-19', '2026-12-22 12:00') = 0
                  AND NOT EXISTS (SELECT 1 FROM "ActivityHistogramDaily" WHERE "day" = '2026-12-19'),
                  'day with 4 active players: no row');
SELECT pg_temp.ok(generate_activity_histogram('2026-12-20', '2026-12-22 12:00') = 4, 'day with 12 active players: 4 rows');
SELECT pg_temp.ok((SELECT string_agg("classLow" || '-' || COALESCE("classHigh"::text, '') || ':' || "players", ' ' ORDER BY "classLow")
                   FROM "ActivityHistogramDaily" WHERE "day" = '2026-12-20' AND "metric" = 'ACTIVE_HOURS') = '0-5:5 6-:7',
                  'active hours: small classes merged with the neighbour (0–5: 5, ≥ 6: 7)');
SELECT pg_temp.ok((SELECT string_agg("classLow" || '-' || COALESCE("classHigh"::text, '') || ':' || "players", ' ' ORDER BY "classLow")
                   FROM "ActivityHistogramDaily" WHERE "day" = '2026-12-20' AND "metric" = 'TRAVELS') = '0-0:6 1-:6',
                  'travels: 0 trips: 6, ≥ 1 trip: 6 (empty and small classes merged)');
SELECT pg_temp.ok((SELECT bool_and("players" >= 5) AND sum("players") = 24 FROM "ActivityHistogramDaily" WHERE "day" = '2026-12-20'),
                  'every class ≥ 5 players, 12 players per metric, the doorman-only player not counted');
SELECT pg_temp.ok((SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns
                   WHERE table_name = 'ActivityHistogramDaily')
                  = ARRAY['bucketVersion','classHigh','classLow','computedAt','day','metric','players'],
                  'no player id, no link back');
SELECT pg_temp.ok(generate_activity_histogram('2026-12-20', '2026-12-22 12:00') = 4
                  AND (SELECT count(*) = 4 FROM "ActivityHistogramDaily"), 'regeneration is idempotent');
SELECT pg_temp.expect_error($q$SELECT generate_activity_histogram('2026-12-22', '2026-12-22 12:00')$q$, 'ACTIVITY_DAY_OPEN');
SELECT pg_temp.expect_error($q$SELECT generate_activity_histogram('2026-09-01', '2026-12-22 12:00')$q$, 'ACTIVITY_SOURCE_EXPIRED');
SELECT pg_temp.expect_error($q$INSERT INTO "ActivityHistogramDaily" ("day","metric","classLow","players") VALUES ('2026-12-21','TRAVELS',0,9)$q$, 'ACTIVITY_READ_ONLY');
SELECT pg_temp.expect_error($q$UPDATE "ActivityHistogramDaily" SET "players" = 99$q$, 'ACTIVITY_READ_ONLY');
SELECT pg_temp.expect_error($q$DELETE FROM "ActivityHistogramDaily"$q$, 'ACTIVITY_READ_ONLY');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM activity_violations('2026-12-24 12:00')), 'no violations');

-- ── Erzeugung vergessen ───────────────────────────────────────────────────────
SELECT pg_temp.daily('p_a' || i, '2026-12-18', 5, 2) FROM generate_series(1, 5) i;
SELECT pg_temp.ok((SELECT string_agg(check_name || ' ' || ref, ',') FROM activity_violations('2026-12-24 12:00'))
                  = 'B-6 activity_missing 2026-12-18', 'day with 5 active players and no statistics reported');
SELECT pg_temp.ok(generate_activity_histogram('2026-12-18', '2026-12-24 12:00') = 2, 'late generation within 90 days: one class per metric');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM activity_violations('2026-12-24 12:00')), 'after the late run: no violations');

-- ── Kontolöschung ─────────────────────────────────────────────────────────────
UPDATE "Player" SET "status"='DELETED', "deletedAt"=now(), "userId"=NULL, "name"='Gelöschter Spieler #0805ab' WHERE "id"='p_a12';
DELETE FROM "PlayerSignalDaily" WHERE "playerId"='p_a12';
SELECT pg_temp.ok((SELECT sum("players") = 24 + 10 FROM "ActivityHistogramDaily")
                  AND NOT EXISTS (SELECT 1 FROM behaviour_violations('2026-12-24 12:00') WHERE check_name LIKE 'B-2%'),
                  'account deletion leaves the anonymous statistics as they are, B-2 clean');

-- ── Gegenproben ───────────────────────────────────────────────────────────────
SELECT pg_temp.expect_violation($q$INSERT INTO "ActivityHistogramDaily" ("day","metric","classLow","classHigh","players")
                                   VALUES ('2026-12-20','ACTIVE_HOURS',3,5,5)$q$, '2026-12-24 12:00',
                                'B-6 activity_overlap,B-6 activity_totals_differ');
SELECT pg_temp.expect_violation($q$ALTER TABLE "ActivityHistogramDaily" DROP CONSTRAINT "ActivityHistogramDaily_k_anonymity";
                                   DELETE FROM "ActivityHistogramDaily" WHERE "day" = '2026-12-18';
                                   INSERT INTO "ActivityHistogramDaily" ("day","metric","classLow","players")
                                   VALUES ('2026-12-18','ACTIVE_HOURS',0,4), ('2026-12-18','TRAVELS',0,4)$q$, '2026-12-24 12:00',
                                'B-6 activity_k_anonymity');
SELECT pg_temp.ok((SELECT count(*) = 6 FROM "ActivityHistogramDaily") AND NOT EXISTS (SELECT 1 FROM activity_violations('2026-12-24 12:00')),
                  'counter-checks rolled back');

\ir ../invariants.sql
SELECT pg_temp.ok((SELECT count(*) FROM pg_temp.journal_violations()) = 0, 'invariants.sql: no violations');

ROLLBACK;
\o
\echo 't805 activity selftest passed'
