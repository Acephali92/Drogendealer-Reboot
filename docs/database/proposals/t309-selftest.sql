-- ═══════════════════════════════════════════════════════════════════════════════
-- Selbsttest für proposals/t309.sql (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Voraussetzung: leere DB mit allen Migrationen von main, danach t309.sql.
-- Aufruf (aus docs/database/proposals/): psql "$URL" -v ON_ERROR_STOP=1 -f t309-selftest.sql
-- Spielt F-CLN-08/09 aus clans.md durch: Pate löscht sein Konto → Wahl mit Sperren, Stimmwechsel,
-- verfallener Stimme und Gleichstand → Abschluss → Misstrauensvotum. Danach invariants.sql.
-- ROLLBACK am Ende.

-- Abbruch-Schutz: ein Fehler beendet das Skript sofort, auch ohne "-v ON_ERROR_STOP=1" beim Aufruf.
-- Sonst stünde am Ende trotz Fehler die Erfolgsmeldung da.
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
CREATE FUNCTION pg_temp.ctx(p_tick int, p_actor text, p_player text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_journal_context(p_tick, gen_random_uuid(), p_actor, p_player);
$$;
CREATE FUNCTION pg_temp.book(p_player text, p_amount bigint, p_reason "MoneyTransactionReason") RETURNS void LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  UPDATE "Player" SET "cash" = "cash" + p_amount WHERE "id" = p_player RETURNING "cash" INTO v;
  INSERT INTO "MoneyTransaction" ("id","playerId","account","amount","balanceAfter","reason") VALUES (gen_random_uuid()::text, p_player, 'CASH', p_amount, v, p_reason);
END $$;
CREATE FUNCTION pg_temp.clan_book(p_player text, p_amount bigint, p_reason "ClanTreasuryReason") RETURNS void LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  UPDATE "Clan" SET "treasuryCash" = "treasuryCash" + p_amount WHERE "id" = 'cl' RETURNING "treasuryCash" INTO v;
  INSERT INTO "ClanTreasuryTransaction" ("id","clanId","playerId","account","amount","balanceAfter","reason") VALUES (gen_random_uuid()::text, 'cl', p_player, 'CASH', p_amount, v, p_reason);
END $$;

-- ── Welt: Ticks 1..1300 ────────────────────────────────────────────────────────
INSERT INTO "ParameterSet" ("hash","version","content") VALUES ('sha-t309','0','[clans]');
INSERT INTO "WorldTick" ("tick","parameterSetHash","finishedAt") SELECT t, 'sha-t309', now() FROM generate_series(1, 1299) t;
INSERT INTO "WorldTick" ("tick","parameterSetHash") VALUES (1300, 'sha-t309');

-- Spieler: G = Pate, C1/C2 = Capos, S1/S2 = Soldaten, A = Mitläufer, N = tritt während der Wahl bei
INSERT INTO "User" ("id","email","username","passwordHash","updatedAt","ageConfirmedAt")
  SELECT 'u_' || p, p || '@example.test', p, 'x', now(), now() FROM unnest(ARRAY['g','c1','c2','s1','s2','a','n']) p;
INSERT INTO "Player" ("id","userId","name","updatedAt")
  SELECT 'p_' || p, 'u_' || p, upper(p), now() FROM unnest(ARRAY['g','c1','c2','s1','s2','a','n']) p;
SELECT pg_temp.ctx(1, 'SYSTEM');
SELECT pg_temp.book('p_' || p, 200000, 'START_CAPITAL') FROM unnest(ARRAY['g','c1','c2','s1','s2','a','n']) p;

-- Gründung (Tick 1) und Beitritte mit unterschiedlicher Mitgliedsdauer
SELECT pg_temp.ctx(1, 'PLAYER', 'p_g');
INSERT INTO "Clan" ("id","name","tag") VALUES ('cl','Die Kioskbande','KIO');
INSERT INTO "ClanMember" ("id","clanId","playerId","role","joinedTick") VALUES ('m_g','cl','p_g','GODFATHER',1);
INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleAfter") VALUES ('e1','cl','p_g','FOUNDED','GODFATHER');
INSERT INTO "ClanMember" ("id","clanId","playerId","role","joinedTick") VALUES
  ('m_c1','cl','p_c1','CAPO',1), ('m_c2','cl','p_c2','CAPO',51), ('m_s1','cl','p_s1','SOLDIER',100),
  ('m_s2','cl','p_s2','SOLDIER',100), ('m_a','cl','p_a','ASSOCIATE',100);
SELECT pg_temp.expect_error($$INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleBefore","roleAfter") VALUES ('ex','cl','p_a','ROLE_CHANGED','SOLDIER','SOLDIER')$$,
                            'ClanMembershipEvent_roles');

-- Einzahlung von C2
SELECT pg_temp.ctx(1000, 'PLAYER', 'p_c2');
SELECT pg_temp.book('p_c2', -50000, 'CLAN_DEPOSIT'), pg_temp.clan_book('p_c2', 50000, 'DEPOSIT');

-- ── Pate löscht sein Konto (Tick 1101) → Wahl bis Tick 1173 ───────────────────
SELECT pg_temp.ctx(1101, 'SYSTEM');
SELECT pg_temp.book('p_g', -200000, 'ACCOUNT_DELETION');
INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleBefore","reason") VALUES ('e2','cl','p_g','LEFT','GODFATHER','ACCOUNT_DELETION');
DELETE FROM "ClanMember" WHERE "playerId"='p_g';
UPDATE "Player" SET "status"='DELETED', "deletedAt"=now(), "userId"=NULL, "name"='Gelöschter Spieler #00c0de' WHERE "id"='p_g';
DELETE FROM "User" WHERE "id"='u_g';

INSERT INTO "ClanBallot" ("id","clanId","kind","trigger","opensTick","closesTick") VALUES ('b1','cl','ELECTION','GODFATHER_DELETED',1101,1173);
-- Wählbar: Rang ≥ CAPO und ≥ 1 008 Ticks → C1 (1 100) und C2 (1 050); wahlberechtigt: ab SOLDIER
INSERT INTO "ClanBallotCandidate" ("ballotId","playerId","rankAtOpen","tenureTicks") VALUES ('b1','p_c1','CAPO',1100), ('b1','p_c2','CAPO',1050);
INSERT INTO "ClanBallotVoter" VALUES ('b1','p_c1','CAPO'), ('b1','p_c2','CAPO'), ('b1','p_s1','SOLDIER'), ('b1','p_s2','SOLDIER');
SELECT pg_temp.ok(clan_actions_locked('cl'), 'clan_actions_locked() is true during the election');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallot" ("id","clanId","kind","trigger","opensTick","closesTick") VALUES ('b2','cl','ELECTION','MOTION',1101,1173)$$,
                            'ClanBallot_one_open_per_kind');

-- Sperren (Spieleraktionen) – und was weiterläuft
SELECT pg_temp.ctx(1102, 'PLAYER', 'p_c1');
SELECT pg_temp.expect_error($$SELECT pg_temp.clan_book('p_c1', -1000, 'PAYOUT')$$, 'CLAN_LOCKED_BY_ELECTION: PAYOUT');
SELECT pg_temp.expect_error($$SELECT pg_temp.clan_book('p_c1', -1000, 'DISTRICT')$$, 'CLAN_LOCKED_BY_ELECTION: DISTRICT');
SELECT pg_temp.expect_error($$UPDATE "ClanMember" SET "role"='CAPO' WHERE "playerId"='p_s1'$$, 'CLAN_LOCKED_BY_ELECTION: RANK');
SELECT pg_temp.expect_error($$DELETE FROM "ClanMember" WHERE "playerId"='p_a'$$, 'CLAN_LOCKED_BY_ELECTION: KICK');
SELECT pg_temp.book('p_c1', -2000, 'CLAN_DEPOSIT'), pg_temp.clan_book('p_c1', 2000, 'DEPOSIT');
SELECT pg_temp.ok(true, 'deposit during the election is allowed');
SELECT pg_temp.ctx(1102, 'SYSTEM');
SELECT pg_temp.clan_book(NULL, -3000, 'WAR');
SELECT pg_temp.ok(true, 'automatic war reparation (SYSTEM) is allowed during the election');

-- N tritt während der Wahl bei: Mitglied, aber nicht wahlberechtigt
SELECT pg_temp.ctx(1103, 'PLAYER', 'p_n');
INSERT INTO "ClanMember" ("id","clanId","playerId","role") VALUES ('m_n','cl','p_n','SOLDIER');
INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleAfter") VALUES ('e3','cl','p_n','JOINED','SOLDIER');
SELECT pg_temp.ok((SELECT "joinedTick" FROM "ClanMember" WHERE "playerId"='p_n') = 1103, 'joinedTick comes from the journal context');

-- Stimmen
SELECT pg_temp.ctx(1110, 'PLAYER');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx1','b1','p_a','p_c1')$$, 'NOT_ELIGIBLE');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx2','b1','p_n','p_c1')$$, 'NOT_ELIGIBLE');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx3','b1','p_s1','p_s2')$$, 'INVALID_CANDIDATE');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","approve") VALUES ('vx4','b1','p_s1',true)$$, 'INVALID_CANDIDATE');
INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES
  ('v1','b1','p_c1','p_c1'), ('v2','b1','p_c2','p_c2'), ('v3','b1','p_s1','p_c2'), ('v4','b1','p_s2','p_c2');
INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('v5','b1','p_s1','p_c1');   -- S1 ändert seine Stimme
SELECT pg_temp.ok((SELECT string_agg("playerId" || ':' || "votes", ',' ORDER BY "place") FROM clan_election_standing('b1')) = 'p_c1:2,p_c2:2',
                  'vote change counts; tie 2:2 is broken by tenure (C1 1100 > C2 1050)');
SELECT pg_temp.expect_error($$UPDATE "ClanBallotVote" SET "candidateId"='p_c2' WHERE "id"='v5'$$, 'append-only');

-- S2 verlässt den Clan während der Wahl (eigener Austritt ist erlaubt) → seine Stimme verfällt
SELECT pg_temp.ctx(1120, 'PLAYER', 'p_s2');
INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleBefore") VALUES ('e4','cl','p_s2','LEFT','SOLDIER');
DELETE FROM "ClanMember" WHERE "playerId"='p_s2';
SELECT pg_temp.ok((SELECT string_agg("playerId" || ':' || "votes", ',' ORDER BY "place") FROM clan_election_standing('b1')) = 'p_c1:2,p_c2:1',
                  'vote of a member who left is void (C1 2 : C2 1)');
SELECT pg_temp.ctx(1121, 'PLAYER');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx5','b1','p_s2','p_c2')$$, 'NOT_ELIGIBLE');

