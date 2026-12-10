-- The balance hold (src/lib/balance-hold.ts, 10 Dec 2026): approved work waiting only for the client's balance.
-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "balanceHoldSince" TIMESTAMP(3),
ADD COLUMN     "deliveredOnTrustAt" TIMESTAMP(3),
ADD COLUMN     "deliveredOnTrustById" TEXT;
