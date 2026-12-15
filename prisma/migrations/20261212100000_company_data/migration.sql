-- CreateTable
CREATE TABLE "ExchangeFiling" (
    "id" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "filedAt" TIMESTAMP(3) NOT NULL,
    "financialYear" INTEGER,

    CONSTRAINT "ExchangeFiling_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyReportReading" (
    "id" TEXT NOT NULL,
    "filingId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "asked" JSONB NOT NULL DEFAULT '[]',
    "items" JSONB NOT NULL DEFAULT '{}',
    "pageCount" INTEGER,
    "currency" TEXT,
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyReportReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyDataCollection" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNING',
    "chapterThreeHash" TEXT NOT NULL,
    "plan" JSONB,
    "note" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "runner" TEXT NOT NULL,
    "lockedUntil" TIMESTAMP(3),
    "startedById" TEXT NOT NULL,
    "startedByRole" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "CompanyDataCollection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExchangeFiling_symbol_financialYear_idx" ON "ExchangeFiling"("symbol", "financialYear");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyReportReading_filingId_key" ON "CompanyReportReading"("filingId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyDataCollection_projectId_key" ON "CompanyDataCollection"("projectId");

-- CreateIndex
CREATE INDEX "CompanyDataCollection_status_idx" ON "CompanyDataCollection"("status");

-- AddForeignKey
ALTER TABLE "CompanyReportReading" ADD CONSTRAINT "CompanyReportReading_filingId_fkey" FOREIGN KEY ("filingId") REFERENCES "ExchangeFiling"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyDataCollection" ADD CONSTRAINT "CompanyDataCollection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

