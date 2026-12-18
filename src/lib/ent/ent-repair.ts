import { db } from "@/lib/db";
import { TEXT_DRIVEN_FORMATTING } from "@/lib/quality/chapter-gate";
import { CODE_FIXED, type RepairFailure, type RepairLog } from "@/lib/repair/engine";
import { claimRepair, readRepairLog, runRepairLoop, type RepairTarget } from "@/lib/repair/run";
import type { EntCheck } from "./ent-rules";
import { refreshEntChecks, type StoredEntChecks } from "./ent-run";

/**
 * ENT business reports on the shared repair engine (18 Dec 2026). The tables are computed by code and
 * never edited here; only the prose the checks name is corrected, then the report is built and checked again.
 */
export const entRepairKey = (runId: string) => `repair:ent:${runId}`;

export function entFailure(c: EntCheck): RepairFailure[] {
  if (c.status !== "FAIL") return [];
  switch (c.id) {
    case "ENT4":
      return [{ id: c.id, part: "body", message: "These naira figures in the prose are in no table. Remove each (or the clause that rests on it); never replace it with another figure.", details: c.details, mayDrop: ["numbers"] }];
    case "ENT5":
      return [{ id: c.id, part: "body", message: "These amounts in words do not match their figures. Correct the words to the figure; never change the figure.", details: c.details }];
    case "ENT7":
      return [{ id: c.id, part: "body", message: "A business report cites nothing. Remove each citation, keeping the sentence true.", details: c.details, mayDrop: ["citations"] }];
    case "FORMAT":
      return c.details.flatMap((d) => {
        const id = /^(\w+)\b/.exec(d)?.[1] ?? "";
        return CODE_FIXED.has(id) || TEXT_DRIVEN_FORMATTING.has(id) ? [{ id, part: "body", message: d }] : [];
      });
    default:
      return [];
  }
}

export const entOpenLines = (items: EntCheck[]) => items.filter((c) => c.status === "FAIL").flatMap((c) => (c.id === "FORMAT" && c.details.length ? c.details : [`${c.id} ${c.title}: ${c.summary}`]));
export const entHasFixable = (checks: StoredEntChecks | null) => Boolean(checks?.items.some((c) => entFailure(c).length));

function entTarget(runId: string, projectId: string, title: string): RepairTarget {
  return {
    kind: "business proposal",
    title,
    logKey: entRepairKey(runId),
    usage: { projectId, subsystem: "ent", step: "ent_repair" },
    async load() {
      const run = await db.businessReportRun.findUniqueOrThrow({ where: { id: runId }, select: { fullOutput: true, checks: true } });
      const items = ((run.checks as unknown as StoredEntChecks | null)?.items ?? []) as EntCheck[];
      return { doc: { body: run.fullOutput ?? "" }, fixable: items.flatMap(entFailure), open: entOpenLines(items) };
    },
    async save(doc) {
      await db.businessReportRun.update({ where: { id: runId }, data: { fullOutput: doc.body } });
    },
    async recheck() {
      await refreshEntChecks(runId);
    },
  };
}

export async function startEntRepair(runId: string, by: string): Promise<boolean> {
  const run = await db.businessReportRun.findUnique({ where: { id: runId }, select: { status: true, projectId: true, project: { select: { projectTitle: true, projectId: true } } } });
  if (!run || run.status !== "COMPLETED") return false;
  if (!(await claimRepair(entRepairKey(runId), by))) return false;
  const { waitUntil } = await import("@/lib/background");
  waitUntil(runRepairLoop(entTarget(runId, run.projectId, run.project.projectTitle ?? run.project.projectId), by));
  return true;
}

export const entRepairView = async (runId: string): Promise<{ log: RepairLog | null }> => ({ log: await readRepairLog(entRepairKey(runId)) });
