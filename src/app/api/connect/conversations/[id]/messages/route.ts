import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { MAX_BODY } from "@/lib/chat/rules";
import { connectFailed, connectViewer, noStore } from "@/lib/connect/route-helpers";
import { announceTyping, getChat, sendMessage } from "@/lib/services/connect";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

/** GET ?since=<version>&read=1: the messages; 204 when nothing changed. Same contract as the project chats (ChatView). */
export async function GET(req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    const url = new URL(req.url);
    const state = await getChat(v.viewer, params.id, { markRead: url.searchParams.get("read") === "1", since: url.searchParams.get("since") });
    if (!state) return new NextResponse(null, { status: 204, headers: noStore.headers });
    return NextResponse.json(state, noStore);
  } catch (error) {
    return connectFailed("GET /api/connect/conversations/[id]/messages", error);
  }
}

const schema = z.object({
  body: z.string().max(MAX_BODY, `Keep messages under ${MAX_BODY} characters.`).default(""),
  replyToId: z.string().max(60).nullish(),
  // Files and voice notes in Connect chats come with item 1.11; until then the screen does not offer them.
  attachments: z.array(z.unknown()).max(0, "Files can't be sent in this chat yet.").default([]),
  voiceDurationSec: z.null().optional(),
});

export async function POST(req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Write a message first.");
  try {
    const item = await sendMessage(v.viewer, params.id, { body: parsed.data.body, replyToId: parsed.data.replyToId });
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return connectFailed("POST /api/connect/conversations/[id]/messages", error);
  }
}

/** PUT: "I'm typing" (Connect 1.8); the other members hear it. At most every 3 s from the screen. */
export async function PUT(_req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    await announceTyping(v.viewer, params.id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return connectFailed("PUT /api/connect/conversations/[id]/messages", error);
  }
}
