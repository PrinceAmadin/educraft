import { NextRequest } from "next/server";
import { requireAdminRoles } from "@/lib/api";
import { rangeGet, rangePost } from "@/lib/documents/range-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** The chapter-range editor (founder + COO): GET opens Chapters from..to as one Word file, POST saves the changed chapters. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  return rangeGet(req, { side: "ADMIN", userId: guard.session.userId }, params.id, "GET /api/admin/projects/[id]/documents/range");
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  return rangePost(req, { side: "ADMIN", userId: guard.session.userId }, params.id, "POST /api/admin/projects/[id]/documents/range");
}
