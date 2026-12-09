-- CreateEnum
CREATE TYPE "BusinessReportRunStatus" AS ENUM ('PENDING', 'MODELLING', 'WRITING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "BusinessReportRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" "BusinessReportRunStatus" NOT NULL DEFAULT 'PENDING',
    "brief" JSONB NOT NULL,
    "sourceText" TEXT NOT NULL,
    "sourceRefs" JSONB,
    "sourceHash" TEXT NOT NULL,
    "promptText" TEXT NOT NULL,
    "inputs" JSONB,
    "model" JSONB,
    "partCursor" INTEGER NOT NULL DEFAULT 0,
    "partCount" INTEGER NOT NULL DEFAULT 0,
    "partialOutput" TEXT,
    "fullOutput" TEXT,
    "checks" JSONB,
    "costCapNaira" DOUBLE PRECISION,
    "failedSteps" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessReportRun_projectId_key" ON "BusinessReportRun"("projectId");

-- CreateIndex
CREATE INDEX "BusinessReportRun_status_idx" ON "BusinessReportRun"("status");

-- AddForeignKey
ALTER TABLE "BusinessReportRun" ADD CONSTRAINT "BusinessReportRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

