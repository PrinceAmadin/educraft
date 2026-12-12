-- Annual reports uploaded for a project sit beside the Exchange's filings (with negative ids).
ALTER TABLE "ExchangeFiling" ADD COLUMN "projectId" TEXT;
ALTER TABLE "ExchangeFiling" ADD COLUMN "filePath" TEXT;
CREATE INDEX "ExchangeFiling_projectId_idx" ON "ExchangeFiling"("projectId");
ALTER TABLE "ExchangeFiling" ADD CONSTRAINT "ExchangeFiling_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
