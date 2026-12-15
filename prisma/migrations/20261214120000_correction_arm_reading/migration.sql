-- AlterTable
ALTER TABLE "CorrectionSubmission" ADD COLUMN     "readCostCapNaira" INTEGER,
ADD COLUMN     "readError" TEXT,
ADD COLUMN     "readFailedSteps" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "readFinishedAt" TIMESTAMP(3),
ADD COLUMN     "readLockedUntil" TIMESTAMP(3),
ADD COLUMN     "readNote" TEXT,
ADD COLUMN     "readStartedAt" TIMESTAMP(3),
ADD COLUMN     "readStatus" TEXT;

-- CreateTable
CREATE TABLE "CorrectionItem" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "chapterNumber" INTEGER,
    "anchor" TEXT,
    "anchorFound" BOOLEAN NOT NULL DEFAULT false,
    "locationNote" TEXT,
    "supervisorSaid" TEXT NOT NULL,
    "interpretation" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "flagForCoo" BOOLEAN NOT NULL DEFAULT false,
    "confidence" TEXT NOT NULL,
    "sources" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorrectionItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CorrectionItem_submissionId_position_idx" ON "CorrectionItem"("submissionId", "position");

-- CreateIndex
CREATE INDEX "CorrectionSubmission_readStatus_idx" ON "CorrectionSubmission"("readStatus");

-- AddForeignKey
ALTER TABLE "CorrectionItem" ADD CONSTRAINT "CorrectionItem_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "CorrectionSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

