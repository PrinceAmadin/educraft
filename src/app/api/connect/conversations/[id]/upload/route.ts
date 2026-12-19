import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { HandleUploadPresignedBody } from "@vercel/blob/client";
import { connectFailed, connectViewer } from "@/lib/connect/route-helpers";
import { contentTypeFor, extensionOf, maxBytesFor } from "@/lib/files/policy";
import { buildConnectPath, parseConnectPath } from "@/lib/files/paths";
import { issueTicket, UPLOAD_WINDOW_MS, verifyTicket } from "@/lib/files/ticket";
import { presignedUploadResponse, StorageNotConfigured, storageDriver } from "@/lib/files/storage";
import { MULTIPART_OVER_BYTES, type UploadTicketResponse } from "@/lib/files/upload-route";
import { assertMayUpload } from "@/lib/services/connect";

export const dynamic = "force-dynamic";

/**
 * POST: a file for a Connect chat (1.11), in the same two steps as a project upload (files/upload-route.ts):
 *  1. { fileName, size }: HQ checks the person may post here, picks a random path under connect/<chat>/ and signs a ticket;
 *  2. the browser SDK asks for a presigned URL for that path, carrying the ticket.
 * The file goes from the phone straight to the private store; sending the message checks it again (register.ts).
 */
const stepOne = z.object({ fileName: z.string().trim().min(1).max(200), size: z.number().int().positive() }).passthrough();

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  const json = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try {
    const conversationId = await assertMayUpload(v.viewer, params.id);

    if (json.type === "blob.generate-presigned-url") {
      const body = json as unknown as HandleUploadPresignedBody & { type: "blob.generate-presigned-url" };
      const pathname = body.payload.pathname;
      const parsed = parseConnectPath(pathname);
      if (!parsed || parsed.conversationId !== conversationId || !verifyTicket(body.payload.clientPayload ?? "", pathname, v.viewer.userId, UPLOAD_WINDOW_MS)) {
        return NextResponse.json({ error: "This upload is not allowed. Try again." }, { status: 403 });
      }
      const contentType = contentTypeFor("connect", parsed.name);
      if (!contentType) return NextResponse.json({ error: "That kind of file can't be sent here." }, { status: 400 });
      return NextResponse.json(await presignedUploadResponse(req, body, { pathname, contentType, maxBytes: maxBytesFor("connect") }));
    }

    const parsed = stepOne.safeParse(json);
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const { fileName, size } = parsed.data;
    const contentType = contentTypeFor("connect", fileName);
    if (!contentType) return NextResponse.json({ error: "That kind of file can't be sent here. Send photos, videos, voice notes, PDF, Word, Excel or PowerPoint." }, { status: 400 });
    if (size > maxBytesFor("connect")) return NextResponse.json({ error: `That file is too large (the limit is ${Math.round(maxBytesFor("connect") / 1024 / 1024)} MB).` }, { status: 400 });
    const pathname = buildConnectPath({ conversationId, random: crypto.randomBytes(12).toString("hex"), ext: extensionOf(fileName) });
    const response: UploadTicketResponse = { pathname, ticket: issueTicket(pathname, v.viewer.userId), contentType, driver: storageDriver(), multipart: size > MULTIPART_OVER_BYTES };
    return NextResponse.json(response);
  } catch (error) {
    if (error instanceof StorageNotConfigured) {
      console.error("[connect upload] private file store is not configured:", error.message);
      return NextResponse.json({ error: "File uploads aren't available right now. Tell an admin." }, { status: 503 });
    }
    return connectFailed("POST /api/connect/conversations/[id]/upload", error);
  }
}
