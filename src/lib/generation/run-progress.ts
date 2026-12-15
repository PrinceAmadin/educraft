/**
 * How far a writing run has got and about how long is left (papers, business reports, slides). Pure: the
 * server sends the facts (`RunTiming`), the browser works out the figure every second. Progress comes from
 * finished steps, moves with time inside a step, never goes back, and holds at 95% until the work is ready.
 */

export interface StepTimes {
  /** A usual plan (or a business report's figures), and a usual part, in milliseconds. */
  planMs: number;
  partMs: number;
}

/** Measured on the first real papers; used until HQ has five finished steps of its own to go by. */
export const DEFAULT_STEP_TIMES: StepTimes = { planMs: 55_000, partMs: 35_000 };

export interface RunTiming {
  phase: "WAITING" | "PLAN" | "PARTS";
  /** Server times, with the server's own clock, so a phone with a wrong clock still counts right. */
  startedAt: string;
  stepStartedAt: string;
  serverNow: string;
  /** Words planned for each part; empty until the plan is made. */
  parts: number[];
  partCursor: number;
  /** 1 the first time; 2 when a plan was sent back or a part is tried again. */
  attempt: number;
  times: StepTimes;
  /** True when a plan comes before the parts; false when the run is its parts alone (the stages of a slide deck). */
  planFirst: boolean;
}

export interface RunProgressView {
  percent: number;
  elapsedMs: number;
  /** About how long is left; null once it has run well past the usual time. */
  leftMs: number | null;
}

export const HOLD_AT = 95;
const START = 2;
const PLAN_SHARE = 0.3;
/** Before the plan exists, a paper is taken as this many parts. */
const USUAL_PARTS = 3;

/** 0 to 1 inside one step: steady up to the usual time, then ever slower, and never finished by time alone. */
function inside(elapsed: number, usual: number): number {
  const x = Math.max(0, elapsed) / Math.max(1_000, usual);
  return x <= 1 ? 0.85 * x : 0.85 + 0.13 * (1 - Math.exp(1 - x));
}

/** A second attempt starts where the first could at most have reached, so the bar never goes back. */
function withAttempts(fraction: number, attempt: number): number {
  let floor = 0;
  for (let i = 1; i < attempt; i++) floor += (1 - floor) * 0.98;
  return floor + (1 - floor) * fraction;
}

export function runProgress(t: RunTiming, nowMs: number): RunProgressView {
  const started = Date.parse(t.startedAt);
  const elapsedMs = Math.max(0, nowMs - started);
  const inStep = Math.max(0, nowMs - Math.max(started, Date.parse(t.stepStartedAt)));
  const usualParts = t.parts.length || USUAL_PARTS;
  const words = t.parts.length ? t.parts : Array.from({ length: usualParts }, () => 1);
  const total = words.reduce((a, b) => a + b, 0) || 1;
  const partMs = words.map((w) => (w / total) * usualParts * t.times.partMs);
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

  const left = (usual: number) => Math.max(5_000, usual - inStep);
  const planShare = t.planFirst ? PLAN_SHARE : 0;
  let done: number;
  let leftMs: number;
  if (t.phase === "PARTS") {
    const i = Math.min(t.partCursor, words.length - 1);
    const before = sum(words.slice(0, i)) / total;
    done = planShare + (1 - planShare) * (before + (words[i] / total) * withAttempts(inside(inStep, partMs[i]), t.attempt));
    leftMs = left(partMs[i]) + sum(partMs.slice(i + 1));
  } else {
    const step = t.phase === "WAITING" ? 0 : withAttempts(inside(inStep, t.times.planMs), t.attempt);
    done = planShare * step;
    leftMs = left(t.times.planMs) + sum(partMs);
  }
  const usualAll = (t.planFirst ? t.times.planMs : 0) + sum(partMs);
  return {
    percent: Math.min(HOLD_AT, Math.round(START + done * (HOLD_AT - START))),
    elapsedMs,
    leftMs: elapsedMs > usualAll * Math.max(2, t.attempt + 1) ? null : leftMs,
  };
}

/** "45 s", "2 min 10 s". */
export function runDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 60)} min`;
}

/** An estimate, said as one: "less than a minute", "about 3 minutes". */
export function leftInWords(ms: number): string {
  if (ms < 50_000) return "less than a minute left";
  const m = Math.max(1, Math.round(ms / 60_000));
  return `about ${m} minute${m === 1 ? "" : "s"} left`;
}