-- ── Abschluss bei Tick 1173 (SYSTEM) ──────────────────────────────────────────
SELECT pg_temp.ctx(1173, 'SYSTEM');
SELECT pg_temp.expect_error($$UPDATE "ClanBallot" SET "status"='CLOSED', "closedTick"=1173, "winnerId"='p_c1', "resolution"='votes' WHERE "id"='b1'$$,
                            'BALLOT_RESULT_INCOMPLETE');
UPDATE "ClanBallotCandidate" c SET "votesCounted" = s."votes", "droppedOut" = false
  FROM clan_election_standing('b1') s WHERE c."ballotId" = 'b1' AND c."playerId" = s."playerId";
SELECT pg_temp.expect_error($$UPDATE "ClanBallotCandidate" SET "votesCounted" = 9 WHERE "ballotId"='b1' AND "playerId"='p_c2'$$, 'BALLOT_CANDIDATE_IMMUTABLE');
SELECT pg_temp.expect_error($$UPDATE "ClanBallot" SET "status"='CLOSED', "closedTick"=1173, "winnerId"='p_c2', "resolution"='votes' WHERE "id"='b1'$$,
                            'BALLOT_WRONG_WINNER');
UPDATE "ClanBallot" SET "status"='CLOSED', "closedTick"=1173, "winnerId"='p_c1', "resolution"='votes' WHERE "id"='b1';
UPDATE "ClanMember" SET "role"='GODFATHER' WHERE "playerId"='p_c1';
INSERT INTO "ClanMembershipEvent" ("id","clanId","playerId","change","roleBefore","roleAfter","ballotId") VALUES ('e5','cl','p_c1','ROLE_CHANGED','CAPO','GODFATHER','b1');
SELECT pg_temp.ok(NOT clan_actions_locked('cl'), 'after closing the lock is gone');
SELECT pg_temp.expect_error($$UPDATE "ClanBallot" SET "resolution"='tiebreak' WHERE "id"='b1'$$, 'BALLOT_IMMUTABLE');
SELECT pg_temp.ctx(1174, 'PLAYER', 'p_c1');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx6','b1','p_c1','p_c1')$$, 'BALLOT_CLOSED');
SELECT pg_temp.clan_book('p_c1', -1000, 'PAYOUT'), pg_temp.book('p_c1', 1000, 'CLAN_PAYOUT');
SELECT pg_temp.ok(true, 'payout by the new godfather is allowed again');

