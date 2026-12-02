import { db } from "@/lib/db";
import type { TimingInput } from "@/lib/generation/report-timing";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * The timestamps the report timer reads (report-timing.ts): the run's start, each chapter's write
 * and the moment its AI draft was handed over, and the data requests. Read only, nothing stored.
 */
export async function reportTimingInput(projectId: string): Promise<TimingInput> {
  const [run, checkpoints, drafts, pauses] = await Promise.all([
    db.orchestratorRun.findFirst({ where: { projectId }, orderBy: { requestedAt: "desc" }, select: { requestedAt: true, startedAt: true } }),
    db.generationCheckpoint.findMany({ where: { projectId }, select: { chapterNumber: true, startedAt: true, completedAt: true, status: true } }),
    // The AI draft is made the moment a chapter's check settles and it is handed to the specialist.
    db.deliverableVersion.findMany({
      where: { submittedByRole: "SYSTEM", deliverable: { projectId, chapter: { not: null } } },
      select: { createdAt: true, deliverable: { select: { chapter: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.pipelinePause.findMany({ where: { projectId }, select: { createdAt: true, resumedAt: true, cancelledAt: true, status: true } }),
  ]);
  const handedOver = new Map<number, Date>();
  for (const d of drafts) {
    const n = d.deliverable.chapter as number;
    if (!handedOver.has(n)) handedOver.set(n, d.createdAt);
  }
  return {
    requestedAt: iso(run?.requestedAt),
    startedAt: iso(run?.startedAt),
    chapters: checkpoints.map((c) => {
      const draftAt = handedOver.get(c.chapterNumber) ?? null;
      // A draft from before the current text (a rewrite later) does not count as ready.
      const settled = draftAt && c.completedAt && draftAt >= c.completedAt ? draftAt : null;
      return {
        chapter: c.chapterNumber,
        writtenAt: iso(c.completedAt),
        settledAt: c.status === "COMPLETED" ? iso(settled) : null,
        writeMs: c.startedAt && c.completedAt ? c.completedAt.getTime() - c.startedAt.getTime() : null,
      };
    }),
    pauses: pauses.map((p) => ({ from: p.createdAt.toISOString(), to: iso(p.resumedAt ?? p.cancelledAt) })),
  };
}
