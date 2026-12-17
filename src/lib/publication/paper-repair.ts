import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { TEXT_DRIVEN_FORMATTING } from "@/lib/quality/chapter-gate";
import { CODE_FIXED, type RepairFailure } from "@/lib/repair/engine";
import { claimRepair, readRepairLog, runRepairLoop, type RepairTarget } from "@/lib/repair/run";
import type { PaperCheck, PaperPlan } from "./paper-rules";
import { refreshPaperChecks, type StoredPaperChecks } from "./paper-run";

/**
 * Papers on the shared repair engine (17 Dec 2026): a failed check is fixed in place, the paper rebuilt
 * and checked again, round after round while the failures shrink. Rewriting the paper stays the last resort.
 */

export const paperRepairKey = (runId: string) => `repair:paper:${runId}`;

/** A paper check the engine can fix in place, as the engine reads it; null for one that needs a person. */
export function paperFailure(c: PaperCheck): RepairFailure[] {
  if (c.status !== "FAIL") return [];
  switch (c.id) {
    case "PQ3":
      return [{ id: c.id, part: "abstract", message: `The abstract is the wrong length: ${c.summary} Cut (or extend) it to fit, keeping every finding it states.`, mayDrop: ["numbers"] }];
    case "JT":
      return [{ id: c.id, part: "title", message: `The title is too long: ${c.summary} Shorten it without changing what it claims.` }];
    case "PQ4":
      return [{ id: c.id, part: "keywords", message: `Keywords: ${c.summary} The keywords part is one keyword per line.` }];
    case "JA":
      return [{ id: c.id, part: "abstract", message: `The abstract's labels: ${c.summary}` }];
    case "SIM":
      return [{ id: c.id, message: `${c.summary} Say so in one plain sentence in the abstract and one in the method.`, details: c.details }];
    case "PQ10":
      return [{ id: c.id, part: "body", message: "These passages still read as a report (chapters, the project, the report). Reword each to stand as a journal paper.", details: c.details }];
    case "PQ13":
      return [{ id: c.id, message: "These numbers are not in the report. Remove each, or the sentence that rests on it; never replace it with another number.", details: c.details, mayDrop: ["numbers"] }];
    case "PQ9":
      return [{ id: c.id, message: "These citations are not on the reference list. Remove each citation, softening its sentence so it still reads as true.", details: c.details, mayDrop: ["citations"] }];
    case "FORMAT":
      // Each formatting failure is its own line; only the ones the text causes can be fixed in the text.
      return c.details.flatMap((d) => {
        const id = /^(\w+)\b/.exec(d)?.[1] ?? "";
        return CODE_FIXED.has(id) || TEXT_DRIVEN_FORMATTING.has(id) ? [{ id, part: "body", message: d }] : [];
      });
    default:
      return [];
  }
}

/** Every failing line, the progress count (a FORMAT check counts each rule). */
export const openLines = (items: PaperCheck[]) => items.filter((c) => c.status === "FAIL").flatMap((c) => (c.id === "FORMAT" && c.details.length ? c.details : [`${c.id} ${c.title}: ${c.summary}`]));

export const paperHasFixable = (checks: StoredPaperChecks | null) => Boolean(checks?.items.some((c) => paperFailure(c).length));

function paperTarget(runId: string, paperNumber: number, title: string, projectId: string): RepairTarget {
  return {
    kind: "journal paper",
    title,
    logKey: paperRepairKey(runId),
    // Counted with the paper's own cost on the card (steps paperN_*).
    usage: { projectId, subsystem: "publication", step: `paper${paperNumber}_repair` },
    async load() {
      const run = await db.paperRun.findUniqueOrThrow({ where: { id: runId } });
      const plan = run.plan as unknown as PaperPlan;
      const items = ((run.checks as unknown as StoredPaperChecks | null)?.items ?? []) as PaperCheck[];
      return {
        doc: { title: plan.title, abstract: plan.abstract, keywords: plan.keywords.join("\n"), body: run.fullOutput ?? "" },
        fixable: items.flatMap(paperFailure),
        open: openLines(items),
      };
    },
    async save(doc) {
      const run = await db.paperRun.findUniqueOrThrow({ where: { id: runId }, select: { plan: true } });
      const plan = run.plan as unknown as PaperPlan;
      const next: PaperPlan = { ...plan, title: doc.title.trim(), abstract: doc.abstract.trim(), keywords: doc.keywords.split("\n").map((k) => k.trim()).filter(Boolean) };
      await db.paperRun.update({ where: { id: runId }, data: { plan: next as unknown as Prisma.InputJsonValue, fullOutput: doc.body } });
    },
    async recheck() {
      await refreshPaperChecks(runId);
    },
  };
}

/** Starts the repair of one paper. False when one is already running for it. */
export async function startPaperRepair(runId: string, by: string): Promise<boolean> {
  const run = await db.paperRun.findUnique({ where: { id: runId }, select: { id: true, projectId: true, plan: true, status: true, paperNumber: true } });
  if (!run || run.status !== "COMPLETED" || !run.plan) return false;
  if (!(await claimRepair(paperRepairKey(runId), by))) return false;
  const { waitUntil } = await import("@/lib/background");
  waitUntil(runRepairLoop(paperTarget(runId, run.paperNumber, (run.plan as unknown as PaperPlan).title, run.projectId), by));
  return true;
}

export { readRepairLog };
