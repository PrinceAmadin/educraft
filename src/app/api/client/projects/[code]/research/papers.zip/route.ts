import { NextRequest, NextResponse } from "next/server";
import { requireClientOrPreview, serverError } from "@/lib/api";
import { contentDisposition } from "@/lib/files/policy";
import { clientReferenceList } from "@/lib/services/client-research";
import { buildPapersZip, zipResponse } from "@/lib/services/research-zip";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** GET: every free PDF of the shared research, and the reference list, in one zip. */
export async function GET(_req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClientOrPreview(params.code);
  if (!guard.ok) return guard.response;

  try {
    const list = await clientReferenceList(guard.scope, params.code);
    if (!list) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const built = await buildPapersZip({ projectCode: list.projectCode, references: list.references, style: list.style });
    if (!built) return NextResponse.json({ error: "These papers are no longer available. Message us." }, { status: 404 });
    return zipResponse(built, contentDisposition);
  } catch (error) {
    return serverError("GET /api/client/projects/[code]/research/papers.zip", error);
  }
}
