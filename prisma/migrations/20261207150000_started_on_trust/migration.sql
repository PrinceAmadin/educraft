-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "startedOnTrustAt" TIMESTAMP(3),
ADD COLUMN     "startedOnTrustById" TEXT,
ADD COLUMN     "trustReason" TEXT;

