import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { noteSchedulerTick, tickCaller, tickOrchestrator } from "@/lib/generation/orchestrator";
import { reconcileSubOrders } from "@/lib/services/presentation/slides-order";
import { settleMissedPayOnce } from "@/lib/services/publication/settle-pay-once";
import { resumeQuietArmRuns } from "@/lib/arm-resume";
import { advanceCompanyCollections } from "@/lib/services/company-collection";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A tick may draft a data request or fetch a dataset inline; both are well inside this.
export const maxDuration = 300;

/**
 * POST: one tick of the chapter orchestrator (Phase D9). Called every 30
 * seconds by the scheduler (a Supabase job, with `Authorization: Bearer
 * ORCHESTRATOR_TICK_SECRET`) and by HQ's own routes straight after Start, a
 * verified data request or a retry (signed with AUTH_SECRET). There is no
 * session here: the request proves itself.
 *
 * It answers 202 at once and works after the response, so the scheduler is
 * never kept waiting. `?wait=1` runs the tick before answering and returns
 * its report (for tests and for checking by hand).
 */
export async function POST(req: NextRequest) {
  const caller = tickCaller(req.headers);
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Start is refused, and a live report says so, when the scheduler has stopped calling.
  if (caller === "scheduler") {
    waitUntil(noteSchedulerTick());
    // Defence slides added to a report: once paid, to the report's own specialist, whatever path the money took.
    waitUntil(reconcileSubOrders().catch((error) => console.error("[slides] reconcile failed", error)));
    // Orders paid once, when they are ready: delivered even if the call that followed the payment was lost.
    waitUntil(settleMissedPayOnce().catch((error) => console.error("[papers] settle failed", error)));
    // Papers, ENT reports and decks whose own hand-over was lost carry on without anyone opening their tab.
    // Company figures being read out of audited accounts (Mode 5 studies of listed companies).
    waitUntil(advanceCompanyCollections().catch((error) => console.error("[company-data] tick failed", error)));
    waitUntil(resumeQuietArmRuns().catch((error) => console.error("[resume] failed", error)));
  }

  const body = (await req.json().catch(() => null)) as { depth?: unknown; only?: unknown } | null;
  // The scheduler's tick is the first function of its chain; a tick fired by one of our routes is the second.
  const depth = typeof body?.depth === "number" && Number.isFinite(body.depth) ? body.depth : 1;
  const only = typeof body?.only === "string" && body.only.length > 0 && body.only.length < 60 ? body.only : undefined;

  if (new URL(req.url).searchParams.get("wait") === "1") {
    try {
      return NextResponse.json({ ok: true, report: await tickOrchestrator({ depth, only }) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("[orchestrator] tick failed", error);
      return NextResponse.json({ error: "The tick failed" }, { status: 500 });
    }
  }

  waitUntil(tickOrchestrator({ depth, only }).catch((error) => console.error("[orchestrator] tick failed", error)));
  return NextResponse.json({ accepted: true }, { status: 202 });
}
