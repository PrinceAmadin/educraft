-- AlterTable
ALTER TABLE "PendingIntake" ADD COLUMN     "planOfferId" TEXT,
ADD COLUMN     "planShares" JSONB;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "paymentPlan" JSONB,
ADD COLUMN     "paymentPlanOfferId" TEXT;

-- CreateTable
CREATE TABLE "PaymentPlanOffer" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "shares" JSONB NOT NULL,
    "serviceCode" TEXT,
    "clientEmail" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "projectId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentPlanOffer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentPlanOffer_token_key" ON "PaymentPlanOffer"("token");

-- CreateIndex
CREATE INDEX "PaymentPlanOffer_createdAt_idx" ON "PaymentPlanOffer"("createdAt");
