import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { connectFailed, connectViewer } from "@/lib/connect/route-helpers";
import { forwardMessage } from "@/lib/services/connect";

/** POST { messageId, to: [conversationId] }: forward a message into up to five chats. */
export async function POST(req: NextRequest) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const parsed = z.object({ messageId: z.string().min(1).max(60), to: z.array(z.string().min(1).max(60)).min(1).max(5) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Pick up to five chats.");
  try {
    return NextResponse.json({ sent: await forwardMessage(v.viewer, parsed.data.messageId, parsed.data.to) });
  } catch (error) {
    return connectFailed("POST /api/connect/forward", error);
  }
}
