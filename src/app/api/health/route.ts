import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { backgroundTasksInFlight } from "@/lib/background";
import { deployEnv, onVercel, requestBudgetMs, sliceBudgetMs } from "@/lib/host";
import { currentRunner, schedulerSeenSetting } from "@/lib/generation/orchestrator-view";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET: is this deployment up and can it reach the database? For checking a
 * host (Vercel or Hostinger) during and after the move. Says nothing about
 * any record, person or credential: the host, the environment name, the
 * time budgets, a database round trip, and when the orchestrator's scheduler
 * last called this deployment.
 */
export async function GET() {
  const started = Date.now();
  let dbOk = false;
  let dbMs: number | null = null;
  let schedulerSeenAt: string | null = null;
  try {
    await db.$queryRaw`SELECT 1`;
    dbOk = true;
    dbMs = Date.now() - started;
    const seen = await db.setting.findUnique({ where: { key: schedulerSeenSetting(currentRunner()) }, select: { value: true } });
    schedulerSeenAt = seen?.value ?? null;
  } catch (error) {
    console.error("[health] database check failed", error instanceof Error ? error.message : error);
  }
  return NextResponse.json(
    {
      ok: dbOk,
      host: onVercel() ? "vercel" : "node",
      env: deployEnv(),
      runner: currentRunner(),
      build: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? process.env.BUILD_ID ?? null,
      node: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      requestBudgetMs: requestBudgetMs(),
      sliceBudgetMs: sliceBudgetMs(),
      backgroundTasks: backgroundTasksInFlight(),
      db: { ok: dbOk, ms: dbMs },
      schedulerSeenAt,
    },
    { status: dbOk ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
