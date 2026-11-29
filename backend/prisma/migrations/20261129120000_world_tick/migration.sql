-- Weltuhr (T-104, TD-023): World, ParameterSet (G-7), WorldTick (G-1) und FK tick → WorldTick an allen
-- Journalen. Erzeugt mit `prisma migrate diff`, von Hand ergänzt um CHECKs, Schutz-Trigger und die
-- Zeilen für vorhandene Ticks (Tick 0 = Welterzeugung).

-- CreateTable
CREATE TABLE "World" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "epochMs" BIGINT NOT NULL,
    "seedFingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "World_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "World_singleton" CHECK ("id" = 1),
    CONSTRAINT "World_epoch_nonnegative" CHECK ("epochMs" >= 0)
);

-- CreateTable
CREATE TABLE "ParameterSet" (
    "hash" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "loadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParameterSet_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "WorldTick" (
    "tick" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "parameterSetHash" TEXT NOT NULL,

    CONSTRAINT "WorldTick_pkey" PRIMARY KEY ("tick"),
    CONSTRAINT "WorldTick_tick_nonnegative" CHECK ("tick" >= 0)
);

-- CreateIndex
CREATE INDEX "WorldTick_parameterSetHash_idx" ON "WorldTick"("parameterSetHash");

-- AddForeignKey
ALTER TABLE "WorldTick" ADD CONSTRAINT "WorldTick_parameterSetHash_fkey" FOREIGN KEY ("parameterSetHash") REFERENCES "ParameterSet"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Vorhandene Daten: Tick 0 (Welterzeugung) und jeder bereits in Journalen verwendete Tick bekommt eine
-- Zeile mit der Parameterfassung "legacy" (Inhalt unbekannt, vor T-104 nur Testdaten).
INSERT INTO "ParameterSet" ("hash", "version", "content") VALUES ('legacy', 'legacy', '');
INSERT INTO "WorldTick" ("tick", "finishedAt", "parameterSetHash")
SELECT t, CURRENT_TIMESTAMP, 'legacy' FROM (
  SELECT 0 AS t
  UNION SELECT "tick" FROM "MoneyTransaction"
  UNION SELECT "tick" FROM "InventoryMovement"
  UNION SELECT "tick" FROM "TradeTransaction"
  UNION SELECT "tick" FROM "ClanTreasuryTransaction"
  UNION SELECT "tick" FROM "MarketStateChange"
) ticks;

-- AddForeignKey
ALTER TABLE "MarketStateChange" ADD CONSTRAINT "MarketStateChange_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MoneyTransaction" ADD CONSTRAINT "MoneyTransaction_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TradeTransaction" ADD CONSTRAINT "TradeTransaction_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClanTreasuryTransaction" ADD CONSTRAINT "ClanTreasuryTransaction_tick_fkey" FOREIGN KEY ("tick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────────────────── Schutz ─────────────────────────
-- ParameterSet ist append-only (wie die Journale, inkl. TRUNCATE-Schutz).
CREATE TRIGGER "ParameterSet_append_only" BEFORE UPDATE OR DELETE ON "ParameterSet"
FOR EACH ROW EXECUTE FUNCTION "journal_append_only"();
CREATE TRIGGER "ParameterSet_no_truncate" BEFORE TRUNCATE ON "ParameterSet"
FOR EACH STATEMENT EXECUTE FUNCTION "journal_no_truncate"();

-- WorldTick: einmal begonnen, bleibt ein Tick bestehen. Erlaubt ist nur das einmalige Setzen von
-- finishedAt. Löschen nur mit app.allow_truncate (Test-Hilfe truncateAll()).
CREATE FUNCTION "world_tick_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF COALESCE(current_setting('app.allow_truncate', true), '') = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'WorldTick rows cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."tick" <> OLD."tick" OR NEW."startedAt" <> OLD."startedAt"
     OR NEW."parameterSetHash" <> OLD."parameterSetHash" OR OLD."finishedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'WorldTick: only finishedAt may be set, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "WorldTick_guard" BEFORE UPDATE OR DELETE ON "WorldTick"
FOR EACH ROW EXECUTE FUNCTION "world_tick_guard"();
CREATE TRIGGER "WorldTick_no_truncate" BEFORE TRUNCATE ON "WorldTick"
FOR EACH STATEMENT EXECUTE FUNCTION "journal_no_truncate"();

-- World: Epoch und Seed-Fingerabdruck sind unveränderlich (ADR-016).
CREATE TRIGGER "World_append_only" BEFORE UPDATE OR DELETE ON "World"
FOR EACH ROW EXECUTE FUNCTION "journal_append_only"();
CREATE TRIGGER "World_no_truncate" BEFORE TRUNCATE ON "World"
FOR EACH STATEMENT EXECUTE FUNCTION "journal_no_truncate"();
