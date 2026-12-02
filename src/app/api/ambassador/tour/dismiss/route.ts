import { NextResponse } from "next/server";
import { requireAmbassador, serverError } from "@/lib/api";
import { dismissTour } from "@/lib/services/ambassador-tour";

/** "Watch later" on the tour pop-up. The ambassador comes from the session, never the body. */
export async function POST() {
  const guard = await requireAmbassador();
  if (!guard.ok) return guard.response;
  try {
    await dismissTour(guard.ambassadorId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return serverError("POST /api/ambassador/tour/dismiss", error);
  }
}
