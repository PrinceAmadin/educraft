-- Correction Arm, Phase 3: proposed fixes and the worker's decisions on each correction item.
ALTER TABLE "CorrectionItem" ADD COLUMN "proposal" JSONB;
ALTER TABLE "CorrectionItem" ADD COLUMN "proposalNote" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "proposedAt" TIMESTAMP(3);
ALTER TABLE "CorrectionItem" ADD COLUMN "workerHint" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "finalEdits" JSONB;
ALTER TABLE "CorrectionItem" ADD COLUMN "decidedById" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "decidedByName" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "decidedAt" TIMESTAMP(3);
ALTER TABLE "CorrectionItem" ADD COLUMN "decisionNote" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "clientQuestion" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "askedAt" TIMESTAMP(3);
ALTER TABLE "CorrectionItem" ADD COLUMN "clientAnswer" TEXT;
ALTER TABLE "CorrectionItem" ADD COLUMN "answeredAt" TIMESTAMP(3);
