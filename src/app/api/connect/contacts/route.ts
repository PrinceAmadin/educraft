import { NextRequest, NextResponse } from "next/server";
import { connectFailed, connectViewer, noStore } from "@/lib/connect/route-helpers";
import { listContacts } from "@/lib/services/connect";

export const dynamic = "force-dynamic";

/** GET ?q=: the people the viewer may message, by name. */
export async function GET(req: NextRequest) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    return NextResponse.json({ contacts: await listContacts(v.viewer, new URL(req.url).searchParams.get("q") ?? "") }, noStore);
  } catch (error) {
    return connectFailed("GET /api/connect/contacts", error);
  }
}
