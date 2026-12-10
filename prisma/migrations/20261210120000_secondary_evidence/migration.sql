-- Modes 2 and 6 (10 Dec 2026): the secondary evidence used beside the primary data.
CREATE TYPE "SecondaryEvidence" AS ENUM ('NONE', 'DOCUMENTS', 'DATASET');

ALTER TABLE "ResearchMode" ADD COLUMN "secondaryEvidence" "SecondaryEvidence" NOT NULL DEFAULT 'NONE';
