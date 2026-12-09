import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { runEntSlice, verifyEntToken } from "@/lib/ent/ent-run";

export const maxDuration = 300;

/** Internal: the next slice of an ENT report run, asked for by the slice before it (HMAC, no session). */
export async function POST(req: NextRequest) {
  const invokedAt = Date.now();
  let body: { runId?: unknown; hop?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  const runId = typeof body.runId === "string" ? body.runId : "";
  if (!runId || !verifyEntToken(runId, req.headers.get("x-ent-token"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const hop = typeof body.hop === "number" && body.hop >= 2 ? Math.floor(body.hop) : 2;
  waitUntil(runEntSlice(runId, { invokedAt, hop }).catch((error) => console.error("[POST /api/internal/ent/step]", runId, error)));
  return NextResponse.json({ accepted: true }, { status: 202 });
}
