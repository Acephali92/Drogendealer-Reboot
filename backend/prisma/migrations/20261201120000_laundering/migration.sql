-- T-121 (ADR-023, TD-024): Waschjournal, Zufallsereignisse (G-4), Kredithai, Berufe-XP und Idempotenz (C-5/G-11).
-- Erzeugt mit `prisma migrate diff`, von Hand ergänzt um CHECKs, append-only, Akteur-Trigger und Teil-Indizes.

-- CreateEnum
CREATE TYPE "LaunderingTier" AS ENUM ('GAMBLING', 'STRAWMAN', 'SHELL', 'FOUNDATION');

-- CreateEnum
CREATE TYPE "GameEventType" AS ENUM ('POLICE_CONTROL', 'PAPERS');

-- CreateEnum
CREATE TYPE "LoanCloseReason" AS ENUM ('REPAID', 'FORFEITED');

-- CreateTable
CREATE TABLE "PlayerProfession" (
    "playerId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerProfession_pkey" PRIMARY KEY ("playerId","field")
);

-- CreateTable
CREATE TABLE "LaunderingEntry" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "tier" "LaunderingTier" NOT NULL,
    "day" INTEGER NOT NULL,
    "requested" BIGINT NOT NULL,
    "cashIn" BIGINT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "roll" DOUBLE PRECISION,
    "gambleNumber" INTEGER,
    "bankCredit" BIGINT NOT NULL,
    "finanzenLevel" INTEGER NOT NULL,
    "usedTodayBefore" BIGINT NOT NULL,
    "xpGained" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGSERIAL NOT NULL,
    "tick" INTEGER NOT NULL DEFAULT (journal_context('app.tick'::text))::integer,
    "correlationId" UUID NOT NULL DEFAULT (journal_context('app.correlation_id'::text))::uuid,
    "actorType" "ActorType" NOT NULL DEFAULT (journal_context('app.actor_type'::text))::"ActorType",
    "actorPlayerId" TEXT,

    CONSTRAINT "LaunderingEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameEvent" (
    "id" TEXT NOT NULL,
    "type" "GameEventType" NOT NULL,
    "playerId" TEXT,
    "cityId" TEXT,
    "probability" DOUBLE PRECISION NOT NULL,
    "roll" DOUBLE PRECISION NOT NULL,
    "occurred" BOOLEAN NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGSERIAL NOT NULL,
    "tick" INTEGER NOT NULL DEFAULT (journal_context('app.tick'::text))::integer,
    "correlationId" UUID NOT NULL DEFAULT (journal_context('app.correlation_id'::text))::uuid,
    "actorType" "ActorType" NOT NULL DEFAULT (journal_context('app.actor_type'::text))::"ActorType",
    "actorPlayerId" TEXT,

    CONSTRAINT "GameEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanSharkLoan" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "principal" BIGINT NOT NULL,
    "repayTotal" BIGINT NOT NULL,
    "outstanding" BIGINT NOT NULL,
    "openedTick" INTEGER NOT NULL,
    "closedTick" INTEGER,
    "closeReason" "LoanCloseReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoanSharkLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommandLog" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "tick" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommandLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LaunderingEntry_seq_key" ON "LaunderingEntry"("seq");

-- CreateIndex
CREATE INDEX "LaunderingEntry_playerId_tier_day_idx" ON "LaunderingEntry"("playerId", "tier", "day");

-- CreateIndex
CREATE INDEX "LaunderingEntry_tier_tick_idx" ON "LaunderingEntry"("tier", "tick");

-- CreateIndex
CREATE INDEX "LaunderingEntry_correlationId_idx" ON "LaunderingEntry"("correlationId");

-- CreateIndex
CREATE UNIQUE INDEX "GameEvent_seq_key" ON "GameEvent"("seq");

-- CreateIndex
CREATE INDEX "GameEvent_playerId_type_idx" ON "GameEvent"("playerId", "type");

-- CreateIndex
CREATE INDEX "GameEvent_type_tick_idx" ON "GameEvent"("type", "tick");

-- CreateIndex
CREATE INDEX "GameEvent_correlationId_idx" ON "GameEvent"("correlationId");

-- CreateIndex
CREATE INDEX "LoanSharkLoan_playerId_idx" ON "LoanSharkLoan"("playerId");

-- CreateIndex
CREATE INDEX "CommandLog_createdAt_idx" ON "CommandLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommandLog_playerId_idempotencyKey_key" ON "CommandLog"("playerId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "PlayerProfession" ADD CONSTRAINT "PlayerProfession_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LaunderingEntry" ADD CONSTRAINT "LaunderingEntry_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LaunderingEntry" ADD CONSTRAINT "LaunderingEntry_actorPlayerId_fkey" FOREIGN KEY ("actorPlayerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LaunderingEntry" ADD CONSTRAINT "LaunderingEntry_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEvent" ADD CONSTRAINT "GameEvent_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEvent" ADD CONSTRAINT "GameEvent_actorPlayerId_fkey" FOREIGN KEY ("actorPlayerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEvent" ADD CONSTRAINT "GameEvent_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEvent" ADD CONSTRAINT "GameEvent_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanSharkLoan" ADD CONSTRAINT "LoanSharkLoan_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommandLog" ADD CONSTRAINT "CommandLog_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────────────────── Handgeschrieben ─────────────────────────

-- Werte (Agent 5): ein Kurs über 1 würde Geld aus dem Nichts erzeugen; 1,0 bleibt für eine legale Stufe möglich.
ALTER TABLE "LaunderingEntry"
  ADD CONSTRAINT "LaunderingEntry_rate_range" CHECK ("rate" > 0 AND "rate" <= 1),
  ADD CONSTRAINT "LaunderingEntry_amounts" CHECK ("cashIn" > 0 AND "requested" >= "cashIn"
    AND "bankCredit" >= 0 AND "bankCredit" <= "cashIn" AND "usedTodayBefore" >= 0),
  ADD CONSTRAINT "LaunderingEntry_roll_gambling" CHECK (("tier" = 'GAMBLING') = ("roll" IS NOT NULL)
    AND ("roll" IS NULL OR ("roll" >= 0 AND "roll" < 1)) AND ("tier" = 'GAMBLING') = ("gambleNumber" IS NOT NULL)),
  ADD CONSTRAINT "LaunderingEntry_misc" CHECK ("day" >= 0 AND "finanzenLevel" >= 0 AND "xpGained" >= 0);

-- Ereignis ⇔ Wurf unter der Wahrscheinlichkeit (F-GLB-01).
ALTER TABLE "GameEvent"
  ADD CONSTRAINT "GameEvent_probability_range" CHECK ("probability" >= 0 AND "probability" <= 1),
  ADD CONSTRAINT "GameEvent_roll_range" CHECK ("roll" >= 0 AND "roll" < 1),
  ADD CONSTRAINT "GameEvent_occurred" CHECK ("occurred" = ("roll" < "probability"));

-- Journalkopf wie TD-022: Tick ≥ 0, Akteur-Form, Akteur-Spieler per Trigger.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['LaunderingEntry', 'GameEvent'] LOOP
    EXECUTE format($f$ALTER TABLE %1$I
      ADD CONSTRAINT %2$I CHECK ("tick" >= 0),
      ADD CONSTRAINT %3$I CHECK (("actorType" = 'PLAYER') = ("actorPlayerId" IS NOT NULL))$f$,
      t, t || '_tick_check', t || '_actor_check');
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION "journal_actor_player"()',
                   t || '_actor_player', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "journal_append_only"()',
                   t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "journal_no_truncate"()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;

-- Kredithai: höchstens ein offener Kredit je Spieler; Rest zwischen 0 und Rückzahlungsbetrag;
-- ein Kredit ohne Rest ist geschlossen; geschlossen ⇔ Grund gesetzt.
CREATE UNIQUE INDEX "LoanSharkLoan_one_open_per_player" ON "LoanSharkLoan"("playerId") WHERE "closedTick" IS NULL;
ALTER TABLE "LoanSharkLoan"
  ADD CONSTRAINT "LoanSharkLoan_amounts" CHECK ("principal" > 0 AND "repayTotal" > 0
    AND "outstanding" >= 0 AND "outstanding" <= "repayTotal"),
  ADD CONSTRAINT "LoanSharkLoan_closed" CHECK (("closedTick" IS NULL) = ("closeReason" IS NULL)
    AND ("outstanding" > 0 OR "closedTick" IS NOT NULL)
    AND ("closeReason" IS DISTINCT FROM 'REPAID' OR "outstanding" = 0));

ALTER TABLE "PlayerProfession" ADD CONSTRAINT "PlayerProfession_xp_nonnegative" CHECK ("xp" >= 0);
ALTER TABLE "CommandLog" ADD CONSTRAINT "CommandLog_key_length" CHECK (length("idempotencyKey") BETWEEN 1 AND 100);
