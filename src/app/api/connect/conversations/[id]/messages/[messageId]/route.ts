import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { MAX_BODY } from "@/lib/chat/rules";
import { connectFailed, connectViewer } from "@/lib/connect/route-helpers";
import { actOnMessage, type ConnectAction } from "@/lib/services/connect";

type Ctx = { params: { id: string; messageId: string } };

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), body: z.string().max(MAX_BODY) }),
  z.object({ action: z.literal("pin"), pinned: z.boolean() }),
  z.object({ action: z.literal("react"), emoji: z.string().max(16).nullable() }),
  z.object({ action: z.literal("star"), starred: z.boolean() }),
  z.object({ action: z.literal("hide") }),
]);

/** PATCH { action: edit | pin | react | star | hide } on one message ("hide" is delete for me). */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("That change isn't possible.");
  try {
    await actOnMessage(v.viewer, params.id, params.messageId, parsed.data as ConnectAction);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return connectFailed("PATCH connect message", error);
  }
}

/** DELETE: delete for everyone (the author, within 48 hours). */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    await actOnMessage(v.viewer, params.id, params.messageId, { action: "delete" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return connectFailed("DELETE connect message", error);
  }
}
