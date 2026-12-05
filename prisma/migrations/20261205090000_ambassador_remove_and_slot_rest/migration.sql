-- AlterTable
ALTER TABLE "Ambassador" ADD COLUMN     "removedAt" TIMESTAMP(3),
ADD COLUMN     "removedById" TEXT,
ADD COLUMN     "removedFromSlot" TEXT,
ADD COLUMN     "removedReason" TEXT;

-- AlterTable
ALTER TABLE "AmbassadorSlot" ADD COLUMN     "vacatedAt" TIMESTAMP(3);

-- Data: an ambassador already Terminated still holding a slot gives it up (it rests 30 days).
UPDATE "AmbassadorSlot" s SET "vacant" = true, "name" = '', "vacatedAt" = now()
FROM "Ambassador" a
WHERE a."status" = 'Terminated' AND a."legacySlotId" = s."code";

UPDATE "Ambassador" SET "removedFromSlot" = "legacySlotId", "legacySlotId" = NULL,
  "removedAt" = COALESCE("removedAt", "updatedAt")
WHERE "status" = 'Terminated' AND "legacySlotId" IS NOT NULL;
