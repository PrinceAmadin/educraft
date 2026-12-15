import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { runReadingSlice, verifyReadingToken } from "@/lib/services/corrections/reading";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Internal: the next slice of reading a correction submission, asked for by the slice before it (HMAC, no session). */
export async function POST(req: NextRequest) {
  const invokedAt = Date.now();
  let body: { submissionId?: unknown; hop?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  const id = typeof body.submissionId === "string" ? body.submissionId : "";
  if (!id || !verifyReadingToken(id, req.headers.get("x-corrections-token"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const hop = typeof body.hop === "number" && body.hop >= 2 ? Math.floor(body.hop) : 2;
  waitUntil(runReadingSlice(id, { invokedAt, hop }).catch((error) => console.error("[POST /api/internal/corrections/step]", id, error)));
  return NextResponse.json({ accepted: true }, { status: 202 });
}
