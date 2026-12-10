-- The appendix writer (10 Dec 2026).
CREATE TABLE "ReportAppendices" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "written" JSONB NOT NULL DEFAULT '[]',
    "excluded" JSONB NOT NULL DEFAULT '[]',
    "promptHash" TEXT,
    "editedByHand" BOOLEAN NOT NULL DEFAULT false,
    "editedAt" TIMESTAMP(3),
    "editedById" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportAppendices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReportAppendices_projectId_key" ON "ReportAppendices"("projectId");

ALTER TABLE "ReportAppendices" ADD CONSTRAINT "ReportAppendices_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
