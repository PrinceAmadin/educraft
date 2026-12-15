import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { INDEX_STATUSES, JOURNAL_RULES, type JournalRuleKey } from "@/lib/publication/journal-rules";
import { rateLimited } from "@/lib/rate-limit";
import { GUIDE_MAX_BYTES, JournalError, readGuide, removeJournal, updateJournal } from "@/lib/services/publication/journals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const url = z.string().trim().max(500).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Paste the whole link, starting with https://");
const patchSchema = z.object({
  publisher: z.string().max(200).nullable().optional(),
  guideUrl: url.nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  index: z.object({ status: z.enum(INDEX_STATUSES), on: z.coerce.date().nullable() }).optional(),
  rule: z
    .object({
      key: z.enum(JOURNAL_RULES.map((r) => r.key) as [JournalRuleKey, ...JournalRuleKey[]]),
      value: z.union([z.string().max(2000), z.number(), z.array(z.string().max(100)).max(20), z.null()]),
      confirmed: z.boolean(),
    })
    .optional(),
});

const failed = (where: string, error: unknown) => (error instanceof JournalError ? NextResponse.json({ error: error.message }, { status: error.status }) : serverError(where, error));

/** PATCH: one rule (value and whether it is confirmed), the Scopus status, or the journal's details. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Nothing to change");
  try {
    await updateJournal(params.id, parsed.data, guard.session.userId);
    return NextResponse.json({ saved: true });
  } catch (error) {
    return failed("PATCH /api/admin/journals/[id]", error);
  }
}

/** POST (multipart, field "file"): the journal's guide for authors; Claude proposes its rules. Spends credits. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "journal-guide", 20, 60 * 60 * 1000);
  if (limited) return limited;
  try {
    const file = (await req.formData().catch(() => null))?.get("file");
    if (!file || typeof file === "string") return badRequest("Choose the guide's file.");
    if (file.size > GUIDE_MAX_BYTES) return NextResponse.json({ error: "The file is larger than 8 MB. Save only the guide's own page." }, { status: 413 });
    return NextResponse.json(await readGuide(params.id, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }));
  } catch (error) {
    return failed("POST /api/admin/journals/[id]", error);
  }
}

/** DELETE: takes the journal off the page. Papers already written for it keep their own copy of its rules. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    await removeJournal(params.id);
    return NextResponse.json({ removed: true });
  } catch (error) {
    return failed("DELETE /api/admin/journals/[id]", error);
  }
}
