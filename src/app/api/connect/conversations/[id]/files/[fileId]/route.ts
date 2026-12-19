import { NextRequest, NextResponse } from "next/server";
import { connectFailed, connectViewer } from "@/lib/connect/route-helpers";
import { contentDisposition } from "@/lib/files/policy";
import { parseRange } from "@/lib/files/range";
import { readFile, readFileRange, StorageNotConfigured } from "@/lib/files/storage";
import { fileForViewer } from "@/lib/services/connect";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "Accept-Ranges": "bytes",
};

/**
 * GET: a file from a Connect chat, to its members (1.11). Photos and videos show in the chat (an <img>/<video>
 * reads it despite the download header); video players get byte ranges, which iPhones need to play at all.
 * Nothing in the file can run: nosniff and a sandbox policy, as every HQ download.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string; fileId: string } }) {
  const v = await connectViewer();
  if (!v.ok) return v.response;
  try {
    const file = await fileForViewer(v.viewer, params.id, params.fileId);
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const headers = { ...BASE_HEADERS, "Content-Type": file.fileType, "Content-Disposition": contentDisposition(file.fileName) };
    const range = req.headers.get("range");
    if (range) {
      const r = parseRange(range, file.fileSize);
      if (!r) return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${file.fileSize}` } });
      const part = await readFileRange(file.blobPathname, r[0], r[1]);
      if (!part) return NextResponse.json({ error: "This file is missing." }, { status: 404 });
      if (part.partial) {
        return new Response(part.stream, { status: 206, headers: { ...headers, "Content-Length": String(r[1] - r[0] + 1), "Content-Range": `bytes ${r[0]}-${r[1]}/${file.fileSize}` } });
      }
      return new Response(part.stream, { headers: { ...headers, "Content-Length": String(part.length) } });
    }
    const stored = await readFile(file.blobPathname);
    if (!stored) return NextResponse.json({ error: "This file is missing." }, { status: 404 });
    return new Response(stored.stream, { headers: { ...headers, "Content-Length": String(stored.size) } });
  } catch (error) {
    if (error instanceof StorageNotConfigured) return NextResponse.json({ error: "Downloads aren't available right now. Try again later." }, { status: 503 });
    return connectFailed("GET /api/connect/conversations/[id]/files/[fileId]", error);
  }
}
