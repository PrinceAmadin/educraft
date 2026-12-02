-- CreateEnum
CREATE TYPE "ClientMaterialStatus" AS ENUM ('NOT_READ', 'READING', 'READ', 'FAILED', 'CONFIRMED');

-- AlterTable
ALTER TABLE "ProjectBrief" ADD COLUMN     "draftedThematicTitles" JSONB;

-- CreateTable
CREATE TABLE "ProjectDossier" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" "ClientMaterialStatus" NOT NULL DEFAULT 'NOT_READ',
    "files" JSONB,
    "aim" TEXT,
    "objectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "researchQuestions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "chapterTitles" JSONB,
    "citations" JSONB,
    "guideRules" JSONB,
    "existingChapters" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lockedUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "readAt" TIMESTAMP(3),
    "readById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectDossier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDossier_projectId_key" ON "ProjectDossier"("projectId");

-- AddForeignKey
ALTER TABLE "ProjectDossier" ADD CONSTRAINT "ProjectDossier_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

