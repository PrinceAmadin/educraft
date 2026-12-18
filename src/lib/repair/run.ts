import { callClaudeForJson } from "@/lib/anthropic";
import { db } from "@/lib/db";
import {
  applyPatches,
  CODE_FIXED,
  codeFixes,
  EDITS_SCHEMA,
  MAX_ROUNDS,
  parseEdits,
  REPAIR_PROMPT,
  shouldContinue,
  type RepairDoc,
  type RepairFailure,
  type RepairLog,
  type RepairRound,
} from "./engine";

/**
 * Runs "fix only what failed" for one document (engine.ts says how). Each report service gives a target:
 * how to read its text and its current failures, how to save the text, and how to rebuild and check it.
 */
export interface RepairTarget {
  /** "paper", "report"… as Claude is told. */
  kind: string;
  title: string;
  /** Where the log is kept (a Setting key), and the usage attribution of the Claude call. */
  logKey: string;
  usage: { projectId: string; subsystem: string; step: string };
  /** The text, the failures the engine may fix, and every failure still open (the progress count). */
  load(): Promise<{ doc: RepairDoc; fixable: RepairFailure[]; open: string[] }>;
  save(doc: RepairDoc): Promise<void>;
  /** Rebuilds and checks the document again, so the next load() sees the new failures. */
  recheck(): Promise<void>;
  /** Anything Claude needs besides the failures (the reference list a citation may come from…). */
  context?: () => Promise<string | undefined>;
}

/** A repair left "running" longer than this is taken to have died. */
const STALE_MS = 15 * 60_000;

export async function readRepairLog(logKey: string): Promise<RepairLog | null> {
  const row = await db.setting.findUnique({ where: { key: logKey }, select: { value: true } });
  try {
    return row?.value ? (JSON.parse(row.value) as RepairLog) : null;
  } catch {
    return null;
  }
}

export async function writeRepairLog(key: string, log: RepairLog) {
  return writeLog(key, log);
}

async function writeLog(key: string, log: RepairLog) {
  const value = JSON.stringify(log);
  await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export const repairIsRunning = (log: RepairLog | null, now = Date.now()) => log?.status === "running" && now - Date.parse(log.at) < STALE_MS;

/** Claims the document for one repair at a time; false when one is already running. */
export async function claimRepair(logKey: string, by: string): Promise<boolean> {
  if (repairIsRunning(await readRepairLog(logKey))) return false;
  await writeLog(logKey, { at: new Date().toISOString(), status: "running", rounds: [], left: [], by });
  return true;
}

async function spentSince(usage: RepairTarget["usage"], since: Date): Promise<number> {
  const r = await db.aiUsageLog.aggregate({ where: { projectId: usage.projectId, subsystem: usage.subsystem, step: usage.step, createdAt: { gte: since } }, _sum: { costNaira: true } }).catch(() => null);
  return Math.round((r?._sum.costNaira ?? 0) * 100) / 100;
}

/**
 * The loop. Call claimRepair first. Never throws: the log says how it ended. Content is safe throughout:
 * every edit passes the engine's locks, and a round that fixes nothing ends it.
 */
export async function runRepairLoop(t: RepairTarget, by: string): Promise<RepairLog> {
  const log: RepairLog = { at: new Date().toISOString(), status: "running", rounds: [], left: [], by };
  const history: number[] = [];
  try {
    for (let round = 1; ; round++) {
      const { doc, fixable, open } = await t.load();
      history.push(open.length);
      log.left = open;
      if (!open.length) {
        log.status = "passed";
        break;
      }
      if (!fixable.length || !shouldContinue(history, round - 1) || round > MAX_ROUNDS) {
        log.status = "stalled";
        break;
      }
      const started = new Date();
      const code = codeFixes(doc, fixable);
      let next = code.doc;
      let applied = 0;
      const refused: string[] = [];
      const forClaude = fixable.filter((f) => !CODE_FIXED.has(f.id));
      if (forClaude.length) {
        const raw = await callClaudeForJson<unknown>({
          system: REPAIR_PROMPT.system,
          cacheSystem: true,
          user: REPAIR_PROMPT.user({ kind: t.kind, title: t.title, parts: next, failures: forClaude, context: await t.context?.() }),
          toolName: REPAIR_PROMPT.toolName,
          toolDescription: REPAIR_PROMPT.toolDescription,
          inputSchema: EDITS_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 8_000,
          effort: "low",
          usage: t.usage,
        });
        const mayDrop = new Set(forClaude.flatMap((f) => f.mayDrop ?? []));
        const out = applyPatches(next, parseEdits(raw), mayDrop);
        next = out.doc;
        applied = out.applied.length;
        refused.push(...out.refused.map((r) => `${r.reason}: "${r.find.slice(0, 60)}${r.find.length > 60 ? "…" : ""}"`));
      }
      const changed = Object.keys(doc).some((k) => doc[k] !== next[k]);
      const entry: RepairRound = { round, before: open.length, after: open.length, codeChanges: code.changes, applied, refused: refused.slice(0, 12), costNaira: await spentSince(t.usage, started) };
      log.rounds.push(entry);
      if (!changed) {
        log.status = "stalled";
        break;
      }
      await t.save(next);
      await t.recheck();
      entry.after = (await t.load()).open.length;
      await writeLog(t.logKey, { ...log, at: log.at });
    }
  } catch (error) {
    log.status = "error";
    log.error = error instanceof Error ? error.message.slice(0, 300) : String(error);
    console.error(`[repair] ${t.kind} "${t.title}"`, error);
  }
  await writeLog(t.logKey, log).catch((e) => console.error("[repair] the log was not written", e));
  return log;
}
