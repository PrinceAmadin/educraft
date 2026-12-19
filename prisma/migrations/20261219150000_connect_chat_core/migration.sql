-- EduCraft Connect Phase 1 (19 Dec 2026): direct chats, groups and channels on the chat base, members with their own
-- settings, forwards, stars, delete-for-me, the permissions table and the audit log. New tables get row-level
-- security from the educraft_rls_on_new_tables trigger (Connect 0.1), so the public API can never read them.
-- CreateEnum
CREATE TYPE "ConnectMemberRole" AS ENUM ('MEMBER', 'ADMIN');

-- AlterEnum
ALTER TYPE "ChatSide" ADD VALUE 'AMBASSADOR';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ConversationKind" ADD VALUE 'DIRECT';
ALTER TYPE "ConversationKind" ADD VALUE 'GROUP';
ALTER TYPE "ConversationKind" ADD VALUE 'CHANNEL';

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "forwardedFromId" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "directKey" TEXT,
ADD COLUMN     "onlyAdminsPost" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "systemKey" TEXT;

-- CreateTable
CREATE TABLE "ConversationMember" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ConnectMemberRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "addedById" TEXT,
    "mutedUntil" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "ConversationMember_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "ChatStar" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatStar_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "ChatHidden" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatHidden_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "ConnectPermission" (
    "role" TEXT NOT NULL,
    "canMessage" TEXT[],
    "canOpen" TEXT[],
    "canStartCall" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectPermission_pkey" PRIMARY KEY ("role")
);

-- CreateTable
CREATE TABLE "ConnectAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConversationMember_userId_idx" ON "ConversationMember"("userId");

-- CreateIndex
CREATE INDEX "ChatStar_userId_createdAt_idx" ON "ChatStar"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ConnectAuditLog_createdAt_idx" ON "ConnectAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "ConnectAuditLog_actorId_createdAt_idx" ON "ConnectAuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_directKey_key" ON "Conversation"("directKey");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_systemKey_key" ON "Conversation"("systemKey");

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatStar" ADD CONSTRAINT "ChatStar_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatHidden" ADD CONSTRAINT "ChatHidden_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The permissions table, seeded from the blueprint's role table (section 5). canMessage lists the roles each role
-- may start a direct chat with; project rooms follow the project (the CEO and workers meet there, not in direct
-- chats). An ambassador reaching another ambassador also needs a Core/Sub link, checked in code. The Agency Owner
-- (replaces the Growth Associate) is built but switched off until it launches.
INSERT INTO "ConnectPermission" ("role", "canMessage", "canOpen", "canStartCall", "enabled", "note", "updatedAt") VALUES
  ('CEO', ARRAY['COO','CFO','HOG'], ARRAY['PROJECT_ROOMS_ALL','EXEC_SPACE','RECORDINGS','AUDIT_LOG'], ARRAY['COO','CFO','HOG'], true, 'Clients only after the COO has not answered for 24 hours.', CURRENT_TIMESTAMP),
  ('COO', ARRAY['CLIENT','WORKER','CEO','CFO','HOG'], ARRAY['PROJECT_ROOMS_ALL','SUPPORT_INBOX','EXEC_SPACE'], ARRAY['CLIENT','WORKER','CEO','CFO','HOG'], true, 'The only role that messages or calls clients.', CURRENT_TIMESTAMP),
  ('CFO', ARRAY['CEO','COO','HOG'], ARRAY['FINANCE_ALERTS','EXEC_SPACE'], ARRAY['CEO','COO','HOG'], true, NULL, CURRENT_TIMESTAMP),
  ('HOG', ARRAY['CEO','COO','CFO','AMBASSADOR','AGENCY_OWNER'], ARRAY['AMBASSADOR_CHANNELS','EXEC_SPACE'], ARRAY['CEO','COO','CFO','AMBASSADOR','AGENCY_OWNER'], true, NULL, CURRENT_TIMESTAMP),
  ('AGENCY_OWNER', ARRAY['HOG','AMBASSADOR'], ARRAY['OWN_GROUPS'], ARRAY['HOG'], false, 'Built, switched off until the Agency Owner plan launches.', CURRENT_TIMESTAMP),
  ('WORKER', ARRAY['COO'], ARRAY['PROJECT_ROOMS_ASSIGNED'], ARRAY['COO'], true, 'Never other workers, never clients.', CURRENT_TIMESTAMP),
  ('AMBASSADOR', ARRAY['HOG','AGENCY_OWNER','AMBASSADOR'], ARRAY['OWN_GROUPS'], ARRAY['HOG'], true, 'Another ambassador only within their own Core/Sub team.', CURRENT_TIMESTAMP),
  ('CLIENT', ARRAY[]::TEXT[], ARRAY['PROJECT_ROOMS_OWN'], ARRAY[]::TEXT[], true, 'Talks to EduCraft HQ in their project rooms only; never sees staff names.', CURRENT_TIMESTAMP)
ON CONFLICT ("role") DO NOTHING;
