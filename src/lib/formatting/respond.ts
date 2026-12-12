/** HQ's formatted copy as an HTTP download, shared by the admin and worker routes. Built on demand; nothing is stored. */

import { NextResponse } from "next/server";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { contentDisposition } from "@/lib/files/policy";
import { FormattingRunError, formattedCopy } from "./run";

export async function formattedDownload(projectDbId: string): Promise<NextResponse> {
  try {
    const { buffer, fileName } = await formattedCopy(projectDbId);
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
    if (error instanceof FormattingRunError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
