import { db } from "@/lib/db";
import { expectedChapters } from "@/lib/deliverables";
import { repairableItem } from "@/lib/quality/chapter-gate";
import type { QualityItem } from "@/lib/quality/types";
import { loadChapterTexts } from "@/lib/services/chapter-texts";
import { CODE_FIXED, failureKey, type RepairDoc, type RepairFailure, type RepairLog } from "./engine";
import { claimRepair, readRepairLog, runRepairLoop, type RepairTarget } from "./run";
import { readReportFixes, writeReportFix } from "./report-fixes";

/**
 * The complete report (final year project, thesis, master's) on the shared repair engine (18 Dec 2026): the
 * 89-check quality gate's failures that the text causes are fixed in the chapter they name, kept as the
 * report's corrected copy of that chapter (report-fixes.ts), and the gate runs again. Structure the text
 * cannot fix (a missing section, a builder rule) is left for a person, as before.
 */
export const reportRepairKey = (projectDbId: string) => `repair:report:${projectDbId}`;

const part = (n: number) => `chapter ${n}`;

/** A gate failure the engine can fix in its chapter's text; [] for one that needs a person. */
export function reportFailure(f: QualityItem): RepairFailure[] {
  if (f.status !== "FAIL" || f.chapter == null) return [];
  if (!(repairableItem(f) || CODE_FIXED.has(f.id))) return [];
  return [
    {
      id: f.id,
      part: part(f.chapter),
      message: `${f.message}${f.fix ? ` Fix: ${f.fix}` : ""}`,
      details: f.locations.map((l) => l.quote).filter((q): q is string => Boolean(q)),
      ...(f.id === "REF" ? { mayDrop: ["citations" as const] } : {}),
    },
  ];
}

export const reportOpenLines = (failures: QualityItem[]) => failures.filter((f) => f.status === "FAIL").map((f) => `${f.id}${f.chapter ? ` (Chapter ${f.chapter})` : ""}: ${f.message}`);

async function expected(projectDbId: string): Promise<number[]> {
  const p = await db.project.findUniqueOrThrow({ where: { id: projectDbId }, select: { chapterCount: true, additionalData: true, service: { select: { serviceCode: true } } } });
  return expectedChapters({ serviceCode: p.service.serviceCode, additionalData: p.additionalData, chapterCount: p.chapterCount });
}

async function failuresOf(projectDbId: string): Promise<QualityItem[]> {
  const q = await db.qaReview.findUnique({ where: { projectId: projectDbId }, select: { failuresJson: true } });
  return (q?.failuresJson as unknown as QualityItem[] | null) ?? [];
}

export async function reportFixable(projectDbId: string): Promise<boolean> {
  return (await failuresOf(projectDbId)).some((f) => reportFailure(f).length > 0);
}

function reportTarget(projectDbId: string, code: string, title: string, actor: { userId: string; name: string; role: string }): RepairTarget {
  // The source text each loaded chapter came from, so its corrected copy is tied to the right text.
  const raw = new Map<number, string>();
  return {
    kind: "university research report",
    title,
    logKey: reportRepairKey(projectDbId),
    usage: { projectId: projectDbId, subsystem: "quality_gate", step: "report_repair" },
    async load() {
      const failures = await failuresOf(projectDbId);
      const fixable = failures.flatMap(reportFailure);
      const chapters = [...new Set(fixable.map((f) => Number(f.part!.slice("chapter ".length))))];
      const doc: RepairDoc = {};
      if (chapters.length) {
        const all = await expected(projectDbId);
        const [source, fixes] = await Promise.all([loadChapterTexts(projectDbId, all, "canonical", { raw: true }), readReportFixes(projectDbId)]);
        for (const c of source.chapters) {
          if (!chapters.includes(c.number)) continue;
          raw.set(c.number, c.text);
          const fix = fixes[String(c.number)];
          const { chapterTextHash } = await import("@/lib/quality/chapter-hash");
          doc[part(c.number)] = fix && fix.baseHash === chapterTextHash(c.text) ? fix.text : c.text;
        }
      }
      return { doc, fixable: fixable.filter((f) => doc[f.part!] !== undefined), open: reportOpenLines(failures) };
    },
    async save(doc) {
      for (const [name, text] of Object.entries(doc)) {
        const n = Number(name.slice("chapter ".length));
        const base = raw.get(n);
        if (base !== undefined) await writeReportFix(projectDbId, n, base, text);
      }
    },
    async recheck() {
      const { runQualityGate } = await import("@/lib/quality-gate");
      await runQualityGate(projectDbId, actor);
    },
    async context() {
      const refs = await db.reference.findMany({ where: { projectId: projectDbId, status: "KEPT" }, select: { authors: true, year: true, title: true }, orderBy: { authors: "asc" }, take: 120 });
      return refs.length ? ["VERIFIED REFERENCES (the only works a citation may name; when none fits a REF failure, remove the citation and soften the sentence):", ...refs.map((r) => `- ${r.authors ?? "Unknown"} (${r.year ?? "n.d."}). ${r.title}`)].join("\n") : undefined;
    },
  };
  void code;
}

/** Starts the fix of a report's failures in place. False when one is running or nothing can be fixed. */
export async function startReportRepair(projectDbId: string, actor: { userId: string; name: string; role: string }): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { projectId: true, projectTitle: true } });
  if (!p || !(await reportFixable(projectDbId))) return false;
  if (!(await claimRepair(reportRepairKey(projectDbId), actor.name))) return false;
  const { waitUntil } = await import("@/lib/background");
  waitUntil(runRepairLoop(reportTarget(projectDbId, p.projectId, p.projectTitle ?? p.projectId, actor), actor.name));
  return true;
}

/**
 * After a gate run that failed: start the fix by itself, unless the same failures were already tried (a
 * stalled fix is not paid for twice). A recheck inside a running fix never starts another.
 */
export async function autoRepairReport(projectDbId: string, actor: { userId: string; name: string; role: string }): Promise<void> {
  const log = await readRepairLog(reportRepairKey(projectDbId));
  if (log?.status === "running") return;
  const failures = await failuresOf(projectDbId);
  const open = reportOpenLines(failures);
  if (log && log.status !== "error" && open.length && [...open].sort().join("\n") === [...log.left].sort().join("\n")) return;
  await startReportRepair(projectDbId, actor);
}

export const reportRepairView = async (projectDbId: string): Promise<{ log: RepairLog | null; fixable: boolean }> => ({ log: await readRepairLog(reportRepairKey(projectDbId)), fixable: await reportFixable(projectDbId) });
export { failureKey };
