import { NextRequest } from "next/server";
import { requireWorker } from "@/lib/api";
import { draftDelete, draftGet, draftPut } from "@/lib/documents/draft-route";

export const dynamic = "force-dynamic";

type Params = { params: { id: string; fileId: string } };
const TAG = "/api/worker/projects/[id]/files/[fileId]/draft";

/** GET: what may be edited and the caller's draft (?file=1: the draft itself). PUT { upload, baseVersionId }: keep a draft. DELETE: throw it away. */
export async function GET(req: NextRequest, { params }: Params) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const who = { side: "WORKER" as const, userId: guard.userId, workerId: guard.workerId };
  return draftGet(req, who, params.id, params.fileId, TAG);
}

export async function PUT(req: NextRequest, { params }: Params) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const who = { side: "WORKER" as const, userId: guard.userId, workerId: guard.workerId };
  return draftPut(req, who, params.id, params.fileId, TAG);
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const who = { side: "WORKER" as const, userId: guard.userId, workerId: guard.workerId };
  return draftDelete(who, params.id, params.fileId, TAG);
}
