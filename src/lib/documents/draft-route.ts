import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { fileDownloadResponse } from "@/lib/files/download";
import { fileActionError } from "@/lib/files/route-errors";
import { uploadedFileSchema } from "@/lib/validations/deliverables";
import { discardDraft, draftFile, editTarget, saveDraft, type EditorSide } from "@/lib/services/document-drafts";

/** The draft routes, the same for admins and workers once the caller is known (see the two route files). */
const saveSchema = z.object({ upload: uploadedFileSchema, baseVersionId: z.string().trim().min(5).max(40) });

export async function draftGet(req: NextRequest, who: EditorSide, code: string, fileId: string, tag: string) {
  try {
    if (req.nextUrl.searchParams.get("file") === "1") {
      const file = await draftFile(who, code, fileId);
      return file ? fileDownloadResponse(file, { allowLinks: false }) : NextResponse.json({ error: "There is no draft of this document." }, { status: 404 });
    }
    const target = await editTarget(who, code, fileId);
    return target ? NextResponse.json(target) : NextResponse.json({ error: "File not found" }, { status: 404 });
  } catch (error) {
    return fileActionError(tag, error);
  }
}

export async function draftPut(req: NextRequest, who: EditorSide, code: string, fileId: string, tag: string) {
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Nothing to save.");
  try {
    return NextResponse.json(await saveDraft(who, code, fileId, parsed.data));
  } catch (error) {
    return fileActionError(tag, error);
  }
}

export async function draftDelete(who: EditorSide, code: string, fileId: string, tag: string) {
  try {
    const target = await editTarget(who, code, fileId);
    if (!target?.deliverable.id) return NextResponse.json({ error: "File not found" }, { status: 404 });
    await discardDraft(who.userId, target.deliverable.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return fileActionError(tag, error);
  }
}
