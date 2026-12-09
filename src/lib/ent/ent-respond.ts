/**
 * A written ENT report as an HTTP download, shared by the admin and worker routes. Built on demand
 * from the stored text and model, exactly as a report is; nothing is stored.
 */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { AssemblyError } from "@/lib/assembly/errors";
import { EntRunError, buildEntDocx, entBriefOf, entFileName, entRunFor } from "./ent-run";

export async function entDownload(projectDbId: string): Promise<NextResponse> {
  try {
    const run = await entRunFor(projectDbId);
    const { buffer } = await buildEntDocx(run);
    const project = await db.project.findUniqueOrThrow({ where: { id: projectDbId }, select: { projectId: true } });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": DOCX_TYPE,
        "Content-Disposition": contentDisposition(entFileName(project.projectId, entBriefOf(run))),
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof EntRunError || error instanceof AssemblyError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}
