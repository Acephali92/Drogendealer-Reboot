-- ═══════════════════════════════════════════════════════════════════════════════
-- Entwurf T-805-Nachtrag: anonyme Aktivitätsstatistik für das Balancing (DB-Reviewer, beratend)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Voraussetzung: t805.sql (PlayerSignalDaily mit actionCounts). Vorlage für Agent 3 (ADR-010/022).
-- Freigegeben von Agent 1 am 2026-12-24. Vorgaben:
--   * keine Spieler-ID, keine Rückverknüpfung, nur Verteilungen in festen Klassen,
--   * jede Klasse mit mindestens 5 Spielern (k ≥ 5), an Tagen mit weniger als 5 aktiven Spielern keine Zeile,
--   * erzeugt aus PlayerSignalDaily, bevor deren 90 Tage ablaufen.
-- Zweck: Agent 5 kalibriert die Aktivitätsprofile der Simulation an der Wirklichkeit. Getrennt von den
-- Verhaltenssignalen (Zweckbindung): Die Statistik wird nie für Verdachtsstufen verwendet.
--
-- Kleine Klassen werden mit der Nachbarklasse ZUSAMMENGEFASST, nicht unterdrückt: Bei Unterdrückung ließe
-- sich die fehlende Klasse aus „alle Spieler minus Rest“ zurückrechnen. Beim Zusammenfassen bleibt die
-- Summe gleich, und keine Zeile beschreibt weniger als 5 Spieler.

-- ───────────── Tabelle ─────────────
CREATE TABLE "ActivityHistogramDaily" (
  "day"           DATE NOT NULL,                       -- Berlin-Kalendertag
  "metric"        TEXT NOT NULL CHECK ("metric" IN ('ACTIVE_HOURS', 'TRAVELS')),
  "bucketVersion" SMALLINT NOT NULL DEFAULT 1,
  "classLow"      INTEGER NOT NULL CHECK ("classLow" >= 0),
  "classHigh"     INTEGER,                             -- NULL = nach oben offen
  "players"       INTEGER NOT NULL,
  "computedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("day", "metric", "classLow"),
  CONSTRAINT "ActivityHistogramDaily_k_anonymity" CHECK ("players" >= 5),
  CONSTRAINT "ActivityHistogramDaily_range" CHECK ("classHigh" IS NULL OR "classHigh" >= "classLow")
);

