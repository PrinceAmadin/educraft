import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest } from "@/lib/api";
import { connectFailed, connectViewer, noStore } from "@/lib/connect/route-helpers";
import { changeGroup, getHeader, setMySettings, type GroupChange } from "@/lib/services/connect";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

/** The chat's header: its name, members, and what the viewer may do in it. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    return NextResponse.json(await getHeader(v.viewer, params.id), noStore);
  } catch (error) {
    return connectFailed("GET /api/connect/conversations/[id]", error);
  }
}

const schema = z.union([
  z.object({ mute: z.enum(["8h", "1w", "always", "off"]).optional(), archived: z.boolean().optional() }).strict(),
  z.object({
    group: z.discriminatedUnion("action", [
      z.object({ action: z.literal("rename"), title: z.string().max(200), description: z.string().max(1000).nullish() }),
      z.object({ action: z.literal("add"), userIds: z.array(z.string().max(60)).min(1).max(300) }),
      z.object({ action: z.literal("remove"), userId: z.string().max(60) }),
      z.object({ action: z.literal("admin"), userId: z.string().max(60), admin: z.boolean() }),
      z.object({ action: z.literal("onlyAdminsPost"), on: z.boolean() }),
      z.object({ action: z.literal("leave") }),
    ]),
  }),
]);

/** PATCH { mute?, archived? } for the viewer's own settings, or { group: {...} } to change a group. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("That change isn't possible.");
  try {
    if ("group" in parsed.data) await changeGroup(v.viewer, params.id, parsed.data.group as GroupChange);
    else await setMySettings(v.viewer, params.id, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return connectFailed("PATCH /api/connect/conversations/[id]", error);
  }
}
