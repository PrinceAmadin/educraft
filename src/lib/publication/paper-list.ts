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
} as const;
