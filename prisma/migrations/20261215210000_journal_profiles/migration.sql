-- AlterTable
ALTER TABLE "PaperRun" ADD COLUMN     "authorApproval" JSONB,
ADD COLUMN     "journal" JSONB;

-- CreateTable
CREATE TABLE "JournalProfile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publisher" TEXT,
    "guideUrl" TEXT,
    "guideFileName" TEXT,
    "guideText" TEXT,
    "guideReadAt" TIMESTAMP(3),
    "rules" JSONB NOT NULL DEFAULT '{}',
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "indexStatus" TEXT NOT NULL DEFAULT 'NOT_CHECKED',
    "indexedOn" TIMESTAMP(3),
    "note" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JournalProfile_name_key" ON "JournalProfile"("name");

