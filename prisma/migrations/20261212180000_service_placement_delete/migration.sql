-- Services: price-list tabs and section, and delete (12 Dec 2026). Additive only.
-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "catalogueGroup" TEXT,
ADD COLUMN     "catalogueTabs" JSONB,
ADD COLUMN     "deletedAt" TIMESTAMP(3);
