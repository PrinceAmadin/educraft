import { NextRequest, NextResponse } from "next/server";
import { requireClientOrPreview } from "@/lib/api";
import { contentDisposition } from "@/lib/files/policy";
import { readReferencePdf } from "@/lib/services/research-files";
import { clientPaper } from "@/lib/services/client-research";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET: one open-access paper from the project's research, streamed from the
 * private Blob store (new-flow) or Google Drive (old-flow fallback) so the
 * client never sees a raw storage URL.
 */
export async function GET(_req: NextRequest, { params }: { params: { code: string; refId: string } }) {
  const guard = await requireClientOrPreview(params.code);
  if (!guard.ok) return guard.response;

  const paper = await clientPaper(guard.scope, params.code, params.refId);
  if (!paper) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const file = await readReferencePdf(paper);
    if (!file) return NextResponse.json({ error: "This paper is no longer available. Message us." }, { status: 404 });
    return new Response(file.stream, {
      headers: {
        "Content-Type": "application/pdf",
        ...(file.size ? { "Content-Length": String(file.size) } : {}),
        "Content-Disposition": contentDisposition(paper.downloadAs),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch (error) {
    console.error("[client paper download]", error);
    return NextResponse.json({ error: "The download failed. Try again in a minute." }, { status: 502 });
  }
}
