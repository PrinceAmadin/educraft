/**
 * How long HQ took to write a report, and where the time went (2 Dec 2026, founder: "we can
 * confidently say HQ uses X amount of time for Y report, compare two reports, and see the time
 * per chapter"). Pure and browser-safe: the dashboard ticks the running clock itself.
 *
 * The clock runs from the moment the report's run got its slot (Start pressed + the queue) to the
 * moment the LAST chapter's AI draft was settled (written, checked, repaired or rewritten, handed to
 * the specialist). Time waiting for the client's data is shown on its own and left out of the
 * writing time, because it is the client's time, not HQ's. A chapter's time is from when the
 * previous chapter settled (or the run started) to when it settled, less any data wait in between:
 * so it includes its own checks, repairs and rewrites. Nothing here is stored; it is read from the
 * timestamps the run, the chapters, their checks and the data pauses already carry.
 */

export interface TimingInput {
  /** Start pressed. */
  requestedAt: string | null;
  /** The run got its slot and began Chapter 1. */
  startedAt: string | null;
  /** Each chapter: when its current text was written, and when its check settled (handed over). */
  chapters: { chapter: number; writtenAt: string | null; settledAt: string | null; writeMs: number | null }[];
  /** Data requests: opened and (once verified or cancelled) closed. */
  pauses: { from: string; to: string | null }[];
  /** Chapters the report has; the clock stops only once every one is ready. */
  expected?: number;
}

export interface ChapterTiming {
  chapter: number;
  /** Time from the previous chapter (or the start) to this one being ready, data waits left out. */
  readyMs: number | null;
  /** The writing alone (its current text, start to finish). */
  writeMs: number | null;
}

export interface ReportTiming {
  status: "not_started" | "queued" | "running" | "done";
  queueMs: number | null;
  /** HQ's own time: start to the last chapter ready, data waits left out. */
  workMs: number | null;
  waitingForDataMs: number;
  startedAt: string | null;
  finishedAt: string | null;
  chapters: ChapterTiming[];
}

const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : null);

/** Milliseconds of [a, b] covered by the data waits. */
function waited(a: number, b: number, pauses: { from: number; to: number }[]): number {
  let sum = 0;
  for (const p of pauses) {
    const lo = Math.max(a, p.from);
    const hi = Math.min(b, p.to);
    if (hi > lo) sum += hi - lo;
  }
  return sum;
}

export function reportTiming(input: TimingInput, nowMs: number): ReportTiming {
  const requested = t(input.requestedAt);
  const started = t(input.startedAt);
  const pauses = input.pauses.map((p) => ({ from: t(p.from)!, to: t(p.to) ?? nowMs })).filter((p) => Number.isFinite(p.from));
  const sorted = [...input.chapters].sort((a, b) => a.chapter - b.chapter);
  const ready = sorted.map((c) => ({ ...c, at: t(c.settledAt) ?? null }));
  const allReady = sorted.length > 0 && sorted.length >= (input.expected ?? 0) && ready.every((c) => c.at !== null);
  const finished = allReady ? Math.max(...ready.map((c) => c.at as number)) : null;

  if (!started) {
    return {
      status: requested ? "queued" : "not_started",
      queueMs: requested ? Math.max(0, nowMs - requested) : null,
      workMs: null,
      waitingForDataMs: 0,
      startedAt: null,
      finishedAt: null,
      chapters: sorted.map((c) => ({ chapter: c.chapter, readyMs: null, writeMs: c.writeMs })),
    };
  }
  const end = finished ?? nowMs;
  const waiting = waited(started, end, pauses);
  let prev = started;
  const chapters: ChapterTiming[] = [];
  for (const c of [...ready].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))) {
    if (c.at === null) {
      chapters.push({ chapter: c.chapter, readyMs: null, writeMs: c.writeMs });
      continue;
    }
    const from = Math.max(prev, started);
    chapters.push({ chapter: c.chapter, readyMs: Math.max(0, c.at - from - waited(from, c.at, pauses)), writeMs: c.writeMs });
    prev = Math.max(prev, c.at);
  }
  chapters.sort((a, b) => a.chapter - b.chapter);
  return {
    status: finished ? "done" : "running",
    queueMs: requested ? Math.max(0, started - requested) : null,
    workMs: Math.max(0, end - started - waiting),
    waitingForDataMs: waiting,
    startedAt: input.startedAt,
    finishedAt: finished ? new Date(finished).toISOString() : null,
    chapters,
  };
}

/** "1 h 17 min", "14 min", "45 s". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
