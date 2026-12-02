import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { runPaperSlice, verifyPaperToken } from "@/lib/publication/paper-run";

export const maxDuration = 300;

/** Internal: the next slice of a paper run, asked for by the slice before it (HMAC, no session). */
export async function POST(req: NextRequest) {
  const invokedAt = Date.now();
  let body: { runId?: unknown; hop?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  const runId = typeof body.runId === "string" ? body.runId : "";
  if (!runId || !verifyPaperToken(runId, req.headers.get("x-paper-token"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const hop = typeof body.hop === "number" && body.hop >= 2 ? Math.floor(body.hop) : 2;
  waitUntil(runPaperSlice(runId, { invokedAt, hop }).catch((error) => console.error("[POST /api/internal/papers/step]", runId, error)));
  return NextResponse.json({ accepted: true }, { status: 202 });
}
