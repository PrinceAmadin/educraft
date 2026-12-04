-- AlterTable
ALTER TABLE "User" ADD COLUMN     "preferredName" TEXT;

-- AlterTable
ALTER TABLE "PendingIntake" ADD COLUMN     "passwordHash" TEXT;

-- The executives' records are written given-name first ("Prince Amadin"), so
-- their call name is the first word. Everyone else is asked.
UPDATE "User" u
SET "preferredName" = split_part(trim(e."fullName"), ' ', 1)
FROM "ExecProfile" e
WHERE e."userId" = u."id" AND u."preferredName" IS NULL AND trim(e."fullName") <> '';
