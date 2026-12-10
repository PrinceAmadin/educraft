import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { BalanceHoldError, deliverWithoutBalance } from "@/lib/services/balance-hold";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ reason: z.string().trim().min(3).max(500) });

/**
 * POST { reason }: the CEO or COO delivers a project waiting for its balance
 * before the client pays (src/lib/balance-hold.ts). The balance stays owed.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "deliver-without-balance", 10);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Say why, in a few words");
  try {
    return NextResponse.json(await deliverWithoutBalance(params.id, guard.session, parsed.data.reason));
  } catch (error) {
    if (error instanceof BalanceHoldError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/deliver-without-balance", error);
  }
}
