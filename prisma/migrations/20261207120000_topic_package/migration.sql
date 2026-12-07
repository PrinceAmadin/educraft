-- CreateEnum
CREATE TYPE "TopicStage" AS ENUM ('TOPICS_DRAFTING', 'TOPICS_READY', 'TOPIC_CHOSEN', 'PAGE_READY', 'AWAITING_SUPERVISOR', 'CHANGES_ASKED', 'REJECTED', 'APPROVED', 'UPGRADED', 'LAPSED');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "lockedUpgradePrice" DOUBLE PRECISION,
ADD COLUMN     "lockedUpgradeServiceId" TEXT,
ADD COLUMN     "lockedUpgradeVariantId" TEXT,
ADD COLUMN     "topicDeposit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "topicHoldUntil" TIMESTAMP(3),
ADD COLUMN     "topicRounds" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "topicStage" "TopicStage",
ADD COLUMN     "topicStageAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TopicOption" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "literatureNote" TEXT NOT NULL,
    "worksFound" INTEGER NOT NULL DEFAULT 0,
    "releasedAt" TIMESTAMP(3),
    "chosenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TopicOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TopicOption_projectId_idx" ON "TopicOption"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "TopicOption_projectId_round_position_key" ON "TopicOption"("projectId", "round", "position");

-- CreateIndex
CREATE INDEX "Project_topicDeposit_topicStage_idx" ON "Project"("topicDeposit", "topicStage");

-- AddForeignKey
ALTER TABLE "TopicOption" ADD CONSTRAINT "TopicOption_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

