import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { ExpressRefundError, refundExpressFee } from "@/lib/services/express";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ note: z.string().trim().min(3).max(500) }).strict();

/**
 * Give the client the express fee back after a missed express date
 * (8 Dec 2026). Founder + CFO only: money leaves EduCraft.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["CO_CEO_CFO"]);
  if (!guard.ok) return guard.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return badRequest("Say why the fee is being given back");
  try {
    const limited = await rateLimited(guard.session.userId, "express-refund", 10);
    if (limited) return limited;
    const result = await refundExpressFee(params.id, { userId: guard.session.userId, role: guard.session.role }, parsed.data.note);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof ExpressRefundError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/finance/projects/[id]/express-refund", error);
  }
}
