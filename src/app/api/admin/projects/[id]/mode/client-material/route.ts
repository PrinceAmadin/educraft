import { NextRequest, NextResponse } from "next/server";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { getModeCard } from "@/lib/services/research-mode";
import { modeErrorResponse } from "@/lib/services/research-mode-errors";
import { confirmClientMaterial, readClientMaterial } from "@/lib/services/client-material";
import { clientMaterialActionSchema } from "@/lib/validations/source-stage";

export const dynamic = "force-dynamic";
// "read" answers at once and reads the files in the background (waitUntil): up to ten Claude calls, three at a time.
export const maxDuration = 300;

/**
 * POST { action }: the client's own material on the mode card. Founder and COO only.
 *  - read: read every file the client sent with the order (again, if read before);
 *    the card polls until the reading lands, then it waits for a confirmation
 *  - confirm { use? }: keep or set aside each file, and confirm: only then does
 *    anything read reach the aim, the objectives or the chapter titles
 * The answer is the card as it stands now. 403 MODE_LOCKED while the card is
 * approved or once chapters exist.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, clientMaterialActionSchema);
  if (!body.ok) return body.response;
  try {
    if (body.data.action === "read") await readClientMaterial(params.id, guard.actor);
    else await confirmClientMaterial(params.id, body.data.use, guard.actor);
    const { card } = await getModeCard(params.id);
    return NextResponse.json(card, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return modeErrorResponse("POST /api/admin/projects/[id]/mode/client-material", error);
  }
}
