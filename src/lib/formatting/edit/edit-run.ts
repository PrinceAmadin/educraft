/**
 * The editing job on an Editing & Formatting order (12 Dec 2026): corrects the student's words
 * inside their own Word file and checks their references.
 *
 *  - It runs in the background and saves after every call, so a restart loses at most one call;
 *    the scheduler's tick (`arm-resume.ts`) and the order's own tab carry a quiet job on.
 *  - Every Claude call is logged against the project, and the job stops at the order's cost cap,
 *    counted over everything ever spent on editing this order, so starting again cannot pass it.
 *  - Nothing here changes the client's file. `run.ts` replays the edits on it whenever the copy is built.
 */

import { Prisma } from "@prisma/client";
import { callClaudeForJson } from "@/lib/anthropic";
import { waitUntil } from "@/lib/background";
import { CITATION_PARSE_BATCH, CITATION_PARSE_TEXT, CITATION_TOOL_SCHEMA, parsedFromReply, type ParsedCitation } from "@/lib/client-material/rules";
import { db } from "@/lib/db";
import { onVercel, sliceBudgetMs } from "@/lib/host";
import { lookupWorkByDoi, titleLookup } from "@/lib/openalex";
import { pool, voiceRules } from "@/lib/quality/chapter-ai";
import { WORDS_PER_PAGE } from "@/lib/degree-level";
import { applyProposed, capFor, chunksOf, chunkText, EDIT_STEPS, EDIT_SUBSYSTEM, EDIT_TEXT, EDITS_SCHEMA, foundLine, MAX_AGAIN, mechanicalEdits, mustGo, parseEdits, scanParagraphs, type RefusedEdit } from "./pass";
import { isWebPage, judgeEntry, matchChecks, parseEntry, referenceKeyOf, type ReferenceCheck } from "./references";
import { editableOf, editScript, withoutMarks, type EditScript, type TextEdit } from "./word-edits";

export type EditStatus = "RUNNING" | "DONE" | "STOPPED";

export interface EditNote {
  chapter: number | null;
  /** How the paragraph it is about begins. */
  near: string;
  note: string;
}
export interface EditState {
  startedAt: string;
  finishedAt: string | null;
  stage: "editing" | "again" | "references" | "done";
  /** The calls of the first pass, and the ones already made. */
  chunks: number;
  done: number[];
  /** How often what the free check still found was sent back. */
  again: number;
  edits: TextEdit[];
  /** Edits made by code alone, and by the editing calls. */
  mechanical: number;
  made: number;
  refused: RefusedEdit[];
  notes: EditNote[];
  /** Null until they are looked up. */
  references: ReferenceCheck[] | null;
  /** The founder's own limit for this order, in naira. */
  cap: number | null;
  failures: number;
  error: string | null;
}

const LEASE_MS = 6 * 60_000;
const CALL_TIMEOUT_MS = 240_000;
const CONCURRENCY = 3;
const MAX_FAILURES = 3;
const MAX_KEPT = 60;

export const emptyEdit = (cap: number | null = null): EditState => ({
  startedAt: new Date().toISOString(),
  finishedAt: null,
  stage: "editing",
  chunks: 0,
  done: [],
  again: 0,
  edits: [],
  mechanical: 0,
  made: 0,
  refused: [],
  notes: [],
  references: null,
  cap,
  failures: 0,
  error: null,
});
export const readEdit = (v: Prisma.JsonValue | null | undefined): EditState | null => (v && typeof v === "object" && !Array.isArray(v) ? ({ ...emptyEdit(), ...(v as unknown as Partial<EditState>) } as EditState) : null);
export const asJson = (s: EditState) => s as unknown as Prisma.InputJsonValue;

export async function editSpend(projectDbId: string): Promise<number> {
  const agg = await db.aiUsageLog.aggregate({ where: { projectId: projectDbId, subsystem: EDIT_SUBSYSTEM }, _sum: { costNaira: true } });
  return agg._sum.costNaira ?? 0;
}

export const capText = (cap: number) => `Stopped at this order's limit of ₦${cap.toLocaleString("en-NG")}. What was edited is kept. The founder can raise the limit.`;

