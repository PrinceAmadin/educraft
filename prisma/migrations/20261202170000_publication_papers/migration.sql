-- The publication arm: one row per journal paper of a PUB order. Additive only.
-- Written by hand (not `migrate diff`) because another branch of work had an
-- unapplied migration in the tree at the same time; this touches nothing of it.

-- CreateEnum
CREATE TYPE "PaperRunStatus" AS ENUM ('PENDING', 'PLANNING', 'WRITING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "PaperRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "paperNumber" INTEGER NOT NULL,
    "status" "PaperRunStatus" NOT NULL DEFAULT 'PENDING',
    "requestedFocus" TEXT,
    "sourceRef" TEXT NOT NULL,
    "sourceLabel" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "sourceText" TEXT NOT NULL,
    "promptText" TEXT NOT NULL,
    "plan" JSONB,
    "partCursor" INTEGER NOT NULL DEFAULT 0,
    "partCount" INTEGER NOT NULL DEFAULT 0,
    "partialOutput" TEXT,
    "fullOutput" TEXT,
    "checks" JSONB,
    "failedSteps" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaperRun_status_idx" ON "PaperRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PaperRun_projectId_paperNumber_key" ON "PaperRun"("projectId", "paperNumber");

-- AddForeignKey
ALTER TABLE "PaperRun" ADD CONSTRAINT "PaperRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
