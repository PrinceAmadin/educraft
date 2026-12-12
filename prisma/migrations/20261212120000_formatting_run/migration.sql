-- The Formatting arm's production (12 Dec 2026): one row of check results per Formatting order.
CREATE TABLE "FormattingRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceFileId" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "draftAt" TIMESTAMP(3) NOT NULL,
    "upload" JSONB,
    "uploadAt" TIMESTAMP(3),
    "versionId" TEXT,
    "waived" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FormattingRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FormattingRun_projectId_key" ON "FormattingRun"("projectId");
ALTER TABLE "FormattingRun" ADD CONSTRAINT "FormattingRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
