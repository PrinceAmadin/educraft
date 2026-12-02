/**
 * A written paper as an HTTP download, shared by the admin and worker routes. Built on demand from
 * the stored text, exactly as a report is; nothing is stored.
 */

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { AssemblyError } from "@/lib/assembly/errors";
import { PaperRunError, buildPaperDocx, paperFileName, paperRunFor } from "./paper-run";
import type { PaperPlan } from "./paper-rules";

export async function paperDownload(projectDbId: string, paper: number): Promise<NextResponse> {
  try {
    const run = await paperRunFor(projectDbId, paper);
    const { buffer } = await buildPaperDocx(run);
    const project = await db.project.findUniqueOrThrow({ where: { id: projectDbId }, select: { projectId: true } });
    const title = (run.plan as Partial<PaperPlan> | null)?.title ?? null;
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": DOCX_TYPE,
        "Content-Disposition": contentDisposition(paperFileName(project.projectId, paper, title)),
        "Content-Length": String(buffer.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PaperRunError || error instanceof AssemblyError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

/** "2" from the route, as a paper number, or null. */
export function paperNumberParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : null;
}
