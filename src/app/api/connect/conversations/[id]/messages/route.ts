import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { MAX_BODY, MAX_FILES_PER_MESSAGE } from "@/lib/chat/rules";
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
  // Photos, videos, documents and voice notes (1.11): uploaded first, checked again by sendMessage.
  attachments: z
    .array(z.object({ pathname: z.string().trim().min(10).max(300), ticket: z.string().trim().min(10).max(100), fileName: z.string().trim().min(1).max(200) }))
    .max(MAX_FILES_PER_MESSAGE, `Send up to ${MAX_FILES_PER_MESSAGE} files at a time.`)
    .default([]),
  voiceDurationSec: z.number().nullish(),
});

export async function POST(req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Write a message first.");
  try {
    const item = await sendMessage(v.viewer, params.id, parsed.data);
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