-- ── Misstrauensvotum gegen C1 (beantragt von C2, Tick 1200) ───────────────────
-- Abstimmungsberechtigt: Wahlberechtigte ohne Paten = C2, S1, N (N ist inzwischen SOLDIER und Mitglied)
SELECT pg_temp.ctx(1200, 'PLAYER', 'p_c2');
INSERT INTO "ClanBallot" ("id","clanId","kind","trigger","openedById","opensTick","closesTick") VALUES ('b3','cl','NO_CONFIDENCE','MOTION','p_c2',1200,1272);
INSERT INTO "ClanBallotVoter" VALUES ('b3','p_c2','CAPO'), ('b3','p_s1','SOLDIER'), ('b3','p_n','SOLDIER');
SELECT pg_temp.ok(NOT clan_actions_locked('cl'), 'a no-confidence vote alone does not lock the clan');
SELECT pg_temp.ctx(1201, 'PLAYER');
SELECT pg_temp.expect_error($$INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","candidateId") VALUES ('vx7','b3','p_c2','p_c2')$$, 'INVALID_VOTE');
INSERT INTO "ClanBallotVote" ("id","ballotId","voterId","approve") VALUES ('w1','b3','p_c2',true), ('w2','b3','p_s1',true), ('w3','b3','p_n',false);
-- n = 3 → benötigt ⌈2·3/3⌉ = 2 Ja; 2 Ja → angenommen
SELECT pg_temp.ok((SELECT "eligible" = 3 AND "yes" = 2 AND "needed" = 2 AND "passed" FROM clan_no_confidence_result('b3', 2, 3)),
                  'no confidence: n=3, yes=2, needed=2 → passed');
SELECT pg_temp.ctx(1272, 'SYSTEM');
UPDATE "ClanBallot" SET "status"='CLOSED', "closedTick"=1272, "eligibleAtEnd"=3, "yesVotes"=2, "neededVotes"=2, "passed"=true, "resolution"='votes' WHERE "id"='b3';
SELECT pg_temp.ok((SELECT "status" = 'CLOSED' FROM "ClanBallot" WHERE "id"='b3'), 'no-confidence vote closed with its result');

-- ── Querprüfung mit invariants.sql (Stand main) ───────────────────────────────
SET CONSTRAINTS ALL IMMEDIATE;
\ir ../invariants.sql
SELECT pg_temp.ok((SELECT count(*) FROM pg_temp.journal_violations()) = 0, 'invariants.sql: no violations after the scenario');
SELECT pg_temp.ok((SELECT count(*) FILTER (WHERE "role" = 'GODFATHER') FROM "ClanMember" WHERE "clanId"='cl') = 1, 'exactly one godfather');

ROLLBACK;
\o
\echo 't309 selftest passed'
