import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { JournalError, addJournal, listJournals } from "@/lib/services/publication/journals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: every journal with its rules. Founder and COO. */
export async function GET() {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ journals: await listJournals() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/journals", error);
  }
}

const url = z.string().trim().max(500).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Paste the whole link, starting with https://");
const bodySchema = z.object({ name: z.string().trim().min(3, "Type the journal's full name").max(200), publisher: z.string().trim().max(200).optional().nullable(), guideUrl: url.optional().nullable() });

/** POST { name, publisher?, guideUrl? }: adds a journal, with no rules yet. */
export async function POST(req: NextRequest) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Type the journal's name");
  try {
    return NextResponse.json({ id: await addJournal({ ...parsed.data, actorId: guard.session.userId }) }, { status: 201 });
  } catch (error) {
    if (error instanceof JournalError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/journals", error);
  }
}
