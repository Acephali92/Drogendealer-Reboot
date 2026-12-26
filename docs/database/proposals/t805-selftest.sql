-- ═══════════════════════════════════════════════════════════════════════════════
-- Selbsttest für proposals/t805.sql (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Voraussetzung: leere DB mit allen Migrationen von main, danach t805.sql. Kein Superuser nötig.
-- Aufruf (aus docs/database/proposals/): psql "$URL" -f t805-selftest.sql
-- Simuliert einen menschlichen Spieler und einen Bot über einen Berliner Kalendertag (24.12.2026),
-- verdichtet, setzt Verdachtsstufen, lässt den Löschjob laufen und löscht ein Konto. ROLLBACK am Ende.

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
-- Gegenprobe: Änderung ausführen, Prüfungen lesen, zurückrollen
CREATE FUNCTION pg_temp.expect_violation(p_sql text, p_now timestamp, p_check text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    SELECT string_agg(DISTINCT check_name, ',' ORDER BY check_name) INTO got FROM behaviour_violations(p_now);
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = COALESCE(got, '');
  EXCEPTION WHEN no_data_found THEN got := SQLERRM;
  END;
  IF got IS DISTINCT FROM p_check THEN RAISE EXCEPTION 'FAIL: % → expected [%] got [%]', p_sql, p_check, got; END IF;
  RAISE NOTICE 'ok  detected [%]', got;
END $$;

-- ── Welt und Spieler ──────────────────────────────────────────────────────────
INSERT INTO "ParameterSet" ("hash","version","content") VALUES ('sha-t805','0','[meta]');
-- Tick 1 begann am 23.12. 20:00 UTC, Tick 2 am 24.12. 10:00 UTC (Lücke unerheblich für diesen Test)
INSERT INTO "WorldTick" ("tick","parameterSetHash","startedAt","finishedAt") VALUES
  (1,'sha-t805','2026-12-23 20:00','2026-12-23 20:00:01'), (2,'sha-t805','2026-12-24 10:00',NULL);
INSERT INTO "User" ("id","email","username","passwordHash","updatedAt","ageConfirmedAt")
  SELECT 'u_' || p, p || '@example.test', p, 'x', now(), now() FROM unnest(ARRAY['h','b','x','d']) p;
INSERT INTO "Player" ("id","userId","name","updatedAt")
  SELECT 'p_' || p, 'u_' || p, upper(p), now() FROM unnest(ARRAY['h','b','x','d']) p;

-- ── 1. Rohsignale ─────────────────────────────────────────────────────────────
-- Bot: rund um die Uhr alle 10 min ein Handel, 24.12. 00:00 … 23:50 Berlin (= 23.12. 23:00 … 24.12. 22:50 UTC),
-- dazu ein Handel 120 ms nach Beginn von Tick 2.
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt")
  SELECT 'p_b', 'TRADE', CASE WHEN ts >= '2026-12-24 10:00' THEN 2 ELSE 1 END, ts
  FROM generate_series(timestamp '2026-12-23 23:00', timestamp '2026-12-24 22:50', interval '10 min') ts
  ORDER BY ts;
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt") VALUES ('p_b','TRADE',2,'2026-12-24 10:00:00.120');
-- Mensch: eine Abendrunde mit unregelmäßigen Abständen (Berlin 19:00–20:30)
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt") VALUES
  ('p_h','TRADE',2,'2026-12-24 18:02:13'), ('p_h','TRADE',2,'2026-12-24 18:04:41.5'),
  ('p_h','TRAVEL',2,'2026-12-24 18:09:03'), ('p_h','TRADE',2,'2026-12-24 18:47:30'),
  ('p_h','LAUNDERING',2,'2026-12-24 19:12:08'), ('p_h','TRADE',2,'2026-12-24 19:29:55');
-- Mensch am Vorabend (23.12., Berlin 22:30) – die Nachtpause bis 19 Uhr zählt am 24.12. ganz
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt") VALUES ('p_h','TRADE',1,'2026-12-23 21:30');
-- Bot d an den Tagen der Zeitumstellung: alle 10 min, 28.03.2027 (23 h) und 31.10.2027 (25 h).
-- Beide liegen nach den Prüfzeitpunkten dieses Tests und bleiben vom Löschjob unberührt.
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt")
  SELECT 'p_d', 'TRADE', 2, ts FROM generate_series(timestamp '2027-03-27 23:00', timestamp '2027-03-28 21:50', interval '10 min') ts ORDER BY ts;
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt")
  SELECT 'p_d', 'TRADE', 2, ts FROM generate_series(timestamp '2027-10-30 22:00', timestamp '2027-10-31 22:50', interval '10 min') ts ORDER BY ts;
-- Konto x: ein paar Signale, wird später gelöscht
INSERT INTO "PlayerActionSample" ("playerId","action","tick","receivedAt") VALUES ('p_x','TRADE',2,'2026-12-24 12:00'), ('p_x','TRADE',2,'2026-12-24 12:00:01');

SELECT pg_temp.ok((SELECT "sinceTickMs" = 120 AND "sincePrevMs" = 120 FROM "PlayerActionSample" WHERE "receivedAt" = '2026-12-24 10:00:00.120'),
                  'trigger fills sinceTickMs and sincePrevMs (120 ms after the tick)');
SELECT pg_temp.ok((SELECT "sincePrevSameMs" FROM "PlayerActionSample" WHERE "playerId"='p_h' AND "receivedAt" = '2026-12-24 18:47:30') = 2568500
                  AND (SELECT "sincePrevMs" FROM "PlayerActionSample" WHERE "playerId"='p_h' AND "receivedAt" = '2026-12-24 18:47:30') = 2307000,
                  'per action: TRADE gap 42:48.5 since the last trade, 38:27 since the last move (travel)');
SELECT pg_temp.expect_error($$UPDATE "PlayerActionSample" SET "action" = 'TRAVEL'$$, 'append-only');
SELECT pg_temp.expect_error($$DELETE FROM "PlayerActionSample" WHERE "playerId"='p_b'$$, 'BEHAVIOUR_DELETE_REFUSED');

-- ── 2. Türsteher ──────────────────────────────────────────────────────────────
INSERT INTO "DoormanChallenge" ("id","playerId","tick","issuedAt","mode","solution","attempts","lastAttemptAt","firstAnswerMs","solvedAt") VALUES
  ('d1','p_b',2,'2026-12-24 12:00','IMAGE','{c3,c5}',3,'2026-12-24 12:02:10',900,'2026-12-24 12:02:10'),
  ('d2','p_h',2,'2026-12-24 18:30','TEXT','{c1}',1,'2026-12-24 18:30:14',14000,'2026-12-24 18:30:14');
SELECT pg_temp.expect_error($$INSERT INTO "DoormanChallenge" ("id","playerId","tick","issuedAt","mode","solution","attempts") VALUES ('dx','p_b',2,now(),'IMAGE','{}',0)$$,
                            'DoormanChallenge_solution_check');

-- ── 3. Tageskennzahlen ────────────────────────────────────────────────────────
SELECT pg_temp.ok(aggregate_player_signals('2026-12-23') = 1, 'day before Christmas Eve aggregated (human only)');
SELECT pg_temp.ok(aggregate_player_signals('2026-12-24') = 3, 'aggregation writes one row per player and Berlin day');
SELECT pg_temp.ok(aggregate_player_signals('2026-12-24') = 3, 'aggregation is idempotent (same day again)');
SELECT pg_temp.ok(aggregate_player_signals('2027-03-28') = 1, 'DST day (spring forward) aggregated');
SELECT pg_temp.ok((SELECT "dayHours" = 23 AND "activeHoursMask" = (1 << 23) - 1 AND "longestActiveRun" = 23 AND "actions" = 138
                   FROM "PlayerSignalDaily" WHERE "playerId"='p_d' AND "day"='2027-03-28'),
                  'spring-forward day: 23 Berlin hours, all active');
SELECT pg_temp.ok(aggregate_player_signals('2027-10-31') = 1, 'DST day (fall back) aggregated');
SELECT pg_temp.ok((SELECT "dayHours" = 25 AND "activeHoursMask" = (1 << 25) - 1 AND "longestActiveRun" = 25 AND "actions" = 150
                   FROM "PlayerSignalDaily" WHERE "playerId"='p_d' AND "day"='2027-10-31'),
                  'fall-back day: 25 Berlin hours, all active, no apparent extra or missing hour');
SELECT pg_temp.ok((SELECT "clockHoursMask" = 16777215 FROM "PlayerSignalDaily" WHERE "playerId"='p_d' AND "day"='2027-10-31')
                  AND (SELECT "clockHoursMask" = 16777215 - (1 << 2) AND bit_count("clockHoursMask"::bit(32)) = 23
                       FROM "PlayerSignalDaily" WHERE "playerId"='p_d' AND "day"='2027-03-28'),
                  'clock hours: 24 on the 25-h day (hour 2 twice, one bit), 23 on the 23-h day (no hour 2)');
SELECT pg_temp.ok(player_clock_hour_coverage('p_d', '2027-03-28', '2027-10-31') = 24
                  AND player_clock_hour_coverage('p_d', '2027-03-28', '2027-03-28') = 23
                  AND player_clock_hour_coverage('p_d', '2027-01-01', '2027-01-07') = 0,
                  'clock-hour coverage over several days (OR of the masks)');
SELECT pg_temp.ok((SELECT "dayHours" = 24 AND "actions" = 145 AND "activeHoursMask" = 16777215 AND "longestActiveRun" = 24
                          AND "longestIdleRunHours" = 0 AND NOT "idleCarryKnown" FROM "PlayerSignalDaily" WHERE "playerId"='p_b'),
                  'bot: 145 moves, active in all 24 hours, longest run 24, no idle hour');
SELECT pg_temp.ok((SELECT "sinceTickHist"[1] >= 1 FROM "PlayerSignalDaily" WHERE "playerId"='p_b')
                  AND (SELECT "sinceTickHist"[1] = 0 FROM "PlayerSignalDaily" WHERE "playerId"='p_h' AND "day"='2026-12-24'),
                  'histogram: bot has a move < 250 ms after the tick, the human none');
SELECT pg_temp.ok((SELECT "actions" = 6 AND "longestActiveRun" = 2 AND "activeHoursMask" = (1 << 19) + (1 << 20) FROM "PlayerSignalDaily" WHERE "playerId"='p_h' AND "day"='2026-12-24'),
                  'human: 6 moves in the Berlin hours 19 and 20');
SELECT pg_temp.ok((SELECT "clockHoursMask" = (1 << 19) + (1 << 20) FROM "PlayerSignalDaily" WHERE "playerId"='p_h' AND "day"='2026-12-24')
                  AND player_clock_hour_coverage('p_h', '2026-12-23', '2026-12-24') = 3,
                  'human: clock hours 19 and 20, with the evening before (22) 3 over two days');
SELECT pg_temp.ok((SELECT "trailingIdleHours" = 1 FROM "PlayerSignalDaily" WHERE "playerId"='p_h' AND "day"='2026-12-23')
                  AND (SELECT "longestIdleRunHours" = 20 AND "idleCarryKnown" AND "trailingIdleHours" = 3
                       FROM "PlayerSignalDaily" WHERE "playerId"='p_h' AND "day"='2026-12-24'),
                  'idle run across midnight: 1 h carried from 23.12. + 19 h = 20 h; 3 h carried on');
SELECT pg_temp.ok((SELECT "actionCounts" = '{"TRADE": 145}' FROM "PlayerSignalDaily" WHERE "playerId"='p_b'),
                  'action counts: 145 trades (also the first one without a predecessor)');
SELECT pg_temp.ok((SELECT ("intervalStats"->'TRADE'->>'n')::int = 144 FROM "PlayerSignalDaily" WHERE "playerId"='p_b'),
                  'interval stats per action (n, sum, sum of squares) for the coefficient of variation');
SELECT count_rejected_move('p_b','TRADE',429,'2026-12-24 12:00'), count_rejected_move('p_b','TRADE',429,'2026-12-24 12:00:01'),
       count_rejected_move('p_b','TRADE',429,'2026-12-24 23:30'), count_rejected_move('p_x','TRADE',409,'2026-12-24 12:00');
SELECT pg_temp.ok((SELECT "count" = 2 FROM "PlayerRejectedDaily" WHERE "playerId"='p_b' AND "day"='2026-12-24')
                  AND (SELECT "count" = 1 FROM "PlayerRejectedDaily" WHERE "playerId"='p_b' AND "day"='2026-12-25'),
                  'rejected moves counted per Berlin day, action and status, without timestamps');
SELECT pg_temp.ok((SELECT "doormanIssued" = 1 AND "doormanSolved" = 1 AND "doormanWrong" = 2 AND "doormanAnswerMs" = '{900}' FROM "PlayerSignalDaily" WHERE "playerId"='p_b'),
                  'doorman signal: issued 1, solved 1, wrong 2, answer time 900 ms');

-- Rollendes 24-h-Fenster für die stündliche Bewertung (Agent 1): Messwerte direkt aus den Rohsignalen
SELECT pg_temp.ok((SELECT "actions" = 139 AND "activeHours" = 23 AND "longestIdleMinutes" = 10
                   FROM player_signal_window('2026-12-24 00:00', '2026-12-24 22:55') WHERE "playerId"='p_b'),
                  'window: bot 139 moves in 23 hours, no gap over 10 min');
SELECT pg_temp.ok((SELECT "clockHours" = 23 FROM player_signal_window('2026-12-24 00:00', '2026-12-24 22:55') WHERE "playerId"='p_b')
                  AND (SELECT "clockHours" = 2 FROM player_signal_window('2026-12-24 00:00', '2026-12-24 22:55') WHERE "playerId"='p_h'),
                  'window: clock hours straight from the raw signals (bot 23, human 2)');
SELECT pg_temp.ok((SELECT "actions" = 6 AND "activeHours" = 2 AND "longestIdleMinutes" = 1082 AND "sinceTickHist"[1] = 0
                   FROM player_signal_window('2026-12-24 00:00', '2026-12-24 22:55') WHERE "playerId"='p_h'),
                  'window: human 6 moves in 2 hours, 18 h without a move before the evening');
SELECT pg_temp.ok((SELECT "doormanIssued" = 1 AND "doormanWrong" = 2 FROM player_signal_window('2026-12-24 00:00', '2026-12-24 22:55') WHERE "playerId"='p_b'),
                  'window: doorman signal included');

-- ── 4. Verdachtsstufen ────────────────────────────────────────────────────────
SELECT set_journal_context(2, '00000000-0000-0000-0000-0000000000a1', 'SYSTEM');
INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash","evidence") VALUES
  ('p_b',0,1,'impossible_reaction',repeat('a',64),'{"day":"2026-12-24","sinceTickHist1":1}');
SELECT pg_temp.ok((SELECT "level" = 1 FROM "PlayerSuspicion" WHERE "playerId"='p_b'), 'journal first: projection follows the history');
SELECT pg_temp.expect_error($$INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason") VALUES ('p_b',1,2,'round_the_clock')$$,
                            'SuspicionChange_system_config');
SELECT pg_temp.expect_error($$INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash") VALUES ('p_b',0,2,'round_the_clock',repeat('a',64))$$,
                            'SUSPICION_STALE');
INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash") VALUES
  ('p_b',1,2,'round_the_clock',repeat('a',64)), ('p_b',2,3,'doorman_repeat',repeat('a',64));
SELECT pg_temp.ok(player_ranking_excluded('p_b') AND NOT player_ranking_excluded('p_h'), 'level 3 leaves the ranking, others stay');
SELECT pg_temp.expect_error($$INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash") VALUES ('p_b',3,2,'decay',repeat('a',64))$$,
                            'SuspicionChange_admin_only');
SELECT pg_temp.expect_error($$INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash") VALUES ('p_b',3,4,'auto_ban',repeat('a',64))$$,
                            'SuspicionChange_admin_only');
SELECT pg_temp.expect_error($$UPDATE "PlayerSuspicion" SET "level" = 0 WHERE "playerId"='p_b'$$, 'SUSPICION_DIRECT_WRITE');
SELECT pg_temp.expect_error($$UPDATE "SuspicionChange" SET "reason" = 'x'$$, 'append-only');
SELECT pg_temp.expect_error($$DELETE FROM "SuspicionChange" WHERE "playerId"='p_b'$$, 'BEHAVIOUR_DELETE_REFUSED');
-- Der Betreiber sieht nach: sperrt den Bot
SELECT set_journal_context(2, '00000000-0000-0000-0000-0000000000a2', 'ADMIN');
INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","note") VALUES ('p_b',3,4,'operator','Klick-Schleife, bestätigt');
SELECT pg_temp.ok((SELECT "level" = 4 FROM "PlayerSuspicion" WHERE "playerId"='p_b')
                  AND (SELECT count(*) = 1 FROM "SuspicionList"), 'operator bans (level 4); SuspicionList shows the player');

-- Konto x: Stufe 1, dann Kontolöschung (ADR-017)
SELECT set_journal_context(2, '00000000-0000-0000-0000-0000000000a3', 'SYSTEM');
INSERT INTO "SuspicionChange" ("playerId","levelBefore","levelAfter","reason","configHash") VALUES ('p_x',0,1,'impossible_reaction',repeat('a',64));

-- ── 5. Prüfungen, Löschjob, Kontolöschung ─────────────────────────────────────
INSERT INTO "CommandLog" ("id","playerId","idempotencyKey","command","requestHash","statusCode","response","tick","createdAt")
  VALUES ('cmd1','p_h','k1','POST /trade','h',201,'{}',2,'2026-12-24 18:02:13');
SELECT pg_temp.ok((SELECT count(*) FROM behaviour_violations('2026-12-25 12:00')) = 0, 'day after: no violations');
SELECT pg_temp.expect_violation($$INSERT INTO "DoormanChallenge" ("id","playerId","tick","issuedAt","mode","solution") VALUES ('d3','p_b',2,'2026-12-24 15:00','IMAGE','{c2}')$$,
                                '2026-12-25 12:00', 'B-5 doorman_too_close');
-- eine alte Tageszeile (über 90 Tage), wie sie ohne Löschjob stehen bliebe
INSERT INTO "PlayerSignalDaily" ("playerId","day","dayHours","actions","intervalStats","sincePrevHist","sinceTickHist","activeHoursMask",
                                 "longestActiveRun","longestIdleRunHours","trailingIdleHours","idleCarryKnown")
  VALUES ('p_h','2026-09-01',24,1,'{}',array_fill(0,ARRAY[8]),array_fill(0,ARRAY[8]),1,1,0,23,false);
SELECT pg_temp.ok((SELECT string_agg(DISTINCT check_name, ',' ORDER BY check_name) FROM behaviour_violations('2027-01-02 12:00'))
                  = 'B-1 command_log_expired,B-1 daily_expired,B-1 doorman_expired,B-1 raw_signal_expired',
                  'without the jobs: raw data after 7 days and daily figures after 90 days reported');
SELECT pg_temp.ok((SELECT "samplesDeleted" = 154 AND "challengesDeleted" = 2 AND "dailyDeleted" = 1 AND "rejectedDeleted" = 0
                   FROM purge_behaviour_data('2027-01-02 12:00')),
                  'purge job: raw signals and doorman rows after 7 days, daily figures after 90 days');
-- CommandLog löscht purge_command_log() aus T-605 (Agent 3); hier nachgebildet
DELETE FROM "CommandLog" WHERE "createdAt" < timestamp '2027-01-02 12:00' - interval '7 days';
SELECT pg_temp.ok((SELECT count(*) = 6 FROM "PlayerSignalDaily") AND (SELECT count(*) = 3 FROM "PlayerRejectedDaily"), 'daily figures and reject counters stay');
SELECT pg_temp.ok((SELECT count(*) FROM behaviour_violations('2027-01-02 12:00')) = 0, 'after the job: no violations');

-- Kontolöschung x: erst DELETED, dann Verhaltensdaten löschen (Reihenfolge wie forfeitPlayer)
UPDATE "Player" SET "status"='DELETED', "deletedAt"=now(), "userId"=NULL, "name"='Gelöschter Spieler #0805aa' WHERE "id"='p_x';
DELETE FROM "User" WHERE "id"='u_x';
SELECT pg_temp.ok((SELECT string_agg(check_name, ',') FROM behaviour_violations('2027-01-02 12:00')) = 'B-2 deleted_player_behaviour',
                  'deleted player with behaviour data is reported');
DELETE FROM "PlayerSignalDaily" WHERE "playerId"='p_x';
DELETE FROM "PlayerRejectedDaily" WHERE "playerId"='p_x';
DELETE FROM "SuspicionChange" WHERE "playerId"='p_x';
DELETE FROM "PlayerSuspicion" WHERE "playerId"='p_x';
SELECT pg_temp.ok((SELECT count(*) FROM behaviour_violations('2027-01-02 12:00')) = 0, 'account deletion removes all behaviour data');

-- Gegenproben für B-3 / B-4 an den Triggern vorbei (nur mit Superuser möglich; sonst übersprungen)
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    PERFORM pg_temp.expect_violation($q$SET LOCAL session_replication_role = replica; UPDATE "PlayerSuspicion" SET "level" = 1 WHERE "playerId"='p_b'$q$,
                                     '2027-01-02 12:00', 'B-3 suspicion_projection');
    SET LOCAL session_replication_role = origin;
  ELSE
    RAISE NOTICE 'skip  B-3 counter-check needs a superuser';
  END IF;
END $$;

\ir ../invariants.sql
SELECT pg_temp.ok((SELECT count(*) FROM pg_temp.journal_violations()) = 0, 'invariants.sql: no violations');

ROLLBACK;
\o
\echo 't805 selftest passed'
