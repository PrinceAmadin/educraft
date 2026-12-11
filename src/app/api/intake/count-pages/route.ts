import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { countManuscriptUrl } from "@/lib/formatting/manuscript";

const schema = z.object({ url: z.string().trim().min(1).max(600) }).strict();

/**
 * Public (the intake form is public): counts the words in a Word file the form
 * has just uploaded, for the per-page price on screen. Only OUR intake uploads
 * are opened. The answer is a quote: every step that charges counts the file
 * again itself (src/lib/formatting/manuscript.ts).
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(`ip:${ip}`, "intake-count-pages", 30, 10 * 60 * 1000))) {
    return NextResponse.json({ ok: false, error: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected a JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "We couldn't read that" }, { status: 400 });
  const counted = await countManuscriptUrl(parsed.data.url);
  if (!counted.ok) return NextResponse.json(counted, { status: 422 });
  return NextResponse.json(counted);
}