-- Feste Klassen v1 (Untergrenzen; die letzte ist nach oben offen)
--   ACTIVE_HOURS: Stunden mit mindestens einem Zug (Agent 5): 0–2, 3–5, 6–9, 10–14, ≥ 15
--   TRAVELS:      Fahrten am Tag (Agent 5, 2026-12-25):       0, 1, 2, 3–4, 5–7, 8–12, ≥ 13
--                 (fein im unteren Bereich, wo sich die Profile A–E unterscheiden)
CREATE FUNCTION "activity_class_bounds"(p_metric text) RETURNS integer[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_metric WHEN 'ACTIVE_HOURS' THEN ARRAY[0, 3, 6, 10, 15]
                       WHEN 'TRAVELS'      THEN ARRAY[0, 1, 2, 3, 5, 8, 13] END
$$;

-- Nur der Erzeuger schreibt und ersetzt Zeilen; UPDATE nie
CREATE FUNCTION "activity_histogram_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND current_setting('app.activity_regen', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' AND current_setting('app.activity_regen', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'ACTIVITY_READ_ONLY: ActivityHistogramDaily changes only through generate_activity_histogram()'
    USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER "ActivityHistogramDaily_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ActivityHistogramDaily"
FOR EACH ROW EXECUTE FUNCTION "activity_histogram_guard"();

-- ───────────── Erzeugung ─────────────
-- Täglich direkt nach aggregate_player_signals(gestern). Idempotent: ersetzt den Tag.
-- Aktiver Spieler = Zeile in PlayerSignalDaily mit actions ≥ 1. Verweigert offene Tage (Daten noch
-- unvollständig) und Tage älter als 90 Tage (Quelle schon gelöscht; ein Lauf würde den Tag sonst leeren).
CREATE FUNCTION "generate_activity_histogram"(p_day date, p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'))
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_today  date := ((p_now AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::date;
  v_active integer;
  v_metric text;
  v_bounds integer[];
  v_low integer[]; v_high integer[]; v_cnt integer[];
  v_rows integer := 0;
  i integer; j integer; n integer;
BEGIN
  IF p_day >= v_today THEN
    RAISE EXCEPTION 'ACTIVITY_DAY_OPEN: % is not over yet (Berlin today %)', p_day, v_today USING ERRCODE = 'P0001';
  END IF;
  IF p_day < v_today - 90 THEN
    RAISE EXCEPTION 'ACTIVITY_SOURCE_EXPIRED: daily figures for % are past 90 days', p_day USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('app.activity_regen', 'on', true);
  DELETE FROM "ActivityHistogramDaily" WHERE "day" = p_day;

  SELECT count(*) INTO v_active FROM "PlayerSignalDaily" WHERE "day" = p_day AND "actions" >= 1;
  IF v_active < 5 THEN
    PERFORM set_config('app.activity_regen', '', true);
    RETURN 0;
  END IF;

  FOREACH v_metric IN ARRAY ARRAY['ACTIVE_HOURS', 'TRAVELS'] LOOP
    v_bounds := "activity_class_bounds"(v_metric);
    n := cardinality(v_bounds);
    v_low := v_bounds;
    v_high := array(SELECT CASE WHEN k < n THEN v_bounds[k + 1] - 1 END FROM generate_series(1, n) k ORDER BY k);
    -- Spieler je Klasse zählen (Wert ≥ Untergrenze, nächste Untergrenze nicht erreicht)
    v_cnt := array(
      SELECT count(*) FILTER (WHERE x.v >= v_low[k] AND (v_high[k] IS NULL OR x.v <= v_high[k]))::integer
      FROM generate_series(1, n) k
      CROSS JOIN LATERAL (SELECT CASE v_metric
                                   WHEN 'ACTIVE_HOURS' THEN bit_count(d."activeHoursMask"::bit(32))::integer
                                   ELSE COALESCE((d."actionCounts" ->> 'TRAVEL')::integer, 0) END AS v
                          FROM "PlayerSignalDaily" d WHERE d."day" = p_day AND d."actions" >= 1) x
      GROUP BY k ORDER BY k);

    -- Erste Klasse unter 5 mit dem Nachbarn vereinigen (dem nächsten, bei der letzten dem vorigen)
    LOOP
      i := NULL;
      FOR k IN 1 .. cardinality(v_cnt) LOOP
        IF v_cnt[k] < 5 THEN i := k; EXIT; END IF;
      END LOOP;
      EXIT WHEN i IS NULL OR cardinality(v_cnt) = 1;
      j := CASE WHEN i < cardinality(v_cnt) THEN i + 1 ELSE i - 1 END;
      -- Klasse min(i,j) übernimmt beide, Klasse max(i,j) entfällt
      v_cnt[least(i, j)]  := v_cnt[i] + v_cnt[j];
      v_high[least(i, j)] := v_high[greatest(i, j)];
      v_low  := v_low[1:greatest(i, j) - 1]  || v_low[greatest(i, j) + 1:];
      v_high := v_high[1:greatest(i, j) - 1] || v_high[greatest(i, j) + 1:];
      v_cnt  := v_cnt[1:greatest(i, j) - 1]  || v_cnt[greatest(i, j) + 1:];
    END LOOP;

    FOR k IN 1 .. cardinality(v_cnt) LOOP
      INSERT INTO "ActivityHistogramDaily" ("day", "metric", "classLow", "classHigh", "players")
      VALUES (p_day, v_metric, v_low[k], v_high[k], v_cnt[k]);
      v_rows := v_rows + 1;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.activity_regen', '', true);
  RETURN v_rows;
END;
$$;

-- ───────────── Prüfungen B-6 (künftig in invariants.sql) ─────────────
CREATE FUNCTION "activity_violations"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'))
RETURNS TABLE (check_name text, ref text, detail text) LANGUAGE sql STABLE AS $$
  -- B-6 keine Zeile unter k = 5 (zusätzlich zum CHECK, falls dieser je gelockert würde)
  SELECT 'B-6 activity_k_anonymity', h."day"::text, h."metric" || ' ' || h."classLow" || ': ' || h."players"
  FROM "ActivityHistogramDaily" h WHERE h."players" < 5
  UNION ALL
  -- B-6 beide Metriken eines Tages beschreiben dieselben Spieler
  SELECT 'B-6 activity_totals_differ', t."day"::text, string_agg(t."metric" || '=' || t.total, ' ' ORDER BY t."metric")
  FROM (SELECT "day", "metric", sum("players") AS total FROM "ActivityHistogramDaily" GROUP BY 1, 2) t
  GROUP BY t."day" HAVING count(DISTINCT t.total) > 1 OR count(*) <> 2
  UNION ALL
  -- B-6 Klassen lückenlos ab 0, ohne Überschneidung, letzte offen
  SELECT 'B-6 activity_overlap', c."day"::text, c."metric" || ' ' || c."classLow"
  FROM (SELECT h.*, lag("classHigh") OVER w AS prev_high, row_number() OVER w AS rn,
               count(*) OVER (PARTITION BY "day", "metric") AS cnt
        FROM "ActivityHistogramDaily" h WINDOW w AS (PARTITION BY "day", "metric" ORDER BY "classLow")) c
  WHERE (c.rn = 1 AND c."classLow" <> 0)
     OR (c.rn > 1 AND (c.prev_high IS NULL OR c."classLow" <> c.prev_high + 1))
     OR (c.rn = c.cnt AND c."classHigh" IS NOT NULL)
  UNION ALL
  -- B-6 erzeugt, bevor die Quelle abläuft: Tag mit ≥ 5 aktiven Spielern, älter als 2 Tage, ohne Statistik
  SELECT 'B-6 activity_missing', d."day"::text, count(*) || ' active players'
  FROM "PlayerSignalDaily" d
  WHERE d."actions" >= 1 AND d."day" < ((p_now AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::date - 2
    AND NOT EXISTS (SELECT 1 FROM "ActivityHistogramDaily" h WHERE h."day" = d."day")
  GROUP BY d."day" HAVING count(*) >= 5
$$;
