-- ═══════════════════════════════════════════════════════════════════════════════
-- Entwurf T-309: Wahl des Paten, Misstrauensvotum, Sperren während der Wahl (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Vorlage für Agent 3s Prisma-Migration (ADR-010/022), KEINE Migration.
-- Regeln: docs/game-design/clans.md F-CLN-08/09 und „Während der Wahl“ (final seit #46, bestätigt von
-- Agent 2 am 2026-12-10), ADR-018. Erklärung: proposals/T-309.md. Ersetzt p1.sql §8.
-- Getestet auf PostgreSQL 16 gegen main @ edd0de1 mit proposals/t309-selftest.sql.
-- Folgt den Konventionen aus #44/#50: Journalkopf mit BIGSERIAL seq, Defaults aus journal_context(),
-- Akteur-Spieler per Trigger journal_actor_player(), Fehler mit Standard-SQLSTATE P0001 und
-- sprechendem Präfix in der Meldung.
--
--   1. Mitgliedsdauer in Ticks (ClanMember.joinedTick)
--   2. Mitgliedschaftsjournal ClanMembershipEvent
--   3. Abstimmungen: ClanBallot, Kandidaten, Wahlberechtigte (Schnappschuss), Stimmen (append-only)
--   4. Auszählung nach F-CLN-08/09 als Funktionen
--   5. Sperren während einer offenen Wahl (PAYOUT/UPGRADE/DISTRICT/WAR, RANK, KICK)
--   6. Integrität beim Abschluss

-- ───────────── 1. Mitgliedsdauer ─────────────
-- Wählbarkeit setzt ≥ 1 008 Ticks Mitgliedschaft voraus; Gleichstand: längere Mitgliedschaft.
-- joinedAt (Uhrzeit) reicht dafür nicht, weil die Regel in Ticks rechnet.
ALTER TABLE "ClanMember" ADD COLUMN "joinedTick" INTEGER;
UPDATE "ClanMember" SET "joinedTick" = 0;     -- Bestand vor T-309: Beitritt gilt als Tick 0
ALTER TABLE "ClanMember"
  ALTER COLUMN "joinedTick" SET DEFAULT ("journal_context"('app.tick'))::integer,
  ALTER COLUMN "joinedTick" SET NOT NULL,
  ADD CONSTRAINT "ClanMember_joinedTick_fkey" FOREIGN KEY ("joinedTick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT;


-- ───────────── 2. Mitgliedschaftsjournal ─────────────
CREATE TYPE "ClanMembershipChange" AS ENUM ('FOUNDED', 'JOINED', 'LEFT', 'KICKED', 'ROLE_CHANGED', 'DISSOLVED');

CREATE TABLE "ClanMembershipEvent" (
  "id"            TEXT NOT NULL,
  "clanId"        TEXT NOT NULL,
  "playerId"      TEXT NOT NULL,
  "change"        "ClanMembershipChange" NOT NULL,
  "roleBefore"    "ClanRole",
  "roleAfter"     "ClanRole",
  "ballotId"      TEXT,
  "reason"        TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "seq"           BIGSERIAL NOT NULL,
  "tick"          INTEGER NOT NULL DEFAULT ("journal_context"('app.tick'))::integer,
  "correlationId" UUID NOT NULL DEFAULT ("journal_context"('app.correlation_id'))::uuid,
  "actorType"     "ActorType" NOT NULL DEFAULT ("journal_context"('app.actor_type'))::"ActorType",
  "actorPlayerId" TEXT,
  CONSTRAINT "ClanMembershipEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClanMembershipEvent_roles" CHECK (
    CASE "change"
      WHEN 'ROLE_CHANGED' THEN "roleBefore" IS NOT NULL AND "roleAfter" IS NOT NULL AND "roleBefore" <> "roleAfter"
      WHEN 'FOUNDED' THEN "roleAfter" = 'GODFATHER'
      WHEN 'JOINED' THEN "roleAfter" IS NOT NULL
      ELSE true
    END)
);
CREATE UNIQUE INDEX "ClanMembershipEvent_seq_key" ON "ClanMembershipEvent"("seq");
CREATE INDEX "ClanMembershipEvent_clanId_seq_idx" ON "ClanMembershipEvent"("clanId", "seq");
CREATE INDEX "ClanMembershipEvent_playerId_seq_idx" ON "ClanMembershipEvent"("playerId", "seq");
CREATE INDEX "ClanMembershipEvent_correlationId_idx" ON "ClanMembershipEvent"("correlationId");
ALTER TABLE "ClanMembershipEvent"
  ADD CONSTRAINT "ClanMembershipEvent_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "Clan"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanMembershipEvent_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanMembershipEvent_actorPlayerId_fkey" FOREIGN KEY ("actorPlayerId") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanMembershipEvent_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT;


-- ───────────── 3. Abstimmungen ─────────────
CREATE TYPE "ClanBallotKind" AS ENUM ('ELECTION', 'NO_CONFIDENCE');
CREATE TYPE "ClanBallotStatus" AS ENUM ('OPEN', 'CLOSED', 'CANCELLED');
CREATE TYPE "ClanBallotTrigger" AS ENUM ('GODFATHER_DELETED', 'GODFATHER_LEFT', 'GODFATHER_RESIGNED', 'NO_CONFIDENCE_PASSED', 'MOTION');

-- Zustand einer Abstimmung. Ändert sich genau einmal: OPEN → CLOSED/CANCELLED.
CREATE TABLE "ClanBallot" (
  "id"            TEXT NOT NULL,
  "clanId"        TEXT NOT NULL,
  "kind"          "ClanBallotKind" NOT NULL,
  "status"        "ClanBallotStatus" NOT NULL DEFAULT 'OPEN',
  "trigger"       "ClanBallotTrigger" NOT NULL,
  -- Antragsteller (Misstrauensvotum) bzw. NULL bei automatischem Start
  "openedById"    TEXT,
  "opensTick"     INTEGER NOT NULL,
  "closesTick"    INTEGER NOT NULL,
  "closedTick"    INTEGER,
  -- ELECTION: neuer Pate
  "winnerId"      TEXT,
  -- NO_CONFIDENCE: n bei Ende, Ja-Stimmen, benötigt, angenommen
  "eligibleAtEnd" INTEGER,
  "yesVotes"      INTEGER,
  "neededVotes"   INTEGER,
  "passed"        BOOLEAN,
  -- 'votes' | 'tiebreak' | 'single_member' | 'dissolved'
  "resolution"    TEXT,
  "correlationId" UUID NOT NULL DEFAULT ("journal_context"('app.correlation_id'))::uuid,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClanBallot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClanBallot_period" CHECK ("closesTick" > "opensTick"),
  CONSTRAINT "ClanBallot_closed_shape" CHECK (
    ("status" = 'OPEN') = ("closedTick" IS NULL)
    AND ("status" <> 'CLOSED' OR "resolution" IS NOT NULL)
    AND ("status" <> 'CLOSED' OR "kind" <> 'ELECTION' OR "winnerId" IS NOT NULL)
    AND ("status" <> 'CLOSED' OR "kind" <> 'NO_CONFIDENCE'
         OR ("eligibleAtEnd" IS NOT NULL AND "yesVotes" IS NOT NULL AND "neededVotes" IS NOT NULL AND "passed" IS NOT NULL))
    AND ("kind" = 'NO_CONFIDENCE' OR "passed" IS NULL)
    AND ("kind" = 'ELECTION' OR "winnerId" IS NULL))
);
CREATE UNIQUE INDEX "ClanBallot_one_open_per_kind" ON "ClanBallot"("clanId", "kind") WHERE "status" = 'OPEN';
CREATE INDEX "ClanBallot_clanId_status_idx" ON "ClanBallot"("clanId", "status");
ALTER TABLE "ClanBallot"
  ADD CONSTRAINT "ClanBallot_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "Clan"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallot_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallot_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallot_opensTick_fkey" FOREIGN KEY ("opensTick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT;
ALTER TABLE "ClanMembershipEvent"
  ADD CONSTRAINT "ClanMembershipEvent_ballotId_fkey" FOREIGN KEY ("ballotId") REFERENCES "ClanBallot"("id") ON DELETE RESTRICT;

-- Kandidaten beim Öffnen festgeschrieben (Wählbarkeit F-CLN-08, Rang und Dauer für den Gleichstand).
-- votesCounted wird beim Abschluss einmal gesetzt (Stimmen nur von Mitgliedern bei Wahlende).
CREATE TABLE "ClanBallotCandidate" (
  "ballotId"     TEXT NOT NULL,
  "playerId"     TEXT NOT NULL,
  "rankAtOpen"   "ClanRole" NOT NULL,
  "tenureTicks"  INTEGER NOT NULL CHECK ("tenureTicks" >= 0),
  "votesCounted" INTEGER CHECK ("votesCounted" >= 0),
  "droppedOut"   BOOLEAN,
  CONSTRAINT "ClanBallotCandidate_pkey" PRIMARY KEY ("ballotId", "playerId"),
  CONSTRAINT "ClanBallotCandidate_result_shape" CHECK (("votesCounted" IS NULL) = ("droppedOut" IS NULL))
);
ALTER TABLE "ClanBallotCandidate"
  ADD CONSTRAINT "ClanBallotCandidate_ballotId_fkey" FOREIGN KEY ("ballotId") REFERENCES "ClanBallot"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallotCandidate_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT;

-- Wahlberechtigte beim Öffnen festgeschrieben: später Beigetretene stimmen nicht mit;
-- beim Misstrauensvotum ohne den Paten.
CREATE TABLE "ClanBallotVoter" (
  "ballotId"   TEXT NOT NULL,
  "playerId"   TEXT NOT NULL,
  "rankAtOpen" "ClanRole" NOT NULL,
  CONSTRAINT "ClanBallotVoter_pkey" PRIMARY KEY ("ballotId", "playerId")
);
ALTER TABLE "ClanBallotVoter"
  ADD CONSTRAINT "ClanBallotVoter_ballotId_fkey" FOREIGN KEY ("ballotId") REFERENCES "ClanBallot"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallotVoter_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT;

-- Stimmen, append-only: jede Abgabe ist eine Zeile, es zählt die letzte je Wähler (Stimme änderbar).
CREATE TABLE "ClanBallotVote" (
  "id"            TEXT NOT NULL,
  "ballotId"      TEXT NOT NULL,
  "voterId"       TEXT NOT NULL,
  "candidateId"   TEXT,
  "approve"       BOOLEAN,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "seq"           BIGSERIAL NOT NULL,
  "tick"          INTEGER NOT NULL DEFAULT ("journal_context"('app.tick'))::integer,
  "correlationId" UUID NOT NULL DEFAULT ("journal_context"('app.correlation_id'))::uuid,
  CONSTRAINT "ClanBallotVote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClanBallotVote_shape" CHECK (("candidateId" IS NULL) <> ("approve" IS NULL))
);
CREATE UNIQUE INDEX "ClanBallotVote_seq_key" ON "ClanBallotVote"("seq");
CREATE INDEX "ClanBallotVote_ballot_voter_seq_idx" ON "ClanBallotVote"("ballotId", "voterId", "seq");
ALTER TABLE "ClanBallotVote"
  ADD CONSTRAINT "ClanBallotVote_ballotId_fkey" FOREIGN KEY ("ballotId") REFERENCES "ClanBallot"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallotVote_voterId_fkey" FOREIGN KEY ("voterId") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallotVote_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Player"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "ClanBallotVote_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT;

-- Journalkopf und Unveränderlichkeit wie bei den übrigen Journalen
ALTER TABLE "ClanMembershipEvent"
  ADD CONSTRAINT "ClanMembershipEvent_tick_check" CHECK ("tick" >= 0),
  ADD CONSTRAINT "ClanMembershipEvent_actor_check" CHECK (("actorType" = 'PLAYER') = ("actorPlayerId" IS NOT NULL));
CREATE TRIGGER "ClanMembershipEvent_actor_player" BEFORE INSERT ON "ClanMembershipEvent"
FOR EACH ROW EXECUTE FUNCTION "journal_actor_player"();
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ClanMembershipEvent', 'ClanBallotVote', 'ClanBallotVoter'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "journal_append_only"()',
                   t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "journal_no_truncate"()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;

-- Kandidaten: nur das einmalige Setzen des Ergebnisses ist erlaubt
CREATE FUNCTION "clan_ballot_candidate_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."votesCounted" IS NOT NULL
     OR (NEW."ballotId", NEW."playerId", NEW."rankAtOpen", NEW."tenureTicks")
        IS DISTINCT FROM (OLD."ballotId", OLD."playerId", OLD."rankAtOpen", OLD."tenureTicks") THEN
    RAISE EXCEPTION 'BALLOT_CANDIDATE_IMMUTABLE: only the result may be set once (%)', TG_OP;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ClanBallotCandidate_guard" BEFORE UPDATE OR DELETE ON "ClanBallotCandidate"
FOR EACH ROW EXECUTE FUNCTION "clan_ballot_candidate_guard"();


-- ───────────── 4. Auszählung (F-CLN-08/09) ─────────────

-- Gültige Stimme = letzte Stimme je Wahlberechtigtem, der jetzt noch Mitglied des Clans ist;
-- bei der Wahl außerdem nur für Kandidaten, die noch Mitglied sind (sonst verfällt sie).
CREATE VIEW "ClanBallotValidVote" AS
SELECT v."ballotId", v."voterId", v."candidateId", v."approve", v."seq"
FROM (SELECT DISTINCT ON (x."ballotId", x."voterId") x.*
      FROM "ClanBallotVote" x ORDER BY x."ballotId", x."voterId", x."seq" DESC) v
JOIN "ClanBallot" b ON b."id" = v."ballotId"
WHERE EXISTS (SELECT 1 FROM "ClanMember" m WHERE m."clanId" = b."clanId" AND m."playerId" = v."voterId")
  AND (v."candidateId" IS NULL
       OR EXISTS (SELECT 1 FROM "ClanMember" m WHERE m."clanId" = b."clanId" AND m."playerId" = v."candidateId"));

-- Wahl: Rangfolge der verbleibenden Kandidaten nach (−Stimmen, Rangindex, −Mitgliedsdauer, ID).
-- Der Rangindex entspricht der Reihenfolge des Enums ClanRole (GODFATHER … ASSOCIATE).
CREATE FUNCTION "clan_election_standing"(p_ballot text)
RETURNS TABLE ("playerId" text, "votes" integer, "rankAtOpen" "ClanRole", "tenureTicks" integer, "place" integer)
LANGUAGE sql STABLE AS $$
  SELECT c."playerId", COALESCE(v.n, 0)::integer, c."rankAtOpen", c."tenureTicks",
         row_number() OVER (ORDER BY COALESCE(v.n, 0) DESC, c."rankAtOpen" ASC, c."tenureTicks" DESC, c."playerId" ASC)::integer
  FROM "ClanBallotCandidate" c
  JOIN "ClanBallot" b ON b."id" = c."ballotId"
  LEFT JOIN (SELECT "candidateId", count(*) AS n FROM "ClanBallotValidVote" WHERE "ballotId" = p_ballot GROUP BY 1) v
         ON v."candidateId" = c."playerId"
  WHERE c."ballotId" = p_ballot
    AND EXISTS (SELECT 1 FROM "ClanMember" m WHERE m."clanId" = b."clanId" AND m."playerId" = c."playerId")
$$;

-- Misstrauensvotum: n = Wahlberechtigte (ohne Paten), die bei Ende noch Mitglied sind;
-- angenommen, wenn Ja ≥ ⌈num · n / den⌉ (clans.no_confidence_quorum_num/_den).
CREATE FUNCTION "clan_no_confidence_result"(p_ballot text, p_num integer, p_den integer)
RETURNS TABLE ("eligible" integer, "yes" integer, "needed" integer, "passed" boolean)
LANGUAGE sql STABLE AS $$
  WITH e AS (SELECT count(*)::integer AS n FROM "ClanBallotVoter" w JOIN "ClanBallot" b ON b."id" = w."ballotId"
             WHERE w."ballotId" = p_ballot
               AND EXISTS (SELECT 1 FROM "ClanMember" m WHERE m."clanId" = b."clanId" AND m."playerId" = w."playerId")),
       y AS (SELECT count(*)::integer AS n FROM "ClanBallotValidVote" WHERE "ballotId" = p_ballot AND "approve")
  SELECT e.n, y.n, ((p_num * e.n + p_den - 1) / p_den)::integer, y.n >= ((p_num * e.n + p_den - 1) / p_den)
  FROM e, y
$$;

-- Stimmprüfung beim Einfügen
CREATE FUNCTION "clan_ballot_vote_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b "ClanBallot"%ROWTYPE;
BEGIN
  SELECT * INTO b FROM "ClanBallot" WHERE "id" = NEW."ballotId" FOR SHARE;
  IF b."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'BALLOT_CLOSED: ballot % is %', b."id", b."status";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "ClanBallotVoter" WHERE "ballotId" = b."id" AND "playerId" = NEW."voterId")
     OR NOT EXISTS (SELECT 1 FROM "ClanMember" WHERE "clanId" = b."clanId" AND "playerId" = NEW."voterId") THEN
    RAISE EXCEPTION 'NOT_ELIGIBLE: player % may not vote in ballot %', NEW."voterId", b."id";
  END IF;
  IF b."kind" = 'ELECTION' THEN
    IF NEW."candidateId" IS NULL
       OR NOT EXISTS (SELECT 1 FROM "ClanBallotCandidate" WHERE "ballotId" = b."id" AND "playerId" = NEW."candidateId")
       OR NOT EXISTS (SELECT 1 FROM "ClanMember" WHERE "clanId" = b."clanId" AND "playerId" = NEW."candidateId") THEN
      RAISE EXCEPTION 'INVALID_CANDIDATE: % is not a candidate of ballot %', NEW."candidateId", b."id";
    END IF;
  ELSIF NEW."approve" IS NULL THEN
    RAISE EXCEPTION 'INVALID_VOTE: a no-confidence vote needs approve';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ClanBallotVote_check" BEFORE INSERT ON "ClanBallotVote"
FOR EACH ROW EXECUTE FUNCTION "clan_ballot_vote_check"();


-- ───────────── 5. Sperren während einer offenen Wahl ─────────────
-- Gesperrt sind Spieleraktionen (actorType PLAYER im Journalkontext). Automatische Abrechnungen
-- (z. B. Reparation am Kriegsende, actorType SYSTEM) und Einzahlungen, Steuern, Schutzgeld laufen weiter.

CREATE FUNCTION "clan_actions_locked"(p_clan text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "ClanBallot" WHERE "clanId" = p_clan AND "kind" = 'ELECTION' AND "status" = 'OPEN');
$$;

-- PAYOUT, UPGRADE, DISTRICT, WAR (Abgänge, die ein Spieler auslöst)
CREATE FUNCTION "clan_treasury_lock"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."amount" < 0 AND NEW."actorType" = 'PLAYER'
     AND NEW."reason" IN ('PAYOUT', 'UPGRADE', 'DISTRICT', 'WAR')
     AND "clan_actions_locked"(NEW."clanId") THEN
    RAISE EXCEPTION 'CLAN_LOCKED_BY_ELECTION: % not allowed while clan % elects a godfather', NEW."reason", NEW."clanId";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ClanTreasuryTransaction_election_lock" BEFORE INSERT ON "ClanTreasuryTransaction"
FOR EACH ROW EXECUTE FUNCTION "clan_treasury_lock"();

-- RANK (Rang ändern) und KICK (ausschließen) durch Spieler; der eigene Austritt bleibt erlaubt.
CREATE FUNCTION "clan_member_lock"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_actor  text := NULLIF(current_setting('app.actor_type', true), '');
  v_player text := NULLIF(current_setting('app.actor_player_id', true), '');
BEGIN
  IF v_actor = 'PLAYER' AND "clan_actions_locked"(OLD."clanId") THEN
    IF TG_OP = 'UPDATE' AND NEW."role" IS DISTINCT FROM OLD."role" THEN
      RAISE EXCEPTION 'CLAN_LOCKED_BY_ELECTION: RANK not allowed while clan % elects a godfather', OLD."clanId";
    ELSIF TG_OP = 'DELETE' AND v_player IS DISTINCT FROM OLD."playerId" THEN
      RAISE EXCEPTION 'CLAN_LOCKED_BY_ELECTION: KICK not allowed while clan % elects a godfather', OLD."clanId";
    END IF;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER "ClanMember_election_lock" BEFORE UPDATE OF "role" OR DELETE ON "ClanMember"
FOR EACH ROW EXECUTE FUNCTION "clan_member_lock"();


-- ───────────── 6. Integrität beim Abschluss ─────────────
-- Status nur OPEN → CLOSED/CANCELLED; Sieger einer Wahl muss Platz 1 der Auszählung sein,
-- und alle Kandidaten haben ihr Ergebnis festgeschrieben.
CREATE FUNCTION "clan_ballot_close_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_first text;
BEGIN
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'BALLOT_IMMUTABLE: ballot % is already %', OLD."id", OLD."status";
  END IF;
  IF (NEW."id", NEW."clanId", NEW."kind", NEW."trigger", NEW."opensTick", NEW."closesTick")
     IS DISTINCT FROM (OLD."id", OLD."clanId", OLD."kind", OLD."trigger", OLD."opensTick", OLD."closesTick") THEN
    RAISE EXCEPTION 'BALLOT_IMMUTABLE: only status and result may change';
  END IF;
  IF NEW."status" = 'CLOSED' AND NEW."kind" = 'ELECTION' AND NEW."resolution" IN ('votes', 'tiebreak') THEN
    IF EXISTS (SELECT 1 FROM "ClanBallotCandidate" WHERE "ballotId" = NEW."id" AND "votesCounted" IS NULL) THEN
      RAISE EXCEPTION 'BALLOT_RESULT_INCOMPLETE: set votesCounted for every candidate before closing';
    END IF;
    SELECT "playerId" INTO v_first FROM "clan_election_standing"(NEW."id") WHERE "place" = 1;
    IF NEW."winnerId" IS DISTINCT FROM v_first THEN
      RAISE EXCEPTION 'BALLOT_WRONG_WINNER: winner % but standing has %', NEW."winnerId", v_first;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ClanBallot_close_check" BEFORE UPDATE ON "ClanBallot"
FOR EACH ROW EXECUTE FUNCTION "clan_ballot_close_check"();
CREATE TRIGGER "ClanBallot_no_delete" BEFORE DELETE ON "ClanBallot"
FOR EACH ROW EXECUTE FUNCTION "journal_append_only"();
