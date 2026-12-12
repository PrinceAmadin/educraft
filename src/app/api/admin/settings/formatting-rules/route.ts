import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { REQUIRED_RULES_KEY, SWITCHABLE_RULES, savedFrom } from "@/lib/formatting/required-rules";

export const dynamic = "force-dynamic";

const schema = z.object({ required: z.array(z.string().max(8)).max(200) });

/** PUT { required }: the rules a Formatting order must pass. The CEO only: it is what the service promises. */
export async function PUT(req: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "formatting-rules", 20, 60_000);
  if (limited) return limited;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send the list of required rules.");
  const known = new Set(SWITCHABLE_RULES.map((r) => r.id));
  const required = new Set(parsed.data.required.filter((id) => known.has(id)));
  try {
    const value = savedFrom(required);
    await db.setting.upsert({ where: { key: REQUIRED_RULES_KEY }, create: { key: REQUIRED_RULES_KEY, value }, update: { value } });
    return NextResponse.json({ required: [...required] });
  } catch (error) {
    return serverError("PUT /api/admin/settings/formatting-rules", error);
  }
}
