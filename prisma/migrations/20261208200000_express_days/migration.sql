-- Express delivery (8 Dec 2026): the client picks the days, the price follows the day,
-- the worker earns a share of the fee when on time. Additive only.
ALTER TABLE "Service" ADD COLUMN "expressSchedule" JSONB;

ALTER TABLE "Project" ADD COLUMN "expressDays" INTEGER,
ADD COLUMN "expressPercent" DOUBLE PRECISION,
ADD COLUMN "expressSurcharge" DOUBLE PRECISION,
ADD COLUMN "expressWorkerShare" DOUBLE PRECISION,
ADD COLUMN "expressDueAt" TIMESTAMP(3),
ADD COLUMN "expressOnTime" BOOLEAN,
ADD COLUMN "expressRefundedAt" TIMESTAMP(3);
