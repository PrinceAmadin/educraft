import { NextResponse } from "next/server";
import { safeHref } from "@/lib/safe-href";
import { contentDisposition } from "@/lib/files/policy";
import { readFile, readFileBytes, StorageNotConfigured } from "@/lib/files/storage";
import { PDF_TEXT, requestedFormat } from "@/lib/documents/download-formats";
import { pdfDownloadResponse } from "@/lib/files/pdf-copies";
import { MAX_CONVERT_BYTES } from "@/lib/files/pdf-converter";
import type { DownloadableFile } from "@/lib/services/file-access";

/**
 * Streams a private file to someone already allowed to have it. Headers keep
 * it out of every cache, force a download, and stop the browser from running
 * anything in it (nosniff + a sandboxing CSP) even if it were opened inline.
 *
 * Older files that are only a link (pasted by a worker, or a public intake
 * upload) are redirected to, for staff only.
 */
export async function fileDownloadResponse(
  file: DownloadableFile,
  opts: { downloadAs?: string; allowLinks: boolean }
): Promise<Response> {
  if (file.storage !== "PRIVATE_BLOB" || !file.blobPathname) {
    const href = opts.allowLinks ? safeHref(file.fileUrl) : null;
    if (!href) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.redirect(href, 302);
  }

  try {
    const stored = await readFile(file.blobPathname);
    if (!stored) return NextResponse.json({ error: "This file is missing. Tell EduCraft." }, { status: 404 });
    return new Response(stored.stream, {
      headers: {
        "Content-Type": file.fileType || "application/octet-stream",
        "Content-Length": String(stored.size),
        "Content-Disposition": contentDisposition(opts.downloadAs ?? file.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    if (error instanceof StorageNotConfigured) {
      console.error("[download] private file store is not configured:", error.message);
      return NextResponse.json({ error: "Downloads aren't available right now. Try again later." }, { status: 503 });
    }
    console.error("[download]", error);
    return NextResponse.json({ error: "The download failed. Try again." }, { status: 500 });
  }
}

/**
 * The download routes' one entry point since the format picker (18 Dec 2026): ?format=pdf gives the
 * PDF copy of an APPROVED file (409 for any other file), anything else the file as stored.
 */
export async function fileDownloadInFormat(
  req: Request,
  file: DownloadableFile,
  opts: { downloadAs?: string; allowLinks: boolean; userId: string },
): Promise<Response> {
  if (requestedFormat(new URL(req.url).searchParams) !== "pdf") return fileDownloadResponse(file, opts);
  if (!file.approved || !file.projectId) return NextResponse.json({ error: PDF_TEXT.notApproved, code: "PDF_NOT_APPROVED" }, { status: 409 });
  if (file.storage !== "PRIVATE_BLOB" || !file.blobPathname) return NextResponse.json({ error: PDF_TEXT.notConvertible, code: "PDF_NOT_OFFERED" }, { status: 409 });
  try {
    const bytes = await readFileBytes(file.blobPathname, MAX_CONVERT_BYTES);
    if (!bytes) return NextResponse.json({ error: "This file is missing. Tell EduCraft." }, { status: 404 });
    return await pdfDownloadResponse({
      projectId: file.projectId,
      bytes,
      downloadAs: opts.downloadAs ?? file.fileName,
      sourceName: file.fileName,
      sourceFileId: file.id,
      userId: opts.userId,
    });
  } catch (error) {
    if (error instanceof StorageNotConfigured) {
      return NextResponse.json({ error: "Downloads aren't available right now. Try again later." }, { status: 503 });
    }
    console.error("[download] pdf", error);
    return NextResponse.json({ error: PDF_TEXT.unavailable }, { status: 503 });
  }
}
