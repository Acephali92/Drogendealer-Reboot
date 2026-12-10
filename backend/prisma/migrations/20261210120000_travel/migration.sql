-- T-202 (TD-026): Reisen mit Kontrollplan (travel.md F-TRV-01…06), Auflösung im Tick-Job und lazy.
-- Erzeugt mit `prisma migrate diff`, von Hand ergänzt (Vorbedingung, CHECKs, partieller Unique-Index).

-- Vor T-202 gab es keinen Schreibweg für Reisen (nur Testdaten). Für alte Zeilen lassen sich Ticks und
-- Kontrollplan nicht nachträglich bestimmen; die Migration bricht deshalb mit Hinweis ab, statt Daten
-- zu erfinden oder zu löschen.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Travel") THEN
    RAISE EXCEPTION 'TRAVEL_ROWS_EXIST: Travel enthält Zeilen aus der Zeit vor T-202; bitte prüfen und von Hand bereinigen';
  END IF;
END;
$$;

-- CreateEnum
CREATE TYPE "TravelMode" AS ENUM ('TRAIN', 'VEHICLE');

-- CreateEnum
CREATE TYPE "ControlOutcome" AS ENUM ('BRIBED', 'BRIBE_FAILED', 'COOPERATED', 'TIMED_OUT', 'NOTHING_FOUND');

-- DropIndex
DROP INDEX "Travel_status_arrivesAt_idx";

-- AlterTable
ALTER TABLE "Travel" ADD COLUMN     "arriveTick" INTEGER NOT NULL,
ADD COLUMN     "arrivedTick" INTEGER,
ADD COLUMN     "cargoHeat" DOUBLE PRECISION NOT NULL,
ADD COLUMN     "controlEventId" TEXT,
ADD COLUMN     "controlOutcome" "ControlOutcome",
ADD COLUMN     "controlResolvedTick" INTEGER,
ADD COLUMN     "controlSegment" INTEGER,
ADD COLUMN     "controlTick" INTEGER,
ADD COLUMN     "cost" BIGINT NOT NULL,
ADD COLUMN     "departTick" INTEGER NOT NULL,
ADD COLUMN     "distanceKm" INTEGER NOT NULL,
ADD COLUMN     "hide" DOUBLE PRECISION NOT NULL,
ADD COLUMN     "lSchmuggel" INTEGER NOT NULL,
ADD COLUMN     "mode" "TravelMode" NOT NULL,
ADD COLUMN     "pSeg" DOUBLE PRECISION NOT NULL,
ADD COLUMN     "policeAvg" DOUBLE PRECISION NOT NULL,
ADD COLUMN     "segments" INTEGER NOT NULL,
ADD COLUMN     "startHeat" DOUBLE PRECISION NOT NULL;

-- CreateIndex
CREATE INDEX "Travel_status_arriveTick_idx" ON "Travel"("status", "arriveTick");

-- CreateIndex
CREATE INDEX "Travel_status_controlTick_idx" ON "Travel"("status", "controlTick");

-- CreateIndex
CREATE INDEX "Travel_departTick_idx" ON "Travel"("departTick");

-- AddForeignKey
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_departTick_fkey" FOREIGN KEY ("departTick") REFERENCES "WorldTick"("tick") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────────────────── Wertebereiche und Zustände ─────────────────────────
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_values" CHECK (
  "distanceKm" > 0 AND "cost" >= 0 AND "segments" >= 1 AND "arriveTick" > "departTick"
  AND "pSeg" >= 0 AND "pSeg" < 1 AND "policeAvg" >= 0 AND "startHeat" >= 0 AND "cargoHeat" >= 0
  AND "hide" >= 0 AND "hide" < 1 AND "lSchmuggel" >= 0
);
-- Bahn ohne Fahrzeug (ein Fahrzeug kann später gelöscht werden: dann bleibt vehicleId leer).
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_mode" CHECK ("mode" = 'VEHICLE' OR "vehicleId" IS NULL);
-- Kontrollplan: Segment und Tick nur gemeinsam, innerhalb der Reise (F-TRV-04).
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_control_plan" CHECK (
  ("controlSegment" IS NULL) = ("controlTick" IS NULL)
  AND ("controlSegment" IS NULL OR ("controlSegment" BETWEEN 1 AND "segments"
       AND "controlTick" > "departTick" AND "controlTick" <= "arriveTick"))
);
-- Auflösung: Ausgang, Tick und Ereignis nur gemeinsam und nur mit geplanter Kontrolle.
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_control_outcome" CHECK (
  ("controlOutcome" IS NULL) = ("controlResolvedTick" IS NULL)
  AND ("controlOutcome" IS NULL) = ("controlEventId" IS NULL)
  AND ("controlOutcome" IS NULL OR ("controlTick" IS NOT NULL AND "controlResolvedTick" >= "controlTick"))
);
-- Ankunft genau mit arrivedTick, nie vor dem geplanten Tick und nie vor der Entscheidung einer Kontrolle.
ALTER TABLE "Travel" ADD CONSTRAINT "Travel_arrival" CHECK (
  ("status" = 'ARRIVED') = ("arrivedTick" IS NOT NULL)
  AND ("arrivedTick" IS NULL OR ("arrivedTick" >= "arriveTick"
       AND ("controlTick" IS NULL OR ("controlOutcome" IS NOT NULL AND "arrivedTick" >= "controlResolvedTick"))))
);
-- Höchstens eine laufende Reise je Spieler.
CREATE UNIQUE INDEX "Travel_one_in_progress" ON "Travel"("playerId") WHERE "status" = 'IN_PROGRESS';
