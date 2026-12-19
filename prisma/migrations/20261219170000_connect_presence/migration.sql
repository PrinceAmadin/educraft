-- EduCraft Connect 1.8: online status ("last seen"), written by POST /api/connect/presence.
ALTER TABLE "User" ADD COLUMN "lastSeenAt" TIMESTAMP(3);
