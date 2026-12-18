import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { RepairDoc, RepairFailure, RepairLog } from "@/lib/repair/engine";
import { claimRepair, readRepairLog, runRepairLoop, type RepairTarget } from "@/lib/repair/run";
import { refreshDeckChecks } from "./deck-run";

/**
 * Decks on the shared repair engine (18 Dec 2026). The one failure the words cause, text that does not fit
 * its box or is set too small (DK4), is fixed by shortening the named slide's words; numbers stay locked.
 * Each slide is edited as its stored JSON, and an edit that would not read back as a slide is dropped.
 */
export const deckRepairKey = (runId: string) => `repair:deck:${runId}`;

type Slide = { title?: string } & Record<string, unknown>;
type Check = { id: string; title: string; status: string; summary: string; details: string[] };

/** The slides a DK4 failure names, by their title in the message ("…" quotes). */
export function slidesNamed(details: string[], slides: Slide[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const d of details) {
    const title = /"([^"]+)"/.exec(d)?.[1];
    const i = title ? slides.findIndex((s) => s.title === title) : -1;
    if (i >= 0) out.set(i, [...(out.get(i) ?? []), d]);
  }
  return out;
}

export const deckOpenLines = (items: Check[]) => items.filter((c) => c.status === "FAIL").flatMap((c) => (c.details.length ? c.details.map((d) => `${c.id}: ${d}`) : [`${c.id} ${c.title}: ${c.summary}`]));

function deckTarget(runId: string, projectId: string, title: string): RepairTarget {
  return {
    kind: "defence slide deck",
    title,
    logKey: deckRepairKey(runId),
    usage: { projectId, subsystem: "presentation", step: "deck_repair" },
    async load() {
      const run = await db.presentationRun.findUniqueOrThrow({ where: { id: runId }, select: { plan: true, checks: true } });
      const slides = ((run.plan as { slides?: Slide[] } | null)?.slides ?? []) as Slide[];
      const items = ((run.checks as { items?: Check[] } | null)?.items ?? []) as Check[];
      const fit = items.find((c) => c.id === "DK4" && c.status === "FAIL");
      const named = fit ? slidesNamed(fit.details, slides) : new Map<number, string[]>();
      const doc: RepairDoc = {};
      const fixable: RepairFailure[] = [];
      for (const [i, lines] of named) {
        const part = `slide ${i + 1}`;
        doc[part] = JSON.stringify(slides[i], null, 1);
        fixable.push({ id: "DK4", part, message: `The words on this slide do not fit or are set too small: ${lines.join(" ")} Shorten the wording inside the JSON string values (cut words, never facts or numbers); keep every key and the JSON valid.` });
      }
      return { doc, fixable, open: deckOpenLines(items) };
    },
    async save(doc: RepairDoc) {
      const run = await db.presentationRun.findUniqueOrThrow({ where: { id: runId }, select: { plan: true } });
      const plan = run.plan as { slides: Slide[] } & Record<string, unknown>;
      const slides = [...plan.slides];
      for (const [name, json] of Object.entries(doc)) {
        const i = Number(name.slice("slide ".length)) - 1;
        try {
          const next = JSON.parse(json) as Slide;
          // A slide keeps its kind and title: only its words may change.
          if (next && typeof next === "object" && next.title === slides[i]?.title && (next as { kind?: unknown }).kind === (slides[i] as { kind?: unknown }).kind) slides[i] = next;
        } catch {
          // an edit that broke the slide is dropped; the next check says what is left
        }
      }
      await db.presentationRun.update({ where: { id: runId }, data: { plan: { ...plan, slides } as unknown as Prisma.InputJsonValue } });
    },
    async recheck() {
      await refreshDeckChecks(runId);
    },
  };
}

export async function startDeckRepair(runId: string, by: string): Promise<boolean> {
  const run = await db.presentationRun.findUnique({ where: { id: runId }, select: { status: true, projectId: true, project: { select: { projectId: true, projectTitle: true } } } });
  if (!run || run.status !== "COMPLETED") return false;
  if (!(await claimRepair(deckRepairKey(runId), by))) return false;
  const { waitUntil } = await import("@/lib/background");
  waitUntil(runRepairLoop(deckTarget(runId, run.projectId, run.project.projectTitle ?? run.project.projectId), by));
  return true;
}

export const deckHasFixable = (checks: unknown) => Boolean(((checks as { items?: Check[] } | null)?.items ?? []).some((c) => c.id === "DK4" && c.status === "FAIL"));
export const deckRepairLog = (runId: string): Promise<RepairLog | null> => readRepairLog(deckRepairKey(runId));
