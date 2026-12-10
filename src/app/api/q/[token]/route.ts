import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { submitPublicResponse } from "@/lib/services/questionnaire";
import { PUBLIC_TEXT } from "@/lib/questionnaire/copy";
import { publicResponseSchema } from "@/lib/validations/questionnaire";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function ipKey(req: NextRequest): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip") ?? "unknown";
  return createHash("sha256").update(`questionnaire-ip:${ip}`).digest("hex").slice(0, 32);
}

/**
 * POST { answers, device, consent }: one respondent's answers to an online
 * questionnaire. No login: the token is the form's address. Rate-limited per
 * address and per form; one answer per device (a soft guard).
 */
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const token = params.token;
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return NextResponse.json({ error: PUBLIC_TEXT.notFound }, { status: 404 });
  const ip = ipKey(req);
  const [perIp, perForm] = await Promise.all([checkRateLimit(`q:${ip}`, "questionnaire-answer", 10, 10 * 60_000), checkRateLimit(`q:${token}`, "questionnaire-form", 600, 60 * 60_000)]);
  if (!perIp || !perForm) return NextResponse.json({ error: PUBLIC_TEXT.tooFast }, { status: 429 });
  const parsed = publicResponseSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const r = await submitPublicResponse(token, parsed.data.answers, parsed.data.device ?? null);
    if (r.ok) return NextResponse.json({ ok: true });
    if (r.reason === "missing") return NextResponse.json({ error: PUBLIC_TEXT.notFound }, { status: 404 });
    if (r.reason === "closed") return NextResponse.json({ error: PUBLIC_TEXT.closed }, { status: 410 });
    if (r.reason === "duplicate") return NextResponse.json({ error: PUBLIC_TEXT.alreadyAnswered }, { status: 409 });
    return NextResponse.json({ error: r.problems?.[0] ?? "Answer every question.", problems: r.problems }, { status: 400 });
  } catch (error) {
    return serverError("POST /api/q/[token]", error);
  }
}
