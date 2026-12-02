-- AlterEnum
ALTER TYPE "SourceOrigin" ADD VALUE 'CLIENT';

-- AlterTable
ALTER TABLE "GenerationCheckpoint" ADD COLUMN     "clientFileId" TEXT,
ADD COLUMN     "clientVoiceRate" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "ProjectDossier" ADD COLUMN     "parsedCitations" JSONB;

-- AlterTable
ALTER TABLE "Reference" ADD COLUMN     "clientCitation" TEXT,
ADD COLUMN     "clientVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fromClient" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ResearchJob" ADD COLUMN     "clientSeededAt" TIMESTAMP(3);

