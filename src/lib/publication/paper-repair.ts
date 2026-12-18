import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { TEXT_DRIVEN_FORMATTING } from "@/lib/quality/chapter-gate";
import { CODE_FIXED, type RepairFailure } from "@/lib/repair/engine";
import { claimRepair, readRepairLog, runRepairLoop, writeRepairLog, type RepairTarget } from "@/lib/repair/run";
import { callClaudeForJson, SUPERVISOR_FACING_MODEL } from "@/lib/anthropic";
import { applyPatches, EDITS_SCHEMA, parseEdits, type RepairLog } from "@/lib/repair/engine";
import { readPaperJournal } from "./journal-rules";
import type { PaperInsights } from "./insight-rules";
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

// ─── The reviewer's pass (18 Dec 2026) ───────────────────────────────────────

export const REVIEW_TEXT = {
  system: [
    "You are a demanding reviewer for an international journal. You review a manuscript drawn from a university research report, before it is submitted.",
    "Judge what a reviewer judges: does the paper lead with its strongest evidence; is each claim as strong as its evidence and no stronger; is the contribution clear in the abstract, the introduction and the conclusion; is the discussion set against the cited literature; is anything self-deprecating, padded, repetitive or written as a report rather than a paper.",
    "Then fix what you can with small edits, recorded with the record_review tool: each edit names its part, copies a `find` character for character from it (long enough to occur once) and gives the `replace`.",
    "Locked, and refused by code if changed: every number, citation, heading, table, figure and equation line. Never add a number or a citation: the paper may only state what the report states.",
    "A point that needs more than an edit (a missing analysis, a figure to swap, a section to restructure) goes in `unfixable`, in one plain sentence, for the person who approves the paper.",
    "Do not touch what is already good. At most 15 edits.",
  ].join("\n"),
  user: (a: { title: string; parts: Record<string, string>; findings: string; journal: string }) =>
    [
      `THE MANUSCRIPT, for ${a.journal}: "${a.title}"`,
      ...Object.entries(a.parts).flatMap(([n, t]) => ["", `=== PART "${n}" ===`, t]),
      ...(a.findings ? ["", "WHAT THE REPORT SHOWS, ranked by strength (HQ's reading of the full report):", a.findings] : []),
      "",
      "Review it, then record your edits and the points that need a person.",
    ].join("\n"),
} as const;

export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    points: { type: "array", items: { type: "string" }, description: "Each point you raise, one sentence each." },
    edits: EDITS_SCHEMA.properties.edits,
    unfixable: { type: "array", items: { type: "string" } },
  },
  required: ["points", "edits", "unfixable"],
} as const;

const lines = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 20) : []);

/** Opus reviews the paper; its edits pass the engine's locks; then the checks' repair runs as usual. */
async function reviewPaper(runId: string): Promise<NonNullable<RepairLog["review"]>> {
  const run = await db.paperRun.findUniqueOrThrow({ where: { id: runId } });
  const plan = run.plan as unknown as PaperPlan;
  const parts = { title: plan.title, abstract: plan.abstract, keywords: plan.keywords.join("\n"), body: run.fullOutput ?? "" };
  const insights = (run.insights as PaperInsights | null) ?? null;
  const started = new Date();
  const raw = await callClaudeForJson<Record<string, unknown>>({
    system: REVIEW_TEXT.system,
    user: REVIEW_TEXT.user({ title: plan.title, parts, findings: insights?.findings?.length ? [insights.contribution ? `Contribution: ${insights.contribution}` : "", ...insights.findings.map((f) => `- ${f.id} [${f.kind}, ${f.strength}/5] ${f.claim} Evidence: ${f.evidence}`)].filter(Boolean).join("\n") : "", journal: readPaperJournal(run.journal)?.name ?? "a journal" }),
    toolName: "record_review",
    toolDescription: "The review's points, the edits that fix them in place, and what needs a person.",
    inputSchema: REVIEW_SCHEMA as unknown as Record<string, unknown>,
    model: SUPERVISOR_FACING_MODEL,
    maxTokens: 10_000,
    timeoutMs: 240_000,
    usage: { projectId: run.projectId, subsystem: "publication", step: `paper${run.paperNumber}_review` },
  });
  const out = applyPatches(parts, parseEdits(raw), new Set());
  if (out.applied.length) {
    const next: PaperPlan = { ...plan, title: out.doc.title.trim(), abstract: out.doc.abstract.trim(), keywords: out.doc.keywords.split("\n").map((k) => k.trim()).filter(Boolean) };
    await db.paperRun.update({ where: { id: runId }, data: { plan: next as unknown as Prisma.InputJsonValue, fullOutput: out.doc.body } });
  }
  const cost = await db.aiUsageLog.aggregate({ where: { projectId: run.projectId, step: `paper${run.paperNumber}_review`, createdAt: { gte: started } }, _sum: { costNaira: true } }).catch(() => null);
  return {
    points: lines(raw?.points),
    applied: out.applied.length,
    refused: out.refused.map((r) => `${r.reason}: "${r.find.slice(0, 60)}"`).slice(0, 12),
    unfixable: lines(raw?.unfixable),
    costNaira: Math.round((cost?._sum.costNaira ?? 0) * 100) / 100,
  };
}

/** After writing: the reviewer's pass, then "fix only what failed". One job, under the paper's repair log. */
export async function startPaperReviewAndRepair(runId: string, by: string): Promise<boolean> {
  const run = await db.paperRun.findUnique({ where: { id: runId }, select: { id: true, projectId: true, plan: true, status: true, paperNumber: true } });
  if (!run || run.status !== "COMPLETED" || !run.plan) return false;
  const key = paperRepairKey(runId);
  if (!(await claimRepair(key, by))) return false;
  const { waitUntil } = await import("@/lib/background");
  waitUntil(
    (async () => {
      let review: RepairLog["review"];
      try {
        review = await reviewPaper(runId);
      } catch (error) {
        console.error("[paper review]", error);
        review = { points: [], applied: 0, refused: [], unfixable: [`The reviewer's pass did not finish: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`], costNaira: 0 };
      }
      await refreshPaperChecks(runId);
      const log = await runRepairLoop(paperTarget(runId, run.paperNumber, (run.plan as unknown as PaperPlan).title, run.projectId), by);
      await writeRepairLog(key, { ...log, review });
    })().catch((e) => console.error("[paper review and repair]", e)),
  );
  return true;
}
