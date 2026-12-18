import { NextRequest, NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { JournalError, startJournalCheck } from "@/lib/services/publication/journals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST: HQ checks every rule against the whole guide (Opus 5.5) and looks the journal up in Scopus, in the background. Spends credits. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "journal-check", 20, 60 * 60 * 1000);
  if (limited) return limited;
  try {
    const me = await db.user.findUnique({ where: { id: guard.session.userId }, select: { displayName: true, email: true } });
    const started = await startJournalCheck(params.id, me?.displayName || me?.email || "staff");
    return NextResponse.json({ started, message: started ? "HQ is checking it now. The page updates by itself." : "HQ is already checking this journal." });
  } catch (error) {
    if (error instanceof JournalError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/journals/[id]/check", error);
  }
}
