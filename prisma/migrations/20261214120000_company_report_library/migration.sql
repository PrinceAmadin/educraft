-- Annual reports found on companies' own websites, shared by every project (14 Dec 2026).
ALTER TABLE "ExchangeFiling" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'EXCHANGE';
ALTER TABLE "ExchangeFiling" ADD COLUMN "companyKey" TEXT NOT NULL DEFAULT '';
UPDATE "ExchangeFiling" SET "source" = 'UPLOAD' WHERE "projectId" IS NOT NULL;
CREATE INDEX "ExchangeFiling_companyKey_financialYear_idx" ON "ExchangeFiling"("companyKey", "financialYear");

CREATE TABLE "CompanyWebsite" (
    "domain" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "reason" TEXT,
    "termsUrl" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyWebsite_pkey" PRIMARY KEY ("domain")
);
