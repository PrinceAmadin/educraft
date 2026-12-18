import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { AssemblyError } from "@/lib/assembly/errors";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { RangeEditError } from "@/lib/documents/range-edit";
import { contentDisposition } from "@/lib/files/policy";
import { fileActionError } from "@/lib/files/route-errors";
import { rateLimited } from "@/lib/rate-limit";
import { uploadedFileSchema } from "@/lib/validations/deliverables";
import type { EditorSide } from "@/lib/services/document-drafts";
import { rangeEditTarget, rangeForEditing, saveChapterRange } from "@/lib/services/range-edit";

/** The chapter-range editor's routes, the same for admins and workers once the caller is known. */
const saveSchema = z.object({
  from: z.number().int().min(1).max(40),
  to: z.number().int().min(1).max(40),
  upload: uploadedFileSchema,
  bases: z.record(z.string().regex(/^\d{1,2}$/), z.string().trim().min(5).max(40).nullable()),
  note: z.string().max(2000).nullish(),
});

const intParam = (v: string | null) => (v && /^\d{1,2}$/.test(v) ? Number(v) : NaN);

/** GET ?from=&to=: the range as the editor opens it (the working copy, every chapter's newest file). */
export async function rangeGet(req: NextRequest, who: EditorSide, code: string, tag: string) {
  const from = intParam(req.nextUrl.searchParams.get("from"));
  const to = intParam(req.nextUrl.searchParams.get("to"));
  try {
    const target = await rangeEditTarget(who, code, from, to);
    if (!target) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (target.refusal) return NextResponse.json({ error: target.refusal, code: "EDIT_REFUSED" }, { status: 409 });
    const limited = await rateLimited(who.userId, "range-edit-open", 30);
    if (limited) return limited;
    const { buffer, fileName } = await rangeForEditing(target.project.id, from, to);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": DOCX_TYPE,
        "Content-Disposition": contentDisposition(fileName),
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof RangeEditError || error instanceof AssemblyError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return fileActionError(tag, error);
  }
}

/** POST { from, to, upload, bases, note }: saves each changed chapter as its new version. */
export async function rangePost(req: NextRequest, who: EditorSide, code: string, tag: string) {
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Nothing to save.");
  try {
    const limited = await rateLimited(who.userId, "range-edit-save", 20);
    if (limited) return limited;
    return NextResponse.json(await saveChapterRange(who, code, parsed.data), { status: 201 });
  } catch (error) {
    return fileActionError(tag, error);
  }
}