// ─── The references ──────────────────────────────────────────────────────────

/** One entry against the index of published works. Only its title or DOI is sent. */
async function lookUp(entry: string, parsed: ParsedCitation | null): Promise<ReferenceCheck> {
  if (!parsed || (isWebPage(entry) && !parsed.doi)) return judgeEntry(entry, parsed, []);
  const byDoi = parsed.doi ? await lookupWorkByDoi(parsed.doi) : null;
  if (byDoi) return judgeEntry(entry, parsed, [byDoi]);
  return judgeEntry(entry, parsed, parsed.title ? await titleLookup(parsed.title) : []);
}

/**
 * Looks up the entries nobody has checked yet, by code alone (no Claude, no cost), until the time
 * is up; the rest wait for the next call. `read` holds the parts of entries Claude had to read.
 */
export async function checkEntries(entries: readonly string[], known: readonly ReferenceCheck[], until: number, read: ReadonlyMap<string, ParsedCitation> = new Map()): Promise<ReferenceCheck[]> {
  const { known: kept, unknown } = matchChecks(entries, known);
  const fresh = await pool(
    [...new Map(unknown.map((e) => [referenceKeyOf(e), e])).values()].map((e) => async () => (Date.now() > until ? null : lookUp(e, parseEntry(e) ?? read.get(referenceKeyOf(e)) ?? null))),
    6,
  );
  // What was checked stays known even when the entry is no longer in this file: the draft and the upload share the list.
  const all = new Map([...known, ...kept, ...fresh.filter((x): x is ReferenceCheck => Boolean(x))].map((c) => [c.key, c]));
  return [...all.values()].slice(0, 600);
}

// ─── The job ─────────────────────────────────────────────────────────────────

class LeaseLost extends Error {}
class CapReached extends Error {}

/** One writer at a time: every save proves the lease is still ours, and moves it on. */
class Job {
  private queue: Promise<void> = Promise.resolve();
  constructor(
    readonly id: string,
    private until: Date,
    readonly state: EditState,
  ) {}
  save(status: EditStatus = "RUNNING"): Promise<void> {
    this.queue = this.queue.then(async () => {
      const next = status === "RUNNING" ? new Date(Date.now() + LEASE_MS) : null;
      const res = await db.formattingRun.updateMany({ where: { id: this.id, editStatus: "RUNNING", editUntil: this.until }, data: { edit: asJson(this.state), editStatus: status, editUntil: next } });
      if (res.count !== 1) throw new LeaseLost();
      if (next) this.until = next;
    });
    // A failed save must not block the next one from reporting the same loss.
    const mine = this.queue;
    this.queue = mine.catch(() => undefined);
    return mine;
  }
  async release(): Promise<void> {
    await this.queue;
    await db.formattingRun.updateMany({ where: { id: this.id, editUntil: this.until }, data: { editUntil: null } });
  }
}

const textsOf = (script: EditScript, edits: readonly TextEdit[]): string[] => {
  const by = new Map(edits.map((e) => [e.i, e]));
  return editableOf(script).map((p) => (by.get(p.i)?.before === p.text ? by.get(p.i)!.after : p.text));
};

export function startEditJob(runId: string): void {
  waitUntil(runEditJob(runId).catch((e) => console.error("[editing] the job failed", runId, e)));
}

