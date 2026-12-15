-- T-133 (TD-032): Heat-Zerfall F-CTY-01, lazy ab dem Tick, nach dem der gespeicherte Wert gilt.
-- Erzeugt mit `prisma migrate diff`, von Hand ergänzt (Backfill, CHECK).

-- Betriebsannahme (DB-Review T-133): Die Datenbank läuft in UTC. Der Backfill vergleicht
-- "updatedAt" (von Prisma in UTC geschrieben) mit "WorldTick"."startedAt" (DEFAULT CURRENT_TIMESTAMP in
-- der Sitzungszeitzone). In einer anderen Zeitzone stimmen die Ticks nicht: lieber abbrechen.
DO $$
BEGIN
  IF current_setting('TimeZone') NOT IN ('UTC', 'Etc/UTC') THEN
    RAISE EXCEPTION 'heat_tick: database TimeZone must be UTC (is %); set timezone = ''UTC'' and retry',
      current_setting('TimeZone');
  END IF;
END $$;

-- AlterTable: zuerst nullable, damit bestehende Zeilen nachgetragen werden können.
ALTER TABLE "PlayerCityHeat" ADD COLUMN     "heatTick" INTEGER;

-- Backfill: der Tick, der beim letzten Schreiben aktuell war = der höchste gestartete Tick mit
-- startedAt ≤ updatedAt (so arbeitet currentTick). Das stimmt auch nach dem Zeitraffer (POST /dev/ticks),
-- anders als eine Umrechnung der Wanduhr. Ohne passenden Tick: 0 (Weltbeginn). Ab dann zerfällt der Wert
-- lazy; zwischen letztem Schreiben und Migration wird nichts "eingefroren".
UPDATE "PlayerCityHeat" h
SET "heatTick" = COALESCE(
  (SELECT MAX(w."tick") FROM "WorldTick" w WHERE w."startedAt" <= h."updatedAt"),
  0
);

ALTER TABLE "PlayerCityHeat" ALTER COLUMN "heatTick" SET NOT NULL;
ALTER TABLE "PlayerCityHeat" ADD CONSTRAINT "PlayerCityHeat_heatTick_check" CHECK ("heatTick" >= 0);
