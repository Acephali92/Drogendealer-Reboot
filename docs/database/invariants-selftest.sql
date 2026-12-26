-- ═══════════════════════════════════════════════════════════════════════════════
-- Selbsttest für docs/database/invariants.sql (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Voraussetzung: Superuser-Rechte (Gegenproben mit session_replication_role = replica);
--    leere Datenbank mit allen Migrationen von main (prisma migrate deploy).
-- Aufruf (aus docs/database/):  psql "$URL" -v ON_ERROR_STOP=1 -f invariants-selftest.sql
--
-- Baut in EINER Transaktion ein Szenario über die echten Trigger und Defaults des Schemas auf:
-- Startkapital, Kauf und Verkauf, Markt-Tick, Wäsche, Kredithai, Polizeikontrolle, Clan-Einzahlung,
-- Heat, Kontolöschung. Danach müssen alle Prüfungen leer sein. Anschließend wird jede Prüfgruppe einzeln
-- an den Triggern vorbei verletzt (session_replication_role = replica) und muss genau anschlagen.
-- Am Ende ROLLBACK: die Datenbank bleibt leer.
-- pg_temp.book() bildet bookMoney() nach (backend/src/modules/money/ledger.ts).

-- Abbruch-Schutz: ein Fehler beendet das Skript sofort, auch ohne "-v ON_ERROR_STOP=1" beim Aufruf.
-- Sonst stünde am Ende trotz Fehler die Erfolgsmeldung da.
\set ON_ERROR_STOP on
-- Superuser-Prüfung: Die Gegenproben setzen session_replication_role = replica, um Trigger zu
-- umgehen. Das darf nur ein Superuser. Ohne diese Rechte bricht der Test hier mit klarer Meldung ab.
DO $$
BEGIN
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'SELFTEST_NEEDS_SUPERUSER: % is not a superuser; run this self-test as a superuser on a throw-away database (session_replication_role = replica)', current_user;
  END IF;
END $$;
\set QUIET on
\set VERBOSITY terse
\o /dev/null
BEGIN;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF;
  RAISE NOTICE 'ok  %', p_msg;
END $$;

CREATE FUNCTION pg_temp.book(p_player text, p_account "MoneyAccount", p_amount bigint,
                             p_reason "MoneyTransactionReason", p_ref text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  IF p_account = 'CASH' THEN
    UPDATE "Player" SET "cash" = "cash" + p_amount WHERE "id" = p_player AND "cash" + p_amount >= 0 RETURNING "cash" INTO v;
  ELSE
    UPDATE "Player" SET "bank" = "bank" + p_amount WHERE "id" = p_player AND "bank" + p_amount >= 0 RETURNING "bank" INTO v;
  END IF;
  IF v IS NULL THEN RAISE EXCEPTION 'INSUFFICIENT_FUNDS'; END IF;
  INSERT INTO "MoneyTransaction" ("id","playerId","account","amount","balanceAfter","reason","refId")
    VALUES (gen_random_uuid()::text, p_player, p_account, p_amount, v, p_reason, p_ref);
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.ctx(p_tick int, p_corr text, p_actor text, p_player text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_journal_context(p_tick, p_corr::uuid, p_actor, p_player);
$$;

CREATE FUNCTION pg_temp.market_ctx(p_cause text, p_ref text, p_detail jsonb) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.market_change_cause', p_cause, true),
         set_config('app.market_change_ref', COALESCE(p_ref, ''), true),
         set_config('app.market_change_detail', p_detail::text, true);
$$;

\ir invariants.sql

-- Erwartet: genau diese Prüfungen schlagen an (kommagetrennt, sortiert)
CREATE FUNCTION pg_temp.violations() RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(DISTINCT check_name, ',' ORDER BY check_name), '') FROM pg_temp.journal_violations()
$$;

-- ── Welt ──────────────────────────────────────────────────────────────────────
-- Tick 0 legt die Migration selbst an (Parameterfassung "legacy").
INSERT INTO "ParameterSet" ("hash","version","content") VALUES ('sha-self','0.0.0','[meta]');
INSERT INTO "WorldTick" ("tick","parameterSetHash","finishedAt") VALUES (0,'sha-self',now()) ON CONFLICT ("tick") DO NOTHING;
INSERT INTO "WorldTick" ("tick","parameterSetHash") VALUES (1,'sha-self');
INSERT INTO "City" ("id","slug") VALUES ('c_ber','berlin');
INSERT INTO "Commodity" ("id","slug") VALUES ('g_gras','gras');
INSERT INTO "User" ("id","email","username","passwordHash","updatedAt","ageConfirmedAt") VALUES
  ('u_a','a@example.test','anna','x',now(),now()), ('u_b','b@example.test','bert','x',now(),now());
INSERT INTO "Player" ("id","userId","name","updatedAt") VALUES ('p_a','u_a','Anna',now()), ('p_b','u_b','Bert',now());

SELECT pg_temp.ctx(0, '00000000-0000-0000-0000-000000000001', 'SYSTEM');
SELECT pg_temp.book('p_a','CASH',200000,'START_CAPITAL'), pg_temp.book('p_b','CASH',200000,'START_CAPITAL');
INSERT INTO "MarketState" ("id","cityId","commodityId","stock","updatedAt") VALUES ('m1','c_ber','g_gras',1000,now());

-- ── Kauf (Tick 1): Handel, Markt, Ware, Geld unter einer correlationId ─────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000a1', 'PLAYER', 'p_a');
INSERT INTO "TradeTransaction" ("id","playerId","cityId","commodityId","side","quantity","unitPrice","total")
  VALUES ('t1','p_a','c_ber','g_gras','BUY',10,844,8440);
SELECT pg_temp.market_ctx('TRADE','t1','{"q":10,"l_handel":0,"spread":0.1}');
UPDATE "MarketState" SET "stock" = 990 WHERE "id"='m1';
INSERT INTO "InventoryLot" ("id","playerId","commodityId","quantity","costBasis","acquiredTick") VALUES ('l1','p_a','g_gras',10,8440,1);
INSERT INTO "InventoryMovement" ("id","playerId","commodityId","delta","quantityAfter","reason","refId") VALUES ('im1','p_a','g_gras',10,10,'TRADE_BUY','t1');
SELECT pg_temp.book('p_a','CASH',-8440,'TRADE_BUY','t1');

-- Markt-Tick
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000b1', 'SYSTEM');
SELECT pg_temp.market_ctx('TICK',NULL,'{"S_before":990,"S_target":1000,"x_before":0,"z":-1.19,"x_after":-0.018}');
UPDATE "MarketState" SET "stock" = 990.2, "noise" = -0.018 WHERE "id"='m1';

-- Verkauf von 4 Einheiten
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000a2', 'PLAYER', 'p_a');
INSERT INTO "TradeTransaction" ("id","playerId","cityId","commodityId","side","quantity","unitPrice","total")
  VALUES ('t2','p_a','c_ber','g_gras','SELL',4,760,3040);
SELECT pg_temp.market_ctx('TRADE','t2','{"q":4,"l_handel":0,"spread":0.1}');
UPDATE "MarketState" SET "stock" = 994.2 WHERE "id"='m1';
UPDATE "InventoryLot" SET "quantity" = 6, "costBasis" = 5064 WHERE "id"='l1';
INSERT INTO "InventoryMovement" ("id","playerId","commodityId","delta","quantityAfter","reason","refId") VALUES ('im2','p_a','g_gras',-4,6,'TRADE_SELL','t2');
SELECT pg_temp.book('p_a','CASH',3040,'TRADE_SELL','t2');

-- ── Wäsche (W0 Glücksspiel) ───────────────────────────────────────────────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000c1', 'PLAYER', 'p_a');
INSERT INTO "LaunderingEntry" ("id","playerId","tier","day","requested","cashIn","rate","roll","gambleNumber","bankCredit","finanzenLevel","usedTodayBefore","xpGained")
  VALUES ('le1','p_a','GAMBLING',0,10000,10000,0.7,0.42,1,7000,0,0,5);
SELECT pg_temp.book('p_a','CASH',-10000,'LAUNDERING','le1'), pg_temp.book('p_a','BANK',7000,'LAUNDERING','le1');
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000c2', 'PLAYER', 'p_a');
INSERT INTO "LaunderingEntry" ("id","playerId","tier","day","requested","cashIn","rate","roll","gambleNumber","bankCredit","finanzenLevel","usedTodayBefore","xpGained")
  VALUES ('le2','p_a','GAMBLING',0,5000,5000,0.5,0.9,2,2500,0,10000,2);
SELECT pg_temp.book('p_a','CASH',-5000,'LAUNDERING','le2'), pg_temp.book('p_a','BANK',2500,'LAUNDERING','le2');

-- ── Polizeikontrolle: Treffer, alles Mitgeführte beschlagnahmt ────────────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000d1', 'SYSTEM');
INSERT INTO "GameEvent" ("id","type","playerId","cityId","probability","roll","occurred","detail")
  VALUES ('ev1','POLICE_CONTROL','p_a','c_ber',0.12,0.05,true,'{"decision":"COOPERATE"}');
SELECT pg_temp.book('p_a','CASH',-(SELECT "cash" FROM "Player" WHERE "id"='p_a'),'CONFISCATION','ev1');
INSERT INTO "InventoryMovement" ("id","playerId","commodityId","delta","quantityAfter","reason","refId") VALUES ('im3','p_a','g_gras',-6,0,'CONFISCATION','ev1');
DELETE FROM "InventoryLot" WHERE "id"='l1';

-- ── Kredithai: Auszahlung, Teil-Tilgung ───────────────────────────────────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000e1', 'PLAYER', 'p_a');
INSERT INTO "LoanSharkLoan" ("id","playerId","principal","repayTotal","outstanding","openedTick","updatedAt")
  VALUES ('k1','p_a',200000,200000,200000,1,now());
SELECT pg_temp.book('p_a','CASH',200000,'EMERGENCY_LOAN','k1');
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000e2', 'PLAYER', 'p_a');
SELECT pg_temp.book('p_a','CASH',-50000,'LOAN_REPAYMENT','k1');
UPDATE "LoanSharkLoan" SET "outstanding" = 150000 WHERE "id"='k1';

-- ── Clan: Einzahlung beidseitig ───────────────────────────────────────────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000f1', 'PLAYER', 'p_b');
INSERT INTO "Clan" ("id","name","tag") VALUES ('cl1','Die Kioskbande','KIO');
INSERT INTO "ClanMember" ("id","clanId","playerId","role") VALUES ('m_b','cl1','p_b','GODFATHER');
SELECT pg_temp.book('p_b','CASH',-50000,'CLAN_DEPOSIT');
UPDATE "Clan" SET "treasuryCash" = 50000 WHERE "id"='cl1';
INSERT INTO "ClanTreasuryTransaction" ("id","clanId","playerId","account","amount","balanceAfter","reason") VALUES ('ct1','cl1','p_b','CASH',50000,50000,'DEPOSIT');

-- ── Heat (T-133): Bert hat in Tick 1 Heat in Berlin bekommen ──────────────────
INSERT INTO "PlayerCityHeat" ("playerId","cityId","heat","heatTick","updatedAt") VALUES ('p_b','c_ber',12.5,1,now());

-- ── Spielzug-Protokoll ────────────────────────────────────────────────────────
INSERT INTO "CommandLog" ("id","playerId","idempotencyKey","command","requestHash","statusCode","response","tick")
  VALUES ('cmd1','p_a','k-1','POST /trade','h',201,'{}',1);

-- ── Sitzung (T-605): Bert meldet sich an; Klartext und HMAC zusammen ─────────
INSERT INTO "RefreshToken" ("id","userId","tokenHash","expiresAt","ip","userAgent","ipHash","userAgentHash")
  VALUES ('rt1','u_b','th-1',now() + interval '30 days','203.0.113.7','Mozilla/5.0',repeat('a',64),repeat('b',64));

-- ── Kontolöschung Anna (ADR-017): Vermögen und Kredit verfallen ───────────────
SELECT pg_temp.ctx(1, '00000000-0000-0000-0000-0000000000f9', 'SYSTEM');
SELECT pg_temp.book('p_a','CASH',-(SELECT "cash" FROM "Player" WHERE "id"='p_a'),'ACCOUNT_DELETION');
SELECT pg_temp.book('p_a','BANK',-(SELECT "bank" FROM "Player" WHERE "id"='p_a'),'ACCOUNT_DELETION');
UPDATE "LoanSharkLoan" SET "closedTick" = 1, "closeReason" = 'FORFEITED' WHERE "id"='k1';
DELETE FROM "PlayerCityHeat" WHERE "playerId"='p_a';
UPDATE "Player" SET "status"='DELETED', "deletedAt"=now(), "userId"=NULL, "name"='Gelöschter Spieler #3fa9c1' WHERE "id"='p_a';
DELETE FROM "User" WHERE "id"='u_a';

SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.ok(pg_temp.violations() = '', 'scenario with trade, tick, laundering, control, loan, clan, deletion: no violations');

-- ── Gegenproben: jede Verletzung an den Triggern vorbei muss genau ihre Prüfung auslösen ──
SET LOCAL session_replication_role = replica;

CREATE FUNCTION pg_temp.expect(p_sql text, p_checks text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    got := pg_temp.violations();
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = got;   -- Rücksprung: Änderung zurückrollen
  EXCEPTION WHEN no_data_found THEN
    got := SQLERRM;
  END;
  IF got IS DISTINCT FROM p_checks THEN
    RAISE EXCEPTION 'FAIL: % → expected [%] got [%]', p_sql, p_checks, got;
  END IF;
  RAISE NOTICE 'ok  detected [%]', got;
END $$;

SELECT pg_temp.expect($$UPDATE "Player" SET "cash" = "cash" + 1 WHERE "id"='p_b'$$, 'M-1 money_projection');
SELECT pg_temp.expect($$INSERT INTO "MoneyTransaction" ("id","playerId","account","amount","balanceAfter","reason","tick","correlationId","actorType")
                        VALUES ('x1','p_b','CASH',5,1,'LOOT_GAINED',1,gen_random_uuid(),'SYSTEM')$$, 'M-1 money_projection,M-4 money_chain');
SELECT pg_temp.expect($$UPDATE "MoneyTransaction" SET "reason"='ADMIN' WHERE "reason"='START_CAPITAL' AND "playerId"='p_b'$$, 'M-3 start_capital_first');
SELECT pg_temp.expect($$UPDATE "MoneyTransaction" SET "reason"='LOAN_REPAYMENT' WHERE "reason"='START_CAPITAL' AND "playerId"='p_b'$$,
                      'L-2 loan_orphan,M-3 start_capital_first,X-07a money_sign');
SELECT pg_temp.expect($$UPDATE "Clan" SET "treasuryCash" = 1 WHERE "id"='cl1'$$, 'K-1 clan_projection');
SELECT pg_temp.expect($$UPDATE "ClanTreasuryTransaction" SET "amount" = 40000, "balanceAfter" = 40000$$, 'K-1 clan_projection,X-04 clan_transfer_zero_sum');
SELECT pg_temp.expect($$UPDATE "Clan" SET "dissolvedAt" = now() WHERE "id"='cl1'$$, 'X-09a dissolved_clan');
SELECT pg_temp.expect($$UPDATE "InventoryMovement" SET "quantityAfter" = 11 WHERE "id"='im1'$$, 'I-1 inventory_chain');
SELECT pg_temp.expect($$INSERT INTO "InventoryLot" ("id","playerId","commodityId","quantity","acquiredTick") VALUES ('lx','p_b','g_gras',3,1)$$, 'I-1 inventory_projection');
SELECT pg_temp.expect($$UPDATE "MarketState" SET "stock" = 1 WHERE "id"='m1'$$, 'P-1 market_projection');
SELECT pg_temp.expect($$UPDATE "MarketStateChange" SET "oldStock" = 1 WHERE "cause"='TICK'$$, 'P-1 market_chain');
SELECT pg_temp.expect($$UPDATE "TradeTransaction" SET "total" = 1 WHERE "id"='t1'$$, 'X-03 trade_complete');
SELECT pg_temp.expect($$UPDATE "MoneyTransaction" SET "refId" = 'nope' WHERE "refId"='t2'$$, 'X-03 trade_complete,X-03b trade_orphan');
SELECT pg_temp.expect($$UPDATE "LaunderingEntry" SET "bankCredit" = 1 WHERE "id"='le1'$$, 'W-1 laundering_money');
SELECT pg_temp.expect($$UPDATE "MoneyTransaction" SET "refId" = NULL WHERE "refId"='le2' AND "account"='BANK'$$, 'W-1 laundering_money,W-1 laundering_orphan');
SELECT pg_temp.expect($$UPDATE "LaunderingEntry" SET "usedTodayBefore" = 0 WHERE "id"='le2'$$, 'W-2 laundering_daily_used');
SELECT pg_temp.expect($$UPDATE "LoanSharkLoan" SET "outstanding" = 1 WHERE "id"='k1'$$, 'L-2 loan');
SELECT pg_temp.expect($$UPDATE "GameEvent" SET "occurred" = false, "roll" = 0.5 WHERE "id"='ev1'$$, 'Z-1 confiscation_event');
SELECT pg_temp.expect($$INSERT INTO "MoneyTransaction" ("id","playerId","account","amount","balanceAfter","reason","tick","correlationId","actorType") VALUES
                        ('x2','p_b','CASH',-500,149500,'LOOT_LOST',1,'00000000-0000-0000-0000-00000000aaaa','SYSTEM'),
                        ('x3','p_b','CASH',900,150400,'LOOT_GAINED',1,'00000000-0000-0000-0000-00000000aaaa','SYSTEM')$$,
                      'M-1 money_projection,X-07 loot_creates_money');
SELECT pg_temp.expect($$INSERT INTO "WorldTick" ("tick","parameterSetHash") VALUES (3,'sha-self')$$, 'J-2 world_tick_gap,J-2 world_tick_unfinished');
SELECT pg_temp.expect($$UPDATE "CommandLog" SET "tick" = 7$$, 'J-2 command_tick');
SELECT pg_temp.expect($$INSERT INTO "PlayerCityHeat" ("playerId","cityId","heat","heatTick","updatedAt") VALUES ('p_a','c_ber',1,1,now())$$, 'L-1 deleted_player');
SELECT pg_temp.expect($$UPDATE "PlayerCityHeat" SET "heatTick" = 99 WHERE "playerId"='p_b'$$, 'H-1 heat_tick_future');
-- Der CHECK gilt auch mit session_replication_role = replica; für die Gegenprobe wird er im Rahmen der
-- zurückgerollten Untertransaktion entfernt.
SELECT pg_temp.expect($$ALTER TABLE "PlayerCityHeat" DROP CONSTRAINT "PlayerCityHeat_heat_nonnegative";
                        UPDATE "PlayerCityHeat" SET "heat" = -1 WHERE "playerId"='p_b'$$, 'H-2 heat_negative');
-- Löschfristen T-605: ein ausgebliebener Joblauf (Toleranz 1 h)
SELECT pg_temp.expect($$UPDATE "RefreshToken" SET "createdAt" = now() - interval '7 days 30 minutes'$$, '');
SELECT pg_temp.expect($$UPDATE "RefreshToken" SET "createdAt" = now() - interval '8 days'$$, 'T-1 plain_network_data_expired');
SELECT pg_temp.expect($$UPDATE "RefreshToken" SET "ip" = NULL, "userAgent" = NULL, "createdAt" = now() - interval '31 days'$$,
                      'T-1 network_hash_expired');
SELECT pg_temp.expect($$UPDATE "RefreshToken" SET "expiresAt" = now() - interval '31 days'$$, 'T-1 expired_token_kept');
SELECT pg_temp.expect($$UPDATE "CommandLog" SET "createdAt" = now() - interval '8 days'$$, 'T-1 command_log_expired');

SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok(pg_temp.violations() = '', 'all counter-checks rolled back, data consistent again');

ROLLBACK;
\o
\echo 'invariants selftest passed'
