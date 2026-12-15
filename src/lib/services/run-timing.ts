/** How long a plan and a part usually take, from HQ's own finished calls (`lib/generation/run-progress.ts`). */

import { db } from "@/lib/db";
import { DEFAULT_STEP_TIMES, type StepTimes } from "@/lib/generation/run-progress";

const CACHE_MS = 10 * 60_000;
const ENOUGH = 5;
const cache = new Map<string, { at: number; times: StepTimes }>();

function median(list: number[]): number {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export async function usualStepTimes(subsystem: string, isPlan: (step: string) => boolean, fallback: StepTimes = DEFAULT_STEP_TIMES): Promise<StepTimes> {
  const hit = cache.get(subsystem);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.times;
  const rows = await db.aiUsageLog.findMany({
    where: { subsystem, status: "success", durationMs: { gt: 2_000 } },
    orderBy: { createdAt: "desc" },
    take: 80,
    select: { step: true, durationMs: true },
  });
  const plans = rows.filter((r) => isPlan(r.step)).map((r) => r.durationMs);
  const parts = rows.filter((r) => /_part\d/.test(r.step)).map((r) => r.durationMs);
  const times = { planMs: plans.length >= ENOUGH ? median(plans) : fallback.planMs, partMs: parts.length >= ENOUGH ? median(parts) : fallback.partMs };
  cache.set(subsystem, { at: Date.now(), times });
  return times;
}
