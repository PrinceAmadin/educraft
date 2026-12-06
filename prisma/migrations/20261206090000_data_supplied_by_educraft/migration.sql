-- Who supplies the data a report pauses for (additive).
ALTER TABLE "Project" ADD COLUMN "dataByEduCraft" BOOLEAN;
ALTER TABLE "PipelinePause" ADD COLUMN "suppliedByEduCraft" BOOLEAN NOT NULL DEFAULT false;
