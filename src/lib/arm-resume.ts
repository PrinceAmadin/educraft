/**
 * The scheduler's tick carries on the writing arms' runs that went quiet: publication papers,
 * ENT reports, defence decks, correction readings and the editing of a client's own document. Each
 * arm's slice chain hands itself over from one request to the next; when a hand-over is lost (a restart, a dropped request, a host that cut the request), the
 * run sat still until someone opened its tab. The tick now finds such runs every 30 seconds.
 *
 * Safe to call as often as the tick likes: a run is picked only when it is active, its lease has
 * expired and nothing has written to it for a while, and each slice takes the lease itself, so a
 * run already being worked on is never run twice.
 */

import { db } from "@/lib/db";
import { ARM_QUIET_MS } from "@/lib/arm-resume-rule";
import { ENT_ACTIVE, runEntSlice } from "@/lib/ent/ent-run";
import { PAPER_ACTIVE, runPaperSlice } from "@/lib/publication/paper-run";
import { DECK_ACTIVE, runDeckStep } from "@/lib/presentation/deck-run";
import { resumeQuietEdits, runEditJob } from "@/lib/formatting/edit/edit-run";
import { READ_ACTIVE, runReadingSlice } from "@/lib/services/corrections/reading";

/** At most this many runs of each arm are carried on per tick. */
const PER_ARM = 3;

export interface ArmResumeReport {
  papers: string[];
  ent: string[];
  decks: string[];
  edits: string[];
  corrections: string[];
}

/** The database form of isQuietRun (arm-resume-rule.ts). */
function quietWhere(active: readonly string[], now: Date) {
  return {
    status: { in: [...active] },
    OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    updatedAt: { lt: new Date(now.getTime() - ARM_QUIET_MS) },
  };
}

const SELECT = { id: true } as const;

/** Starts a slice for every quiet run (in the background of the tick) and says which. */
export async function resumeQuietArmRuns(): Promise<ArmResumeReport> {
  const now = new Date();
  const [papers, ent, decks, corrections, edits] = await Promise.all([
    db.paperRun.findMany({ where: quietWhere(PAPER_ACTIVE, now) as never, select: SELECT, orderBy: { updatedAt: "asc" }, take: PER_ARM }),
    db.businessReportRun.findMany({ where: quietWhere(ENT_ACTIVE, now) as never, select: SELECT, orderBy: { updatedAt: "asc" }, take: PER_ARM }),
    db.presentationRun.findMany({ where: quietWhere(DECK_ACTIVE, now) as never, select: SELECT, orderBy: { updatedAt: "asc" }, take: PER_ARM }),
    // Correction readings keep their lease in readLockedUntil.
    db.correctionSubmission.findMany({
      where: {
        readStatus: { in: [...READ_ACTIVE] },
        OR: [{ readLockedUntil: null }, { readLockedUntil: { lt: now } }],
        updatedAt: { lt: new Date(now.getTime() - ARM_QUIET_MS) },
      },
      select: SELECT,
      orderBy: { updatedAt: "asc" },
      take: PER_ARM,
    }),
    resumeQuietEdits(new Date(now.getTime() - ARM_QUIET_MS), PER_ARM),
  ]);
  const invokedAt = Date.now();
  // Every slice takes the lease itself and never throws; started together, each runs in its own time.
  const work = [
    ...papers.map((r) => runPaperSlice(r.id, { invokedAt, hop: 1 }).catch((e) => console.error("[resume] paper", r.id, e))),
    ...ent.map((r) => runEntSlice(r.id, { invokedAt, hop: 1 }).catch((e) => console.error("[resume] ent", r.id, e))),
    ...decks.map((r) => runDeckStep(r.id, { invokedAt, hop: 1 }).catch((e) => console.error("[resume] deck", r.id, e))),
    ...corrections.map((r) => runReadingSlice(r.id, { invokedAt, hop: 1 }).catch((e) => console.error("[resume] corrections", r.id, e))),
    ...edits.map((id) => runEditJob(id).catch((e) => console.error("[resume] editing", id, e))),
  ];
  if (work.length) console.log(`[resume] carrying on ${papers.length} paper, ${ent.length} ENT, ${decks.length} deck, ${corrections.length} correction reading and ${edits.length} editing run(s)`);
  await Promise.all(work);
  return { papers: papers.map((r) => r.id), ent: ent.map((r) => r.id), decks: decks.map((r) => r.id), corrections: corrections.map((r) => r.id), edits };
}
