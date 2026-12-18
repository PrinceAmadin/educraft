import { NextRequest } from "next/server";
import { requireWorker } from "@/lib/api";
import { rangeGet, rangePost } from "@/lib/documents/range-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** The chapter-range editor for the assigned specialist, while they may send chapters. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  return rangeGet(req, { side: "WORKER", userId: guard.userId, workerId: guard.workerId }, params.id, "GET /api/worker/projects/[id]/documents/range");
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  return rangePost(req, { side: "WORKER", userId: guard.userId, workerId: guard.workerId }, params.id, "POST /api/worker/projects/[id]/documents/range");
}
