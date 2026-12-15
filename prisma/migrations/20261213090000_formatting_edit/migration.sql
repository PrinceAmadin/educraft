-- AlterTable
ALTER TABLE "FormattingRun" ADD COLUMN     "edit" JSONB,
ADD COLUMN     "editStatus" TEXT,
ADD COLUMN     "editUntil" TIMESTAMP(3);

