-- The cart (8 Dec 2026): several services, quantities, one checkout. Additive only.
ALTER TABLE "Service" ADD COLUMN "allowsQuantity" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "maxQuantity" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Project" ADD COLUMN "orderGroupId" TEXT,
ADD COLUMN "waitsForParent" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Project_orderGroupId_idx" ON "Project"("orderGroupId");

ALTER TABLE "PendingIntake" ADD COLUMN "items" JSONB,
ADD COLUMN "resultProjectCodes" TEXT[] DEFAULT ARRAY[]::TEXT[];
