-- T-605 (TD-037): Löschfristen für IP-Adresse und User-Agent (ADR-015, Nachtrag 2026-12-10) und
-- CommandLog nach 7 Tagen (ADR-026, Befund aus dem T-805-Entwurf). Vorlage: docs/database/proposals/t605.sql
-- (DB-Reviewer, #67), von Hand ergänzt (UTC-Absicherung, Altdaten, purge_command_log).

-- Die Fristen vergleichen Prisma-Zeitstempel (UTC) mit now() AT TIME ZONE 'UTC'; wie bei heat_tick
-- (TD-032) nur in einer UTC-Datenbank.
DO $$
BEGIN
  IF current_setting('TimeZone') NOT IN ('UTC', 'Etc/UTC') THEN
    RAISE EXCEPTION 'network_retention: database TimeZone must be UTC (is %); set timezone = ''UTC'' and retry',
      current_setting('TimeZone');
  END IF;
END $$;

-- ─────────── 1. Hash-Spalten ───────────
-- Der HMAC wird im Backend berechnet (Schlüssel FINGERPRINT_SECRET nur in der ENV, nie in der DB):
--   ipHash        = hex(HMAC-SHA256(secret, "ip:" || IP, IPv6 auf /64 gekürzt))
--   userAgentHash = hex(HMAC-SHA256(secret, "ua:" || User-Agent))
ALTER TABLE "RefreshToken" ADD COLUMN "ipHash" TEXT, ADD COLUMN "userAgentHash" TEXT;

-- Altdaten: Vorhandene Klartexte haben keinen Hash und können ihn hier nicht bekommen (der Schlüssel
-- liegt nur in der ENV). Sie werden geleert, damit der CHECK unten sofort gilt. Es gibt noch keine
-- Produktion; betroffen sind nur Dev- und Testdaten (Agent 1, 2026-12-24).
UPDATE "RefreshToken" SET "ip" = NULL, "userAgent" = NULL WHERE "ip" IS NOT NULL OR "userAgent" IS NOT NULL;

ALTER TABLE "RefreshToken"
  ADD CONSTRAINT "RefreshToken_ipHash_format" CHECK ("ipHash" IS NULL OR "ipHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "RefreshToken_userAgentHash_format" CHECK ("userAgentHash" IS NULL OR "userAgentHash" ~ '^[0-9a-f]{64}$'),
  -- Klartext nie ohne Hash: sonst bliebe nach 7 Tagen keine Spur für die Zweitkonto-Erkennung.
  ADD CONSTRAINT "RefreshToken_plain_needs_hash" CHECK (("ip" IS NULL OR "ipHash" IS NOT NULL)
                                                    AND ("userAgent" IS NULL OR "userAgentHash" IS NOT NULL));

-- CreateIndex
CREATE INDEX "RefreshToken_createdAt_idx" ON "RefreshToken"("createdAt");
CREATE INDEX "RefreshToken_ipHash_idx" ON "RefreshToken" ("ipHash") WHERE "ipHash" IS NOT NULL;

-- ─────────── 2. Löschjobs (stündlich, src/modules/maintenance) ───────────
-- Klartext nach 7 Tagen, Hashes nach 30 Tagen; Token-Zeilen, die seit mehr als 30 Tagen abgelaufen sind,
-- werden gelöscht (nicht mehr einlösbar, der Rotationsschutz braucht sie nicht).
CREATE FUNCTION "purge_network_data"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'))
RETURNS TABLE ("plainCleared" integer, "hashesCleared" integer, "tokensDeleted" integer)
LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; c integer;
BEGIN
  UPDATE "RefreshToken" SET "ip" = NULL, "userAgent" = NULL
   WHERE "createdAt" < p_now - interval '7 days' AND ("ip" IS NOT NULL OR "userAgent" IS NOT NULL);
  GET DIAGNOSTICS a = ROW_COUNT;
  UPDATE "RefreshToken" SET "ipHash" = NULL, "userAgentHash" = NULL
   WHERE "createdAt" < p_now - interval '30 days' AND ("ipHash" IS NOT NULL OR "userAgentHash" IS NOT NULL);
  GET DIAGNOSTICS b = ROW_COUNT;
  DELETE FROM "RefreshToken" WHERE "expiresAt" < p_now - interval '30 days';
  GET DIAGNOSTICS c = ROW_COUNT;
  RETURN QUERY SELECT a, b, c;
END;
$$;

-- CommandLog hält Zeitpunkte von Spielzügen (createdAt, tick). ADR-026 begrenzt solche Rohzeitpunkte auf
-- 7 Tage; für die Idempotenz (Wiederholung nach einem Netzfehler) reichen Minuten. Langzeit-Auswertungen
-- nutzen künftig die Tageswerte aus T-805 (PlayerSignalDaily, Agent 1).
CREATE FUNCTION "purge_command_log"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'))
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  DELETE FROM "CommandLog" WHERE "createdAt" < p_now - interval '7 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- ─────────── 3. Prüfung (künftige Invariante T-1 in invariants.sql) ───────────
-- Keine Klartext-Netzdaten älter als 7 Tage, keine Hashes älter als 30 Tage, keine CommandLog-Zeile älter
-- als 7 Tage (Toleranz = Abstand zwischen zwei Läufen des Löschjobs).
CREATE FUNCTION "network_retention_violations"(p_now timestamp DEFAULT (now() AT TIME ZONE 'UTC'),
                                               p_tolerance interval DEFAULT interval '1 hour')
RETURNS TABLE (check_name text, subject text, detail text) LANGUAGE sql STABLE AS $$
  SELECT 'T-1 plain_network_data_expired', r."id", 'createdAt ' || r."createdAt"
  FROM "RefreshToken" r
  WHERE r."createdAt" < p_now - interval '7 days' - p_tolerance AND (r."ip" IS NOT NULL OR r."userAgent" IS NOT NULL)
  UNION ALL
  SELECT 'T-1 network_hash_expired', r."id", 'createdAt ' || r."createdAt"
  FROM "RefreshToken" r
  WHERE r."createdAt" < p_now - interval '30 days' - p_tolerance AND (r."ipHash" IS NOT NULL OR r."userAgentHash" IS NOT NULL)
  UNION ALL
  SELECT 'T-1 command_log_expired', c."id", 'createdAt ' || c."createdAt"
  FROM "CommandLog" c
  WHERE c."createdAt" < p_now - interval '7 days' - p_tolerance
$$;

-- ─────────── 4. Auswertung für den Betreiber (Zweitkonten) ───────────
-- Konten, die sich in den letzten 30 Tagen eine IP geteilt haben. Ein Treffer ist ein Hinweis, kein
-- Beweis (WG, Uni-Netz, Mobilfunk-NAT). Nur über den Hash, ohne Klartext.
CREATE VIEW "SharedIpCandidate" AS
SELECT r."ipHash",
       count(DISTINCT r."userId") AS "accounts",
       array_agg(DISTINCT r."userId" ORDER BY r."userId") AS "userIds",
       min(r."createdAt") AS "firstSeen",
       max(r."createdAt") AS "lastSeen"
FROM "RefreshToken" r
WHERE r."ipHash" IS NOT NULL
GROUP BY r."ipHash"
HAVING count(DISTINCT r."userId") > 1;