/** Carries the job to its end (or to the host's time limit). Safe to call twice: the second finds the lease taken. */
export async function runEditJob(runId: string): Promise<void> {
  const until = new Date(Date.now() + LEASE_MS);
  const took = await db.formattingRun.updateMany({ where: { id: runId, editStatus: "RUNNING", OR: [{ editUntil: null }, { editUntil: { lt: new Date() } }] }, data: { editUntil: until } });
  if (took.count !== 1) return;
  const row = await db.formattingRun.findUniqueOrThrow({
    where: { id: runId },
    select: { projectId: true, edit: true, project: { select: { projectTitle: true, billedPages: true, service: { select: { serviceName: true } } } } },
  });
  const job = new Job(runId, until, readEdit(row.edit) ?? emptyEdit());
  const s = job.state;
  const deadline = onVercel() ? Date.now() + sliceBudgetMs() - CALL_TIMEOUT_MS / 2 : Infinity;
  const { sourceFor, formatOrder } = await import("../run");
  try {
    const bytes = await sourceFor(row.projectId);
    const script = await editScript(bytes);
    const paras = editableOf(script);
    const texts = textsOf(script, s.edits);
    const chunks = chunksOf(paras);
    const pages = row.project.billedPages ?? Math.ceil(texts.join(" ").split(/\s+/).length / WORDS_PER_PAGE);
    const keep = () => {
      s.edits = paras.flatMap((p, k) => (texts[k] === p.text ? [] : [{ i: p.i, before: p.text, after: texts[k] }]));
      s.refused = s.refused.slice(-MAX_KEPT);
      s.notes = s.notes.slice(0, MAX_KEPT);
    };
    if (!s.chunks) {
      s.chunks = chunks.length;
      s.mechanical = mechanicalEdits(paras, texts);
      keep();
      await job.save();
    }
    const withinCap = async () => {
      const cap = capFor(pages, s.cap);
      if ((await editSpend(row.projectId)) >= cap) throw new CapReached(capText(cap));
    };
    const rules = (await voiceRules()).split("=== VOICE RULES")[0].trim();
    const editChunk = async (chunk: number[], step: string, refusedBefore: string[]) => {
      await withinCap();
      const mine = new Set(chunk.map((k) => k + 1));
      const found = scanParagraphs(paras, texts).filter((f) => mine.has(f.paragraph));
      const raw = await callClaudeForJson<unknown>({
        system: EDIT_TEXT.system(rules),
        cacheSystem: true,
        user: EDIT_TEXT.user({ title: row.project.projectTitle ?? "Untitled", kind: null, text: chunkText(script, texts, chunk), found: found.map(foundLine) }) + (refusedBefore.length ? EDIT_TEXT.again(refusedBefore) : ""),
        toolName: EDIT_TEXT.toolName,
        toolDescription: EDIT_TEXT.toolDescription,
        inputSchema: EDITS_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 16_000,
        effort: "medium",
        timeoutMs: CALL_TIMEOUT_MS,
        usage: { projectId: row.projectId, subsystem: EDIT_SUBSYSTEM, step },
      });
      const reply = parseEdits(raw);
      const r = applyProposed(paras, texts, chunk, reply.edits);
      s.made += r.made;
      s.refused = [...s.refused.filter((x) => step === EDIT_STEPS.pass || !mine.has(x.paragraph)), ...r.refused];
      // The second round sees the same paragraphs: its notes would only repeat the first ones.
      for (const n of step === EDIT_STEPS.pass ? reply.notes : []) {
        const p = paras[n.paragraph - 1];
        if (!s.notes.some((x) => x.note === n.note)) s.notes.push({ chapter: p?.chapter ?? null, near: p ? withoutMarks(texts[n.paragraph - 1]).slice(0, 90) : "", note: n.note });
      }
      keep();
    };
    /** Runs calls a few at a time; the first failure is raised once the ones already sent have been saved. */
    const each = async (list: { run: () => Promise<void> }[]) => {
      let stop: unknown = null;
      await pool(
        list.map((t) => async () => {
          if (stop || Date.now() > deadline) return;
          try {
            await t.run();
          } catch (e) {
            stop ??= e;
          }
        }),
        CONCURRENCY,
      );
      if (stop) throw stop;
    };

    if (s.stage === "editing") {
      const left = chunks.map((c, n) => ({ c, n })).filter((x) => !s.done.includes(x.n));
      const one = (x: { c: number[]; n: number }) => ({
        run: async () => {
          await editChunk(x.c, EDIT_STEPS.pass, []);
          s.done.push(x.n);
          s.failures = 0;
          await job.save();
        },
      });
      // The first call goes alone, so the ones after it read the house rules from the cache.
      await each(left.slice(0, 1).map(one));
      await each(left.slice(1).map(one));
      if (s.done.length < chunks.length) return;
      s.stage = "again";
      await job.save();
    }
    while (s.stage === "again") {
      // What the check still finds, and once more every paragraph whose correction was refused: its mistakes are still in it.
      const refused = s.again === 0 ? s.refused.map((r) => r.paragraph) : [];
      const flagged = [...new Set([...scanParagraphs(paras, texts).filter(mustGo).map((f) => f.paragraph), ...refused])].map((n) => n - 1).filter((k) => k >= 0 && k < paras.length).sort((a, b) => a - b);
      if (!flagged.length || s.again >= MAX_AGAIN) {
        s.stage = "references";
        await job.save();
        break;
      }
      if (Date.now() > deadline) return;
      s.again++;
      await job.save();
      const groups = chunksOf(flagged.map((k) => paras[k])).map((g) => g.map((n) => flagged[n]));
      await each(
        groups.map((g) => ({
          run: async () => {
            const mine = new Set(g.map((k) => k + 1));
            await editChunk(g, EDIT_STEPS.again, s.refused.filter((r) => mine.has(r.paragraph)).map((r) => `¶${r.paragraph} "${r.find}": ${r.reason}`));
            await job.save();
          },
        })),
      );
    }
    if (s.stage === "references") {
      const entries = script.structure.blocks.filter((b) => b.role === "reference" && b.text).map((b) => b.text);
      const odd = matchChecks(entries, s.references ?? []).unknown.filter((e) => !parseEntry(e) && !isWebPage(e));
      const read = new Map<string, ParsedCitation>();
      for (let n = 0; n < odd.length; n += CITATION_PARSE_BATCH) {
        const batch = odd.slice(n, n + CITATION_PARSE_BATCH);
        // Reading them is a help, not a need: past the limit they are simply left for the specialist.
        if ((await editSpend(row.projectId)) >= capFor(pages, s.cap)) break;
        const raw = await callClaudeForJson<{ citations?: unknown }>({
          system: CITATION_PARSE_TEXT.system,
          user: CITATION_PARSE_TEXT.user(batch),
          toolName: "record_citations",
          toolDescription: CITATION_PARSE_TEXT.tool,
          inputSchema: CITATION_TOOL_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 8_000,
          effort: "low",
          usage: { projectId: row.projectId, subsystem: EDIT_SUBSYSTEM, step: EDIT_STEPS.references },
        });
        const rows = Array.isArray(raw.citations) ? (raw.citations as Record<string, unknown>[]) : [];
        batch.forEach((e, k) => {
          const hit = rows.find((r) => Number(r?.index) === k + 1);
          if (hit) read.set(referenceKeyOf(e), parsedFromReply(e, hit));
        });
      }
      s.references = await checkEntries(entries, s.references ?? [], Date.now() + 4 * 60_000, read);
      s.stage = "done";
    }
    s.finishedAt = new Date().toISOString();
    s.error = null;
    // The copy is rebuilt before the job is called done, so nobody is shown a finished job beside the old copy.
    await job.save();
    await formatOrder(row.projectId);
    await job.save("DONE");
  } catch (e) {
    if (e instanceof LeaseLost) return;
    s.error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const cap = e instanceof CapReached;
    if (!cap) {
      s.failures++;
      console.error("[editing] a step failed", row.projectId, s.error);
    }
    const stop = cap || s.failures >= MAX_FAILURES;
    await job.save().catch(() => undefined);
    // What was edited before it stopped is already worth downloading.
    if (stop) {
      await formatOrder(row.projectId).catch((err) => console.error("[editing] could not rebuild the copy", err));
      await job.save("STOPPED").catch(() => undefined);
    } else if (!onVercel()) {
      // A busy or dropped service gets a moment before the same call is tried again.
      await new Promise((r) => setTimeout(r, 10_000 * s.failures));
      await job.release();
      startEditJob(runId);
    }
  } finally {
    await job.release().catch(() => undefined);
  }
}

/** Jobs whose process went away: the scheduler's tick carries them on. */
export async function resumeQuietEdits(quietBefore: Date, take: number): Promise<string[]> {
  const rows = await db.formattingRun.findMany({
    where: { editStatus: "RUNNING", OR: [{ editUntil: null }, { editUntil: { lt: new Date() } }], updatedAt: { lt: quietBefore } },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take,
  });
  return rows.map((r) => r.id);
}
