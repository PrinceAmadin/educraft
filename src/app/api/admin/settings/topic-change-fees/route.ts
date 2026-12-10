import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { MAX_FEE_PERCENT } from "@/lib/topic-change/rules";
import { TopicChangeError, getTopicChangeFees, saveTopicChangeFees } from "@/lib/services/topic-change";

export const dynamic = "force-dynamic";

/** GET: the topic change fee table. The CEO only (a pricing decision). */
export async function GET() {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  return NextResponse.json(await getTopicChangeFees(), { headers: { "Cache-Control": "no-store" } });
}

const percent = z.number().gt(0).max(MAX_FEE_PERCENT);
const schema = z.object({
  freeRefinements: z.number().int().min(0).max(5),
  expandSmallPercent: percent.nullable(),
  expandLargePercent: percent.nullable(),
  restart: z.array(z.object({ afterChapters: z.number().int().min(1).max(12), percent })).min(1).max(12),
});

export async function PUT(req: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "topic-change-fees", 20, 60_000);
  if (limited) return limited;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    return NextResponse.json({ fees: await saveTopicChangeFees(parsed.data, guard.session.userId), isDefault: false });
  } catch (error) {
    if (error instanceof TopicChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("PUT /api/admin/settings/topic-change-fees", error);
  }
}
