import { NextResponse } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { getCreditBalance } from "@/lib/services/ai-usage";

/**
 * The Claude credit EduCraft has left, for the worker topbar (12 Dec 2026, founder: specialists see what is
 * left, as the founder and the CFO do). Only the remaining figure and its level leave: not what was loaded,
 * what was spent, the rate or when the balance was set.
 */
export async function GET() {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const b = await getCreditBalance();
    if (!b.configured) return NextResponse.json({ configured: false });
    return NextResponse.json({ configured: true, remainingUsd: b.remainingUsd, remainingNaira: b.remainingNaira, level: b.level });
  } catch (error) {
    return serverError("GET /api/worker/ai-balance", error);
  }
}
