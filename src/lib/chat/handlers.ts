/**
 * The chat's API, shared by the worker, admin and client routes: each route only says who is asking and
 * which project they may reach (`resolve`); every rule lives in services/chat.ts.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, serverError } from "@/lib/api";
import { MAX_BODY, MAX_FILES_PER_MESSAGE, type ChatKind } from "@/lib/chat/rules";
import { ChatError, actOnMessage, announceTyping, getChat, sendMessage, type ChatAction, type ChatViewer } from "@/lib/services/chat";

export type Resolved = { ok: true; projectDbId: string; viewer: ChatViewer } | { ok: false; response: NextResponse };
export type Resolver = (projectParam: string, kind: ChatKind) => Promise<Resolved>;

const KINDS: Record<string, ChatKind> = { team: "PROJECT_TEAM", client: "PROJECT_CLIENT" };
const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

const sendSchema = z.object({
  body: z.string().max(MAX_BODY, `Keep messages under ${MAX_BODY} characters.`).default(""),
  replyToId: z.string().max(60).nullish(),
  voiceDurationSec: z.number().nullish(),
  attachments: z
    .array(z.object({ pathname: z.string().trim().min(10).max(300), ticket: z.string().trim().min(10).max(100), fileName: z.string().trim().min(1).max(200) }))
    .max(MAX_FILES_PER_MESSAGE, `Send up to ${MAX_FILES_PER_MESSAGE} files at a time.`)
    .default([]),
});

const actSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), body: z.string().max(MAX_BODY) }),
  z.object({ action: z.literal("pin"), pinned: z.boolean() }),
  z.object({ action: z.literal("react"), emoji: z.string().max(16).nullable() }),
]);

function failed(where: string, error: unknown) {
  if (error instanceof ChatError) return NextResponse.json({ error: error.message }, { status: error.status });
  return serverError(where, error);
}

type Ctx = { params: Record<string, string> };

export function chatRoutes(param: string, resolve: Resolver, where: string) {
  async function open(ctx: Ctx) {
    const kind = KINDS[ctx.params.kind];
    if (!kind) return { ok: false as const, response: notFound() };
    const r = await resolve(ctx.params[param], kind);
    return r.ok ? { ...r, kind } : r;
  }

  return {
    /** GET ?since=<version>&read=1: the chat; 204 when nothing changed since that version. */
    async GET(req: NextRequest, ctx: Ctx) {
      const r = await open(ctx);
      if (!r.ok) return r.response;
      try {
        const url = new URL(req.url);
        const state = await getChat(r.projectDbId, r.kind, r.viewer, { markRead: url.searchParams.get("read") === "1", since: url.searchParams.get("since") });
        if (!state) return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
        return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
      } catch (error) {
        return failed(`GET ${where}`, error);
      }
    },
    /** POST { body, replyToId?, attachments?, voiceDurationSec? }: send. */
    async POST(req: NextRequest, ctx: Ctx) {
      const r = await open(ctx);
      if (!r.ok) return r.response;
      const parsed = sendSchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Write a message first.");
      try {
        const item = await sendMessage({ projectDbId: r.projectDbId, kind: r.kind, viewer: r.viewer, ...parsed.data });
        return NextResponse.json({ item }, { status: 201 });
      } catch (error) {
        return failed(`POST ${where}`, error);
      }
    },
    /** PUT: "I'm typing" (Connect 1.8). Sent at most every 3 s while typing; tells the other side, names nobody. */
    async PUT(_req: NextRequest, ctx: Ctx) {
      const r = await open(ctx);
      if (!r.ok) return r.response;
      try {
        await announceTyping(r.projectDbId, r.kind, r.viewer);
        return new NextResponse(null, { status: 204 });
      } catch (error) {
        return failed(`PUT ${where}`, error);
      }
    },
    /** PATCH { action: edit | pin | react }, on one message. */
    async PATCH(req: NextRequest, ctx: Ctx) {
      const r = await open(ctx);
      if (!r.ok) return r.response;
      const parsed = actSchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return badRequest("That change isn't possible.");
      try {
        await actOnMessage(r.projectDbId, r.kind, r.viewer, ctx.params.messageId, parsed.data as ChatAction);
        return NextResponse.json({ ok: true });
      } catch (error) {
        return failed(`PATCH ${where}`, error);
      }
    },
    /** DELETE: delete for everyone. */
    async DELETE(_req: NextRequest, ctx: Ctx) {
      const r = await open(ctx);
      if (!r.ok) return r.response;
      try {
        await actOnMessage(r.projectDbId, r.kind, r.viewer, ctx.params.messageId, { action: "delete" });
        return NextResponse.json({ ok: true });
      } catch (error) {
        return failed(`DELETE ${where}`, error);
      }
    },
  };
}
