import { finishWithinBudget, pendingResponse } from "@/lib/within-budget";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { getModeCard } from "@/lib/services/research-mode";
import { modeErrorResponse } from "@/lib/services/research-mode-errors";
import { vetBriefCases } from "@/lib/research/source-stage-actions";

export const dynamic = "force-dynamic";
// Each point: its pages read (8 s at most) and one Claude call, three points at a time.
export const maxDuration = 300;

const bodySchema = z.object({ all: z.boolean().optional() });

/**
 * POST: HQ checks the cases a search found (case-vetting.ts) and ticks the ones that support their point,
 * each with a plain reason. `all` checks every found case again. Founder and COO only; 403 MODE_LOCKED
 * while the card is approved. Answers the card.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;
  try {
    const within = await finishWithinBudget(vetBriefCases(params.id, guard.actor, { all: body.data.all }), "case vetting");
    const { card } = await getModeCard(params.id);
    if (!within.finished) return pendingResponse("Still checking the cases. The ticks show on the card when the check finishes.", { card });
    return NextResponse.json(card, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return modeErrorResponse("POST /api/admin/projects/[id]/mode/sources/vet", error);
  }
}
