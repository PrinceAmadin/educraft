-- Correction Arm, Phase 1 (10 Dec 2026): the client's supervisor corrections, sent from their dashboard.

-- CreateTable
CREATE TABLE "CorrectionSubmission" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "roundId" TEXT,
    "createdById" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CorrectionSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorrectionInput" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileId" TEXT,
    "text" TEXT,
    "chapterHint" INTEGER,
    "durationSec" INTEGER,
    "recorded" BOOLEAN NOT NULL DEFAULT false,
    "transcript" JSONB,
    "extracted" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorrectionInput_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CorrectionSubmission_projectId_status_idx" ON "CorrectionSubmission"("projectId", "status");

-- CreateIndex
CREATE INDEX "CorrectionSubmission_roundId_idx" ON "CorrectionSubmission"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "CorrectionInput_fileId_key" ON "CorrectionInput"("fileId");

-- CreateIndex
CREATE INDEX "CorrectionInput_submissionId_idx" ON "CorrectionInput"("submissionId");

-- AddForeignKey
ALTER TABLE "CorrectionSubmission" ADD CONSTRAINT "CorrectionSubmission_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrectionSubmission" ADD CONSTRAINT "CorrectionSubmission_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "SupervisorCorrection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrectionInput" ADD CONSTRAINT "CorrectionInput_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "CorrectionSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrectionInput" ADD CONSTRAINT "CorrectionInput_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "ProjectFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
