/**
 * The written papers of an order, for the specialist's Documents tab. Database only, so the worker
 * page never loads the builder or the quality layer just to list two links.
 */

import { db } from "@/lib/db";

export interface WrittenPaper {
  paper: number;
  title: string;
  completedAt: Date | null;
}

export async function writtenPapers(projectDbId: string): Promise<WrittenPaper[]> {
  const rows = await db.paperRun.findMany({
    where: { projectId: projectDbId, status: "COMPLETED" },
    select: { paperNumber: true, plan: true, completedAt: true },
    orderBy: { paperNumber: "asc" },
  });
  return rows.map((r) => ({
    paper: r.paperNumber,
    title: String((r.plan as { title?: unknown } | null)?.title ?? `Paper ${r.paperNumber}`),
    completedAt: r.completedAt,
  }));
}

/** What the specialist reads beside each paper. */
export const WRITTEN_PAPERS_TEXT = {
  heading: "Papers to correct",
  intro: "Each paper below was drafted from the client's report and checked by EduCraft. Download it, correct it in Word against the report, and upload your version to the matching paper under Documents.",
  download: "Download .docx",
  uploadIntro: "Upload your corrected version of each paper (.docx) here, once you have corrected EduCraft's draft from the Papers tab in Word. EduCraft reviews it and releases it to the client, or sends it back with a note.",
  briefHeading: "How a publication paper is made",
  briefBody: "There is no research step. The paper is written from the report the client sent (below), and every source it cites comes from that report's own reference list. Press Write paper on the Papers tab and EduCraft drafts the paper from the report. Then download it, correct it in Word against the report, and upload your version under Documents.",
} as const;
