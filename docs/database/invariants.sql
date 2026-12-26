-- ═══════════════════════════════════════════════════════════════════════════════
-- Konsistenzprüfungen der Journale – Stand main nach T-605 (Migration 20261224120000_network_retention)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Prüft die Invarianten aus docs/database/DATA_MODEL.md §3 direkt in der Datenbank, unabhängig vom
-- Anwendungscode. Seit #44 hat jedes Journal `seq` (J-3); die Ketten werden deshalb streng in
-- Buchungsreihenfolge geprüft.
--
--   psql "$DATABASE_URL" -f docs/database/invariants.sql
--
-- Ergebnis: eine Zeile je Verstoß. KEINE Zeile = konsistent. Liest nur; die Hilfsfunktion liegt in
-- pg_temp und verschwindet mit der Sitzung. Prüf-IDs = Invarianten-IDs aus DATA_MODEL.md §3
-- (M, I, K, P, J, L, W, Z), ergänzt um Querprüfungen (X) zwischen den Journalen, H (Heat, T-133) und
-- T (Löschfristen, T-605).
-- Verwendung: Review jeder Schemaänderung (Agent 1), Integrationstests, nächtlicher Check, Balancing.
-- Pflege: DB-Reviewer (beratend, ADR-022), Review durch Agent 3.
--
-- Noch nicht enthalten (Tabellen fehlen): Wahl/Kassensperre (T-309, siehe proposals/invariants-p1.sql
-- X-08/X-09), Verhaltenssignale B-1 bis B-6 (T-805, siehe proposals/t805.sql und t805-activity.sql).

