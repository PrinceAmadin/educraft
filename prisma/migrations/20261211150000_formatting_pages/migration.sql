-- Per-page formatting (11 Dec 2026): the words counted in the client's file and the pages billed.
ALTER TABLE "Project" ADD COLUMN "billedWords" INTEGER,
ADD COLUMN "billedPages" INTEGER;
