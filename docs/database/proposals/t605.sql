-- ═══════════════════════════════════════════════════════════════════════════════
-- Entwurf T-605: Löschfristen für IP-Adresse und User-Agent (DB-Reviewer)
-- ═══════════════════════════════════════════════════════════════════════════════
-- Vorlage für Agent 3s Prisma-Migration (ADR-010/022), KEINE Migration.
-- Entscheidung des Product Owners (ADR-015, Nachtrag 2026-12-10):
--   * IP-Adresse und User-Agent 7 Tage im Klartext (Missbrauchsschutz), danach gelöscht,
--   * zur Erkennung von Zweitkonten nur ein HMAC-Hash (geheimer Schlüssel), nach 30 Tagen gelöscht,
--   * bei Kontolöschung alles sofort (ADR-017) – erfüllt bereits der Cascade User → RefreshToken.
-- Erklärung und Anpassungen im Backend: docs/database/proposals/T-605.md.
-- Getestet auf PostgreSQL 16 gegen main @ 9277453 mit proposals/t605-selftest.sql.
--
-- Zeit: Prisma speichert DateTime als TIMESTAMP(3) ohne Zeitzone in UTC. Alle Vergleiche
-- verwenden deshalb (now() AT TIME ZONE 'UTC').

-- ─────────── 1. Hash-Spalten ───────────
-- Der HMAC wird im Backend berechnet (Schlüssel nur in der ENV, nie in der DB):
--   ipHash        = hex(HMAC-SHA256(FINGERPRINT_SECRET, "ip:" || normalisierte IP))
--   userAgentHash = hex(HMAC-SHA256(FINGERPRINT_SECRET, "ua:" || User-Agent))
ALTER TABLE "RefreshToken"
  ADD COLUMN "ipHash" TEXT,
  ADD COLUMN "userAgentHash" TEXT,
  ADD CONSTRAINT "RefreshToken_ipHash_format" CHECK ("ipHash" IS NULL OR "ipHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "RefreshToken_userAgentHash_format" CHECK ("userAgentHash" IS NULL OR "userAgentHash" ~ '^[0-9a-f]{64}$'),
  -- Klartext nie ohne Hash: sonst bliebe nach 7 Tagen keine Spur für die Zweitkonto-Erkennung
  ADD CONSTRAINT "RefreshToken_plain_needs_hash" CHECK (("ip" IS NULL OR "ipHash" IS NOT NULL)
                                                    AND ("userAgent" IS NULL OR "userAgentHash" IS NOT NULL));

CREATE INDEX "RefreshToken_createdAt_idx" ON "RefreshToken" ("createdAt");
CREATE INDEX "RefreshToken_ipHash_idx" ON "RefreshToken" ("ipHash") WHERE "ipHash" IS NOT NULL;


-- ─────────── 2. Löschjob ───────────
-- Stündlich aufrufen (z. B. im Scheduler aus world-clock.ts oder per setInterval beim Start).
-- Damit liegt die tatsächliche Frist bei höchstens 7 Tagen + 1 Stunde bzw. 30 Tagen + 1 Stunde.
-- Zusätzlich werden Token-Zeilen gelöscht, die seit mehr als 30 Tagen abgelaufen sind: Sie können
-- nicht mehr eingelöst werden, und der Rotationsschutz braucht sie nicht mehr.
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


-- ─────────── 3. Prüfung (für invariants.sql, sobald umgesetzt) ───────────
-- T-1: keine Klartext-Netzdaten älter als 7 Tage, keine Hashes älter als 30 Tage
-- (Toleranz = Abstand zwischen zwei Läufen des Löschjobs).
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
$$;


-- ─────────── 4. Auswertung für den Betreiber (Zweitkonten) ───────────
-- Konten, die sich in den letzten 30 Tagen eine IP geteilt haben. Ein Treffer ist ein Hinweis,
-- kein Beweis (WG, Uni-Netz, Mobilfunk-NAT). Nur über den Hash, ohne Klartext.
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
