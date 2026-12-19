import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { connectFailed, connectViewer, noStore } from "@/lib/connect/route-helpers";
import { createGroup, listChats, openDirect } from "@/lib/services/connect";
import { rateLimited } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** The viewer's chat list (direct chats, groups, channels). */
export async function GET() {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    return NextResponse.json({ chats: await listChats(v.viewer) }, noStore);
  } catch (error) {
    return connectFailed("GET /api/connect/chats", error);
  }
}

const schema = z.union([
  z.object({ direct: z.string().min(1).max(60) }),
  z.object({ group: z.object({ title: z.string().max(200), memberIds: z.array(z.string().max(60)).max(300), channel: z.boolean().optional(), description: z.string().max(1000).optional() }) }),
]);

/** POST { direct: userId } opens (or reopens) a direct chat; POST { group: {...} } makes a group or channel. */
export async function POST(req: NextRequest) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const limited = await rateLimited(v.viewer.userId, "connect-new-chat", 60, 60 * 60 * 1000);
  if (limited) return limited;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("That chat can't be made.");
  try {
    const conv = "direct" in parsed.data ? await openDirect(v.viewer, parsed.data.direct) : await createGroup(v.viewer, parsed.data.group);
    return NextResponse.json(conv, { status: 201 });
  } catch (error) {
    return connectFailed("POST /api/connect/chats", error);
  }
}
