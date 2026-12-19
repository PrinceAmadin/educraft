import { NextResponse } from "next/server";
import { connectFailed, connectViewer, noStore } from "@/lib/connect/route-helpers";
import { listChats } from "@/lib/services/connect";

export const dynamic = "force-dynamic";

/** The top bar's count: unread messages in chats that are neither muted nor archived. */
export async function GET() {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    const chats = await listChats(v.viewer);
    return NextResponse.json({ unread: chats.filter((c) => !c.muted && !c.archived).reduce((n, c) => n + c.unread, 0) }, noStore);
  } catch (error) {
    return connectFailed("GET /api/connect/unread", error);
  }
}
