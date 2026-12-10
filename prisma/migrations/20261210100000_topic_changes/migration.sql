-- CreateEnum
CREATE TYPE "TopicChangeKind" AS ENUM ('REFINE', 'EXPAND', 'REDUCE', 'REPLACE');

-- CreateEnum
CREATE TYPE "TopicChangeStatus" AS ENUM ('QUOTED', 'ACCEPTED', 'DONE', 'CANCELLED');

-- CreateTable
CREATE TABLE "TopicChange" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "TopicChangeKind" NOT NULL,
    "status" "TopicChangeStatus" NOT NULL DEFAULT 'QUOTED',
    "expandSize" TEXT,
    "oldTitle" TEXT NOT NULL,
    "newTitle" TEXT NOT NULL,
    "oldAim" TEXT,
    "newAim" TEXT,
    "oldObjectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "newObjectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "supervisorNote" TEXT NOT NULL,
    "instructions" TEXT,
    "chaptersDone" INTEGER NOT NULL DEFAULT 0,
    "chapters" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "reusePercent" INTEGER NOT NULL DEFAULT 0,
    "feePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fee" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "free" BOOLEAN NOT NULL DEFAULT false,
    "priceBefore" DOUBLE PRECISION NOT NULL,
    "priceAfter" DOUBLE PRECISION NOT NULL,
    "requiredPaid" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "extraDays" INTEGER NOT NULL DEFAULT 0,
    "impact" JSONB,
    "applyLog" JSONB,
    "requestedById" TEXT,
    "requestedByName" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "acceptedBy" TEXT,
    "acceptedById" TEXT,
    "onTrust" BOOLEAN NOT NULL DEFAULT false,
    "appliedAt" TIMESTAMP(3),
    "appliedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TopicChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TopicChange_status_idx" ON "TopicChange"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TopicChange_projectId_number_key" ON "TopicChange"("projectId", "number");

-- AddForeignKey
ALTER TABLE "TopicChange" ADD CONSTRAINT "TopicChange_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

