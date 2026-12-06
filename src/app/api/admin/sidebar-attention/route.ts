import { NextResponse } from "next/server";
import { requireAdmin, serverError } from "@/lib/api";
import { getSidebarAttention } from "@/lib/services/sidebar-attention";

export const dynamic = "force-dynamic";

/** GET — the signed-in executive's "needs attention" counts, keyed by sidebar href. */
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  try {
    const counts = await getSidebarAttention(guard.session.role);
    return NextResponse.json({ counts }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/sidebar-attention", error);
  }
}
