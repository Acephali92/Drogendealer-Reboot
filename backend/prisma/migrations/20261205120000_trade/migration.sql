-- T-106 (TD-025): Stapel mit Kauf-Tick (F-TRD-04), Werte des Handelsjournals und die Saldo-Kette mit
-- aufgeschobener Projektionsprüfung (G-8, Entscheidung in docs/database/DATA_MODEL.md §7).
-- Erzeugt mit `prisma migrate diff`, von Hand ergänzt. Grundlage für G-8: docs/database/proposals/p1.sql §5.

-- ───────────────────────── Stapel: Kauf-Tick ─────────────────────────
-- Vorhandene Stapel (vor dem Release nur Testdaten) gelten als zu Tick 0 gekauft.
ALTER TABLE "InventoryLot" ADD COLUMN "acquiredTick" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InventoryLot" ALTER COLUMN "acquiredTick" DROP DEFAULT;
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_acquiredTick_fkey" FOREIGN KEY ("acquiredTick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────────────────── Handelsjournal: Wertebereiche ─────────────────────────
ALTER TABLE "TradeTransaction"
  ADD CONSTRAINT "TradeTransaction_values" CHECK ("quantity" > 0 AND "total" >= 0 AND "unitPrice" >= 0);

-- ───────────────────────── Indizes für die Kette ─────────────────────────
DROP INDEX "MoneyTransaction_playerId_account_idx";
CREATE INDEX "MoneyTransaction_playerId_account_seq_idx" ON "MoneyTransaction"("playerId", "account", "seq");
CREATE INDEX "ClanTreasuryTransaction_clanId_account_seq_idx" ON "ClanTreasuryTransaction"("clanId", "account", "seq");

-- ───────────────────────── G-8: Saldo-Kette und Projektion ─────────────────────────
-- bookMoney() bleibt der Schreibweg. Die DB prüft zusätzlich:
--   a) jede neue Zeile setzt die Kette fort: balanceAfter = letzter Saldo (nach seq) + amount,
--   b) beim COMMIT stimmt die Projektion mit dem letzten balanceAfter überein (aufgeschoben).
-- Damit fällt auch ein direktes player.update({ cash }) ohne Buchung auf.
-- Meldungen mit Standard-SQLSTATE (P0001), damit Prisma den Text durchreicht (TD-022).

CREATE FUNCTION "money_chain_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_prev   bigint;
  v_status "PlayerStatus";
BEGIN
  SELECT "status" INTO v_status FROM "Player" WHERE "id" = NEW."playerId";
  IF v_status = 'DELETED' AND NEW."reason" <> 'ACCOUNT_DELETION' THEN
    RAISE EXCEPTION 'PLAYER_DELETED: no new bookings for deleted player %', NEW."playerId";
  END IF;
  SELECT "balanceAfter" INTO v_prev FROM "MoneyTransaction"
   WHERE "playerId" = NEW."playerId" AND "account" = NEW."account" ORDER BY "seq" DESC LIMIT 1;
  IF NEW."balanceAfter" <> COALESCE(v_prev, 0) + NEW."amount" THEN
    RAISE EXCEPTION 'MONEY_CHAIN_BROKEN: % % balanceAfter % <> % + %', NEW."playerId", NEW."account",
      NEW."balanceAfter", COALESCE(v_prev, 0), NEW."amount";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "MoneyTransaction_chain" BEFORE INSERT ON "MoneyTransaction"
FOR EACH ROW EXECUTE FUNCTION "money_chain_check"();

CREATE FUNCTION "clan_chain_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_prev bigint;
BEGIN
  SELECT "balanceAfter" INTO v_prev FROM "ClanTreasuryTransaction"
   WHERE "clanId" = NEW."clanId" AND "account" = NEW."account" ORDER BY "seq" DESC LIMIT 1;
  IF NEW."balanceAfter" <> COALESCE(v_prev, 0) + NEW."amount" THEN
    RAISE EXCEPTION 'CLAN_CHAIN_BROKEN: % % balanceAfter % <> % + %', NEW."clanId", NEW."account",
      NEW."balanceAfter", COALESCE(v_prev, 0), NEW."amount";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ClanTreasuryTransaction_chain" BEFORE INSERT ON "ClanTreasuryTransaction"
FOR EACH ROW EXECUTE FUNCTION "clan_chain_check"();

-- Aufgeschoben: läuft beim COMMIT und liest den dann gültigen Stand. Ausgelöst von Änderungen an der
-- Projektion (Player.cash/bank) UND von neuen Journalzeilen (dann für den betroffenen Spieler).
CREATE FUNCTION "player_money_projection_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id   text;
  p      record;
  v_cash bigint;
  v_bank bigint;
BEGIN
  -- IF instead of CASE: a CASE expression resolves NEW."playerId" also on Player rows (no such field).
  IF TG_TABLE_NAME = 'Player' THEN v_id := NEW."id"; ELSE v_id := NEW."playerId"; END IF;
  SELECT "cash", "bank" INTO p FROM "Player" WHERE "id" = v_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT "balanceAfter" INTO v_cash FROM "MoneyTransaction" WHERE "playerId" = v_id AND "account" = 'CASH' ORDER BY "seq" DESC LIMIT 1;
  SELECT "balanceAfter" INTO v_bank FROM "MoneyTransaction" WHERE "playerId" = v_id AND "account" = 'BANK' ORDER BY "seq" DESC LIMIT 1;
  IF p."cash" <> COALESCE(v_cash, 0) OR p."bank" <> COALESCE(v_bank, 0) THEN
    RAISE EXCEPTION 'MONEY_PROJECTION_MISMATCH: player % cash %/% bank %/% (projection/journal)',
      v_id, p."cash", COALESCE(v_cash, 0), p."bank", COALESCE(v_bank, 0);
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Player_money_projection" AFTER INSERT OR UPDATE OF "cash", "bank" ON "Player"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "player_money_projection_check"();
CREATE CONSTRAINT TRIGGER "MoneyTransaction_projection" AFTER INSERT ON "MoneyTransaction"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "player_money_projection_check"();

CREATE FUNCTION "clan_treasury_projection_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id   text;
  c      record;
  v_cash bigint;
  v_bank bigint;
BEGIN
  IF TG_TABLE_NAME = 'Clan' THEN v_id := NEW."id"; ELSE v_id := NEW."clanId"; END IF;
  SELECT "treasuryCash", "treasuryBank" INTO c FROM "Clan" WHERE "id" = v_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT "balanceAfter" INTO v_cash FROM "ClanTreasuryTransaction" WHERE "clanId" = v_id AND "account" = 'CASH' ORDER BY "seq" DESC LIMIT 1;
  SELECT "balanceAfter" INTO v_bank FROM "ClanTreasuryTransaction" WHERE "clanId" = v_id AND "account" = 'BANK' ORDER BY "seq" DESC LIMIT 1;
  IF c."treasuryCash" <> COALESCE(v_cash, 0) OR c."treasuryBank" <> COALESCE(v_bank, 0) THEN
    RAISE EXCEPTION 'CLAN_PROJECTION_MISMATCH: clan % cash %/% bank %/% (projection/journal)',
      v_id, c."treasuryCash", COALESCE(v_cash, 0), c."treasuryBank", COALESCE(v_bank, 0);
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Clan_treasury_projection" AFTER INSERT OR UPDATE OF "treasuryCash", "treasuryBank" ON "Clan"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "clan_treasury_projection_check"();
CREATE CONSTRAINT TRIGGER "ClanTreasuryTransaction_projection" AFTER INSERT ON "ClanTreasuryTransaction"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "clan_treasury_projection_check"();
