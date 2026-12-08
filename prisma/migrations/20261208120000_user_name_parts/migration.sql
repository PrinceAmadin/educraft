-- The name in three boxes (founder, 6 Dec 2026): sign-up forms take surname,
-- first name and an optional middle name. Null = signed up before the split.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "surname" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "firstName" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "middleName" TEXT;
