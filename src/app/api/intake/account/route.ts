import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { intakeAccountStatus } from "@/lib/services/intake-account";

const schema = z.object({ email: z.string().trim().email().max(160) }).strict();

/**
 * POST { email } -> { kind: "new" | "login" | "returning" }: what the order
 * form shows under the email (create a password / your order joins your
 * account / we email you a code). Public, so rate-limited per address. It says
 * no more than the forgot-password page already says about an email.
 */
export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(`ip:${ip}`, "intake-account", 30, 10 * 60 * 1000))) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
  try {
    const kind = await intakeAccountStatus(parsed.data.email);
    return NextResponse.json({ kind }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[POST /api/intake/account]", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
