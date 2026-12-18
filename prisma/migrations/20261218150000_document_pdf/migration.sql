-- CreateTable
CREATE TABLE "DocumentPdf" (
    "id" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceFileId" TEXT,
    "blobPathname" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentPdf_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPdf_sourceHash_key" ON "DocumentPdf"("sourceHash");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPdf_blobPathname_key" ON "DocumentPdf"("blobPathname");

-- CreateIndex
CREATE INDEX "DocumentPdf_projectId_idx" ON "DocumentPdf"("projectId");

-- CreateIndex
CREATE INDEX "DocumentPdf_sourceFileId_idx" ON "DocumentPdf"("sourceFileId");

-- AddForeignKey
ALTER TABLE "DocumentPdf" ADD CONSTRAINT "DocumentPdf_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