CREATE OR REPLACE FUNCTION pg_temp.journal_violations()
RETURNS TABLE (check_name text, subject text, detail text)
LANGUAGE sql STABLE AS $$

  -- ───────────── Geld ─────────────

  -- M-4 Saldo-Kette: balanceAfter = laufende Summe je (Spieler, Konto) in seq-Reihenfolge
  SELECT 'M-4 money_chain', m."playerId" || '/' || m."account",
         'seq ' || m."seq" || ': balanceAfter ' || m."balanceAfter" || ' <> running sum ' || m.s
  FROM (SELECT t.*, sum(t."amount") OVER (PARTITION BY t."playerId", t."account" ORDER BY t."seq") AS s
        FROM "MoneyTransaction" t) m
  WHERE m."balanceAfter" <> m.s

  UNION ALL
  -- M-1 Projektion Player.cash/bank = Summe des Kontobuchs
  SELECT 'M-1 money_projection', p."id",
         'cash ' || p."cash" || ' vs journal ' || COALESCE(j.c, 0) || ', bank ' || p."bank" || ' vs journal ' || COALESCE(j.b, 0)
  FROM "Player" p
  LEFT JOIN (SELECT "playerId",
                    sum("amount") FILTER (WHERE "account" = 'CASH') AS c,
                    sum("amount") FILTER (WHERE "account" = 'BANK') AS b
             FROM "MoneyTransaction" GROUP BY "playerId") j ON j."playerId" = p."id"
  WHERE p."cash" <> COALESCE(j.c, 0) OR p."bank" <> COALESCE(j.b, 0)

  UNION ALL
  -- M-3 Jeder Spieler mit Kontobuch beginnt mit START_CAPITAL (erste Buchung je Spieler)
  SELECT 'M-3 start_capital_first', f."playerId", 'first booking seq ' || f."seq" || ' is ' || f."reason"
  FROM (SELECT DISTINCT ON ("playerId") "playerId", "seq", "reason"
        FROM "MoneyTransaction" ORDER BY "playerId", "seq") f
  WHERE f."reason" <> 'START_CAPITAL'

  UNION ALL
  -- X-07a Vorzeichen je Grund (DATA_MODEL.md §4): Quellen ≥ 0, Senken ≤ 0, Wäsche Bargeld − / Bank +
  SELECT 'X-07a money_sign', m."id", m."reason" || ' ' || m."account" || ' amount ' || m."amount"
  FROM "MoneyTransaction" m
  WHERE (m."reason" IN ('START_CAPITAL', 'TRADE_SELL', 'VEHICLE_SALE', 'EQUIPMENT_SALE', 'LOOT_GAINED',
                        'BUSINESS_INCOME', 'EMERGENCY_LOAN', 'CLAN_PAYOUT') AND m."amount" < 0)
     OR (m."reason" IN ('TRADE_BUY', 'TRAVEL_FUEL', 'TRAVEL_TICKET', 'BRIBE', 'CONFISCATION', 'VEHICLE_BUY',
                        'EQUIPMENT_BUY', 'CREW', 'BUSINESS_UPKEEP', 'LOAN_REPAYMENT', 'LOOT_LOST',
                        'ACCOUNT_DELETION', 'CLAN_DEPOSIT', 'CLAN_TAX') AND m."amount" > 0)
     OR (m."reason" = 'LAUNDERING' AND ((m."account" = 'CASH') <> (m."amount" < 0)))

  -- ───────────── Clankasse ─────────────

  UNION ALL
  -- K-1 Kette der Clankasse in seq-Reihenfolge
  SELECT 'K-1 clan_chain', c."clanId" || '/' || c."account",
         'seq ' || c."seq" || ': balanceAfter ' || c."balanceAfter" || ' <> running sum ' || c.s
  FROM (SELECT t.*, sum(t."amount") OVER (PARTITION BY t."clanId", t."account" ORDER BY t."seq") AS s
        FROM "ClanTreasuryTransaction" t) c
  WHERE c."balanceAfter" <> c.s

  UNION ALL
  -- K-1 Projektion Clan.treasuryCash/treasuryBank = Summe des Journals
  SELECT 'K-1 clan_projection', cl."id",
         'treasuryCash ' || cl."treasuryCash" || ' vs ' || COALESCE(j.c, 0) || ', treasuryBank ' || cl."treasuryBank" || ' vs ' || COALESCE(j.b, 0)
  FROM "Clan" cl
  LEFT JOIN (SELECT "clanId",
                    sum("amount") FILTER (WHERE "account" = 'CASH') AS c,
                    sum("amount") FILTER (WHERE "account" = 'BANK') AS b
             FROM "ClanTreasuryTransaction" GROUP BY "clanId") j ON j."clanId" = cl."id"
  WHERE cl."treasuryCash" <> COALESCE(j.c, 0) OR cl."treasuryBank" <> COALESCE(j.b, 0)

  UNION ALL
  -- X-04 Umbuchungen Spieler ↔ Clan: Summe beider Seiten je correlationId = 0
  SELECT 'X-04 clan_transfer_zero_sum', x."correlationId"::text, 'sum ' || sum(x."amount")
  FROM (SELECT "correlationId", "amount" FROM "MoneyTransaction" WHERE "reason" IN ('CLAN_DEPOSIT', 'CLAN_PAYOUT', 'CLAN_TAX')
        UNION ALL
        SELECT "correlationId", "amount" FROM "ClanTreasuryTransaction" WHERE "reason" IN ('DEPOSIT', 'PAYOUT', 'TAX')) x
  GROUP BY x."correlationId"
  HAVING sum(x."amount") <> 0

  UNION ALL
  -- X-09a Aufgelöste Clans: keine Mitglieder, leere Kasse
  SELECT 'X-09a dissolved_clan', c."id", 'members ' || (SELECT count(*) FROM "ClanMember" m WHERE m."clanId" = c."id")
         || ', cash ' || c."treasuryCash" || ', bank ' || c."treasuryBank"
  FROM "Clan" c
  WHERE c."dissolvedAt" IS NOT NULL
    AND (c."treasuryCash" <> 0 OR c."treasuryBank" <> 0 OR EXISTS (SELECT 1 FROM "ClanMember" m WHERE m."clanId" = c."id"))

  -- ───────────── Waren ─────────────

  UNION ALL
  -- I-1 Kette: quantityAfter = laufende Summe je (Spieler, Ware) in seq-Reihenfolge
  SELECT 'I-1 inventory_chain', i."playerId" || '/' || i."commodityId",
         'seq ' || i."seq" || ': quantityAfter ' || i."quantityAfter" || ' <> running sum ' || i.s
  FROM (SELECT t.*, sum(t."delta") OVER (PARTITION BY t."playerId", t."commodityId" ORDER BY t."seq") AS s
        FROM "InventoryMovement" t) i
  WHERE i."quantityAfter" <> i.s

  UNION ALL
  -- I-1 Projektion: Σ delta = Σ InventoryLot.quantity je (Spieler, Ware)
  SELECT 'I-1 inventory_projection', k."playerId" || '/' || k."commodityId",
         'journal ' || COALESCE(j.q, 0) || ' vs lots ' || COALESCE(l.q, 0)
  FROM (SELECT "playerId", "commodityId" FROM "InventoryMovement"
        UNION SELECT "playerId", "commodityId" FROM "InventoryLot") k
  LEFT JOIN (SELECT "playerId", "commodityId", sum("delta") AS q FROM "InventoryMovement" GROUP BY 1, 2) j USING ("playerId", "commodityId")
  LEFT JOIN (SELECT "playerId", "commodityId", sum("quantity") AS q FROM "InventoryLot" GROUP BY 1, 2) l USING ("playerId", "commodityId")
  WHERE COALESCE(j.q, 0) <> COALESCE(l.q, 0)

  -- ───────────── Markt ─────────────

  UNION ALL
  -- P-1/J-3 Version lückenlos 1..n je Markt, "alt" = "neu" der Vorgängerversion
  SELECT 'P-1 market_chain', c."cityId" || '/' || c."commodityId", 'version ' || c."version" || ' at position ' || c.rn || ' (' || c."cause" || ')'
  FROM (SELECT m.*, row_number() OVER w AS rn,
               lag(m."newStock") OVER w AS ps, lag(m."newNoise") OVER w AS pn, lag(m."newEvent") OVER w AS pe
        FROM "MarketStateChange" m
        WINDOW w AS (PARTITION BY m."cityId", m."commodityId" ORDER BY m."version")) c
  WHERE c."version" <> c.rn
     OR (c.rn > 1 AND (c."oldStock" IS DISTINCT FROM c.ps OR c."oldNoise" IS DISTINCT FROM c.pn OR c."oldEvent" IS DISTINCT FROM c.pe))
     OR (c.rn = 1 AND (c."cause" <> 'INITIAL' OR c."oldStock" IS NOT NULL))

  UNION ALL
  -- P-1 Marktzustand = höchste Version im Journal (Version, Bestand, Rauschen, Ereignis, Restdauer)
  SELECT 'P-1 market_projection', s."cityId" || '/' || s."commodityId",
         'state v' || s."version" || ' stock ' || s."stock" || ' vs journal ' || COALESCE('v' || l."version" || ' stock ' || l."newStock", 'none')
  FROM "MarketState" s
  LEFT JOIN LATERAL (SELECT * FROM "MarketStateChange" m
                     WHERE m."cityId" = s."cityId" AND m."commodityId" = s."commodityId"
                     ORDER BY m."version" DESC LIMIT 1) l ON true
  WHERE l."version" IS DISTINCT FROM s."version"
     OR l."newStock" IS DISTINCT FROM s."stock"
     OR l."newNoise" IS DISTINCT FROM s."noise"
     OR l."newEvent" IS DISTINCT FROM s."activeEvent"

  -- ───────────── Handel (Querprüfung) ─────────────

  UNION ALL
  -- X-03 Handel vollständig: genau eine Marktzeile TRADE mit refId = Handel, Geld TRADE_BUY/SELL über
  --      ∓ total und Ware TRADE_BUY/SELL über ± quantity – alles unter der correlationId des Handels
  SELECT 'X-03 trade_complete', t."id",
         'market rows ' || COALESCE(mk.n, 0) || ', money ' || COALESCE(mo.s::text, 'none') || ' vs total ' || t."total"
         || ', goods ' || COALESCE(g.s::text, 'none') || ' vs quantity ' || t."quantity"
  FROM "TradeTransaction" t
  LEFT JOIN (SELECT "refId", count(*) AS n, bool_and("correlationId" IS NOT NULL) AS c
             FROM "MarketStateChange" WHERE "cause" = 'TRADE' GROUP BY 1) mk ON mk."refId" = t."id"
  LEFT JOIN (SELECT "refId", "correlationId", sum("amount") AS s FROM "MoneyTransaction"
             WHERE "reason" IN ('TRADE_BUY', 'TRADE_SELL') GROUP BY 1, 2) mo ON mo."refId" = t."id" AND mo."correlationId" = t."correlationId"
  LEFT JOIN (SELECT "refId", "correlationId", sum("delta") AS s FROM "InventoryMovement"
             WHERE "reason" IN ('TRADE_BUY', 'TRADE_SELL') GROUP BY 1, 2) g ON g."refId" = t."id" AND g."correlationId" = t."correlationId"
  WHERE COALESCE(mk.n, 0) <> 1
     OR COALESCE(mo.s, 0) <> CASE t."side" WHEN 'BUY' THEN -t."total" ELSE t."total" END
     OR COALESCE(g.s, 0) <> CASE t."side" WHEN 'BUY' THEN t."quantity" ELSE -t."quantity" END

  UNION ALL
  -- X-03b Jede Handelsbuchung (Geld, Ware, Markt) gehört zu einem TradeTransaction
  SELECT 'X-03b trade_orphan', x.src || ' ' || x."id", 'refId ' || COALESCE(x."refId", 'NULL')
  FROM (SELECT 'money' AS src, "id", "refId" FROM "MoneyTransaction" WHERE "reason" IN ('TRADE_BUY', 'TRADE_SELL')
        UNION ALL SELECT 'goods', "id", "refId" FROM "InventoryMovement" WHERE "reason" IN ('TRADE_BUY', 'TRADE_SELL')
        UNION ALL SELECT 'market', "id", "refId" FROM "MarketStateChange" WHERE "cause" = 'TRADE') x
  WHERE NOT EXISTS (SELECT 1 FROM "TradeTransaction" t WHERE t."id" = x."refId")

  -- ───────────── Wäsche, Kredithai, Zufall (ADR-023) ─────────────

  UNION ALL
  -- W-1 Wäsche: Bargeld-Abgang = cashIn, Bank-Zugang = bankCredit, refId = Eintrag, gleiche correlationId
  SELECT 'W-1 laundering_money', l."id", 'cashIn ' || l."cashIn" || ' vs ' || COALESCE(mc.s::text, 'none')
         || ', bankCredit ' || l."bankCredit" || ' vs ' || COALESCE(mb.s::text, 'none')
  FROM "LaunderingEntry" l
  LEFT JOIN (SELECT "refId", "correlationId", sum("amount") AS s FROM "MoneyTransaction"
             WHERE "reason" = 'LAUNDERING' AND "account" = 'CASH' GROUP BY 1, 2) mc ON mc."refId" = l."id" AND mc."correlationId" = l."correlationId"
  LEFT JOIN (SELECT "refId", "correlationId", sum("amount") AS s FROM "MoneyTransaction"
             WHERE "reason" = 'LAUNDERING' AND "account" = 'BANK' GROUP BY 1, 2) mb ON mb."refId" = l."id" AND mb."correlationId" = l."correlationId"
  WHERE COALESCE(mc.s, 0) <> -l."cashIn" OR COALESCE(mb.s, 0) <> l."bankCredit"

  UNION ALL
  -- W-1 Jede LAUNDERING-Buchung gehört zu einem LaunderingEntry
  SELECT 'W-1 laundering_orphan', m."id", m."account" || ' ' || m."amount" || ', refId ' || COALESCE(m."refId", 'NULL')
  FROM "MoneyTransaction" m
  WHERE m."reason" = 'LAUNDERING'
    AND NOT EXISTS (SELECT 1 FROM "LaunderingEntry" l WHERE l."id" = m."refId")

  UNION ALL
  -- W-2 Tageslimit-Buchführung: usedTodayBefore = Σ cashIn früherer Einträge (seq) je (Spieler, Stufe, Tag)
  SELECT 'W-2 laundering_daily_used', l."id",
         l."tier" || ' day ' || l."day" || ': usedTodayBefore ' || l."usedTodayBefore" || ' <> ' || l.s
  FROM (SELECT e.*, COALESCE(sum(e."cashIn") OVER (PARTITION BY e."playerId", e."tier", e."day" ORDER BY e."seq"
                                                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS s
        FROM "LaunderingEntry" e) l
  WHERE l."usedTodayBefore" <> l.s

  UNION ALL
  -- L-2 Kredithai: Auszahlung genau einmal über principal, repayTotal + Σ Tilgungen = outstanding,
  --     REPAID ⇔ outstanding = 0
  SELECT 'L-2 loan', k."id",
         'payout ' || COALESCE(po.s::text, 'none') || ' (' || COALESCE(po.n, 0) || 'x) vs principal ' || k."principal"
         || ', repayTotal ' || k."repayTotal" || ' + repaid ' || COALESCE(rp.s, 0) || ' vs outstanding ' || k."outstanding"
         || ', closeReason ' || COALESCE(k."closeReason"::text, '-')
  FROM "LoanSharkLoan" k
  LEFT JOIN (SELECT "refId", sum("amount") AS s, count(*) AS n FROM "MoneyTransaction"
             WHERE "reason" = 'EMERGENCY_LOAN' GROUP BY 1) po ON po."refId" = k."id"
  LEFT JOIN (SELECT "refId", sum("amount") AS s FROM "MoneyTransaction"
             WHERE "reason" = 'LOAN_REPAYMENT' GROUP BY 1) rp ON rp."refId" = k."id"
  WHERE COALESCE(po.n, 0) <> 1 OR po.s <> k."principal"
     OR k."repayTotal" + COALESCE(rp.s, 0) <> k."outstanding"
     OR ((k."closeReason" = 'REPAID') <> (k."outstanding" = 0))

  UNION ALL
  -- L-2 Jede Kredit-Buchung gehört zu einem Kredit des Spielers
  SELECT 'L-2 loan_orphan', m."id", m."reason" || ', refId ' || COALESCE(m."refId", 'NULL')
  FROM "MoneyTransaction" m
  WHERE m."reason" IN ('EMERGENCY_LOAN', 'LOAN_REPAYMENT')
    AND NOT EXISTS (SELECT 1 FROM "LoanSharkLoan" k WHERE k."id" = m."refId" AND k."playerId" = m."playerId")

  UNION ALL
  -- Z-1 Beschlagnahme nur nach eingetretener Zufallsentscheidung: jede CONFISCATION (Geld, Ware)
  --     verweist auf ein GameEvent mit occurred = true, das denselben Spieler betrifft
  SELECT 'Z-1 confiscation_event', x.src || ' ' || x."id", 'refId ' || COALESCE(x."refId", 'NULL')
  FROM (SELECT 'money' AS src, "id", "refId", "playerId" FROM "MoneyTransaction" WHERE "reason" = 'CONFISCATION'
        UNION ALL SELECT 'goods', "id", "refId", "playerId" FROM "InventoryMovement" WHERE "reason" = 'CONFISCATION') x
  WHERE NOT EXISTS (SELECT 1 FROM "GameEvent" e
                    WHERE e."id" = x."refId" AND e."occurred" AND e."playerId" = x."playerId")

  UNION ALL
  -- X-07 Beute erzeugt kein Geld: je correlationId Σ LOOT_GAINED ≤ Σ |LOOT_LOST| (Rest = Hehlerabschlag);
  --      NPC-Beute (nur LOOT_GAINED, Akteur NPC) ist ausgenommen
  SELECT 'X-07 loot_creates_money', m."correlationId"::text,
         'gained ' || COALESCE(sum(m."amount") FILTER (WHERE m."reason" = 'LOOT_GAINED'), 0)
         || ' lost ' || COALESCE(sum(m."amount") FILTER (WHERE m."reason" = 'LOOT_LOST'), 0)
  FROM "MoneyTransaction" m
  WHERE m."reason" IN ('LOOT_GAINED', 'LOOT_LOST')
  GROUP BY m."correlationId"
  HAVING count(*) FILTER (WHERE m."reason" = 'LOOT_LOST') > 0
     AND COALESCE(sum(m."amount") FILTER (WHERE m."reason" = 'LOOT_GAINED'), 0)
         > -COALESCE(sum(m."amount") FILTER (WHERE m."reason" = 'LOOT_LOST'), 0)

  -- ───────────── Zeit und Kontext ─────────────

  UNION ALL
  -- J-2 Weltuhr lückenlos ab dem ersten verarbeiteten Tick (T-104, TD-023). Zwischen Tick 0
  --     (Welterzeugung) und dem ersten Lauf des Tick-Jobs darf eine Lücke sein: dueTicks() startet
  --     auf einer neuen Welt beim aktuellen Tick. Danach holt der Job jeden Tick nach.
  SELECT 'J-2 world_tick_gap', 'ticks ' || (g."tick" + 1) || '..' || (g.next - 1), 'missing'
  FROM (SELECT "tick", lead("tick") OVER (ORDER BY "tick") AS next FROM "WorldTick" WHERE "tick" > 0) g
  WHERE g.next > g."tick" + 1
  UNION ALL
  SELECT 'J-2 world_tick_unfinished', 'tick ' || w."tick", 'finishedAt NULL but a later tick exists'
  FROM "WorldTick" w
  WHERE w."finishedAt" IS NULL AND w."tick" < (SELECT max("tick") FROM "WorldTick")

  UNION ALL
  -- J-2 Spielzüge (CommandLog, ohne FK auf WorldTick) tragen einen existierenden Tick
  SELECT 'J-2 command_tick', c."id", c."command" || ' tick ' || c."tick"
  FROM "CommandLog" c
  WHERE NOT EXISTS (SELECT 1 FROM "WorldTick" w WHERE w."tick" = c."tick")

  -- ───────────── Heat (T-133, TD-032) ─────────────

  UNION ALL
  -- H-1 heatTick liegt nicht in der Zukunft: Der gespeicherte Wert gilt ab einem Tick, der schon begonnen
  --     hat (addHeat schreibt den aktuellen Tick, der Backfill einen gestarteten Tick oder 0).
  --     Läge er später, würde der Zerfall bis dahin ausgesetzt.
  SELECT 'H-1 heat_tick_future', h."playerId" || '/' || h."cityId",
         'heatTick ' || h."heatTick" || ' > last started tick ' || COALESCE((SELECT max("tick") FROM "WorldTick")::text, 'none')
  FROM "PlayerCityHeat" h
  WHERE h."heatTick" > COALESCE((SELECT max("tick") FROM "WorldTick"), 0)

  UNION ALL
  -- H-2 Heat ist nie negativ (CHECK PlayerCityHeat_heat_nonnegative; die Prüfung fällt auf, falls er fehlt).
  --     Die Obergrenze heat.max steht in parameters.toml und wird hier nicht geprüft.
  SELECT 'H-2 heat_negative', h."playerId" || '/' || h."cityId", 'heat ' || h."heat"
  FROM "PlayerCityHeat" h
  WHERE h."heat" < 0

  -- ───────────── Löschfristen (T-605, ADR-015/ADR-026) ─────────────
  -- Die Löschjobs purge_network_data() und purge_command_log() laufen stündlich im Prozess mit dem Tick-Job.
  -- Bleibt ein Lauf aus, fallen die Fristen hier auf. Absichtlich unabhängig von network_retention_violations()
  -- geschrieben: Wird dort eine Frist geändert, meldet diese Prüfung es. Toleranz 1 h (ein Joblauf),
  -- Zeitbasis UTC (TD-032).

  UNION ALL
  -- T-1 IP-Adresse und User-Agent im Klartext höchstens 7 Tage
  SELECT 'T-1 plain_network_data_expired', r."id", 'createdAt ' || r."createdAt"
  FROM "RefreshToken" r
  WHERE r."createdAt" < (now() AT TIME ZONE 'UTC') - interval '7 days 1 hour'
    AND (r."ip" IS NOT NULL OR r."userAgent" IS NOT NULL)

  UNION ALL
  -- T-1 ihre HMAC-Hashes höchstens 30 Tage
  SELECT 'T-1 network_hash_expired', r."id", 'createdAt ' || r."createdAt"
  FROM "RefreshToken" r
  WHERE r."createdAt" < (now() AT TIME ZONE 'UTC') - interval '30 days 1 hour'
    AND (r."ipHash" IS NOT NULL OR r."userAgentHash" IS NOT NULL)

  UNION ALL
  -- T-1 Token, die seit mehr als 30 Tagen abgelaufen sind, sind gelöscht
  SELECT 'T-1 expired_token_kept', r."id", 'expiresAt ' || r."expiresAt"
  FROM "RefreshToken" r
  WHERE r."expiresAt" < (now() AT TIME ZONE 'UTC') - interval '30 days 1 hour'

  UNION ALL
  -- T-1 Zeitpunkte von Spielzügen (CommandLog) höchstens 7 Tage
  SELECT 'T-1 command_log_expired', c."id", 'createdAt ' || c."createdAt"
  FROM "CommandLog" c
  WHERE c."createdAt" < (now() AT TIME ZONE 'UTC') - interval '7 days 1 hour'

  -- ───────────── Kontolöschung ─────────────

  UNION ALL
  -- L-1 / ADR-017 Gelöschte Spieler: ohne Vermögen, Besitz, Mitgliedschaft, Heat und offenen Kredit
  SELECT 'L-1 deleted_player', p."id", 'still has: ' || concat_ws(', ',
           CASE WHEN p."cash" <> 0 OR p."bank" <> 0 THEN 'money' END,
           CASE WHEN EXISTS (SELECT 1 FROM "InventoryLot" x WHERE x."playerId" = p."id") THEN 'goods' END,
           CASE WHEN EXISTS (SELECT 1 FROM "Vehicle" x WHERE x."playerId" = p."id") THEN 'vehicles' END,
           CASE WHEN EXISTS (SELECT 1 FROM "PlayerEquipment" x WHERE x."playerId" = p."id") THEN 'equipment' END,
           CASE WHEN EXISTS (SELECT 1 FROM "ClanMember" x WHERE x."playerId" = p."id") THEN 'clan membership' END,
           CASE WHEN EXISTS (SELECT 1 FROM "PlayerCityHeat" x WHERE x."playerId" = p."id") THEN 'heat' END,
           CASE WHEN EXISTS (SELECT 1 FROM "LoanSharkLoan" x WHERE x."playerId" = p."id" AND x."closedTick" IS NULL) THEN 'open loan' END)
  FROM "Player" p
  WHERE p."status" = 'DELETED'
    AND (p."cash" <> 0 OR p."bank" <> 0
         OR EXISTS (SELECT 1 FROM "InventoryLot" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "Vehicle" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "PlayerEquipment" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "ClanMember" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "PlayerCityHeat" x WHERE x."playerId" = p."id")
         OR EXISTS (SELECT 1 FROM "LoanSharkLoan" x WHERE x."playerId" = p."id" AND x."closedTick" IS NULL))
$$;

SELECT * FROM pg_temp.journal_violations() ORDER BY 1, 2;
