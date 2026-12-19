-- EduCraft Connect 1.11: files in direct chats, groups and channels (no project, so not ProjectFile).
-- RLS is switched on automatically by the educraft_rls_on_new_tables event trigger.
-- CreateTable
CREATE TABLE "ConnectFile" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT,
    "uploadedById" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "blobPathname" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConnectFile_conversationId_createdAt_idx" ON "ConnectFile"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ConnectFile_messageId_idx" ON "ConnectFile"("messageId");

-- CreateIndex
CREATE INDEX "ConnectFile_uploadedById_createdAt_idx" ON "ConnectFile"("uploadedById", "createdAt");

-- AddForeignKey
ALTER TABLE "ConnectFile" ADD CONSTRAINT "ConnectFile_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectFile" ADD CONSTRAINT "ConnectFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

