-- The team thread: the specialist and the office on one project. The client never sees it.
-- CreateEnum
CREATE TYPE "TeamSide" AS ENUM ('WORKER', 'STAFF');

-- CreateTable
CREATE TABLE "ProjectTeamMessage" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "authorSide" "TeamSide" NOT NULL,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectTeamMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectTeamMessage_projectId_createdAt_idx" ON "ProjectTeamMessage"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ProjectTeamMessage_authorSide_readAt_idx" ON "ProjectTeamMessage"("authorSide", "readAt");

-- AddForeignKey
ALTER TABLE "ProjectTeamMessage" ADD CONSTRAINT "ProjectTeamMessage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTeamMessage" ADD CONSTRAINT "ProjectTeamMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

