-- T-133 (TD-032): Heat-Zerfall F-CTY-01, lazy ab dem Tick, nach dem der gespeicherte Wert gilt.
-- Erzeugt mit `prisma migrate diff`, von Hand ergänzt (Backfill, CHECK).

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
