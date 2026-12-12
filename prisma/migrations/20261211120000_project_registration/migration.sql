-- Project registration (11 Dec 2026): additive only.
-- CreateEnum
CREATE TYPE "RegistrationStage" AS ENUM ('AWAITING_TOPIC', 'TOPICS_UNAPPROVED', 'TOPIC_SUBMITTED', 'ACTIVATED', 'CLOSED');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "registeredWithTopics" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "registrationServices" JSONB,
ADD COLUMN     "registrationStage" "RegistrationStage",
ADD COLUMN     "registrationStageAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Project_registrationStage_idx" ON "Project"("registrationStage");
