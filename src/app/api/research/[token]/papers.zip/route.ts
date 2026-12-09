import { NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { contentDisposition } from "@/lib/files/policy";
import { loadSupervisorReferencesForDoc, recordSupervisorPdfDownload } from "@/lib/services/supervisor-package";
import { buildPapersZip, zipResponse } from "@/lib/services/research-zip";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET: every open-access paper of the public supervisor package, and the
 * reference list, in one zip. The token is the credential; no login. Only
 * KEPT references with a stored PDF go in (paywalled ones never do).
 */
export async function GET(_req: Request, { params }: { params: { token: string } }) {
  const pkg = await loadSupervisorReferencesForDoc(params.token);
  if (!pkg) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const built = await buildPapersZip({ projectCode: pkg.projectCode, references: pkg.references, style: pkg.referencingStyle });
    if (!built) return NextResponse.json({ error: "These papers are no longer available." }, { status: 404 });
    // One zip counts as one download on the staff view; never block the response on it.
    waitUntil(recordSupervisorPdfDownload(params.token));
    return zipResponse(built, contentDisposition);
  } catch (error) {
    console.error("[supervisor papers zip]", error);
    return NextResponse.json({ error: "The download failed. Try again in a minute." }, { status: 502 });
  }
}
