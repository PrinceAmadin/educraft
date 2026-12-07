-- The Presentation arm: defence decks built from a report (additive).
CREATE TYPE "DeckRunStatus" AS ENUM ('PENDING', 'PLANNING', 'COMPLETED', 'FAILED');

CREATE TABLE "PresentationRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deckNumber" INTEGER NOT NULL,
    "fromChapter" INTEGER NOT NULL,
    "toChapter" INTEGER NOT NULL,
    "ofChapters" INTEGER NOT NULL,
    "orderProjectId" TEXT,
    "themeKey" TEXT NOT NULL,
    "themeTone" TEXT NOT NULL,
    "status" "DeckRunStatus" NOT NULL DEFAULT 'PENDING',
    "sourceHash" TEXT NOT NULL,
    "sourceText" TEXT NOT NULL,
    "plan" JSONB,
    "checks" JSONB,
    "refusals" INTEGER NOT NULL DEFAULT 0,
    "failedSteps" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PresentationRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PresentationRun_orderProjectId_key" ON "PresentationRun"("orderProjectId");
CREATE INDEX "PresentationRun_status_idx" ON "PresentationRun"("status");
CREATE UNIQUE INDEX "PresentationRun_projectId_deckNumber_key" ON "PresentationRun"("projectId", "deckNumber");

ALTER TABLE "PresentationRun" ADD CONSTRAINT "PresentationRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PresentationRun" ADD CONSTRAINT "PresentationRun_orderProjectId_fkey" FOREIGN KEY ("orderProjectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
