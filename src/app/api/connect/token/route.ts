import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimited } from "@/lib/rate-limit";
import { SigningNotConfigured, signRealtimePass } from "@/lib/connect/signing";

/**
 * EduCraft Connect 0.3: a short-lived Realtime pass for whoever is signed in, any role. The pass names only their
 * HQ user id; Supabase's policy on realtime.messages then lets them hear their own channel (`user:<id>`) and nothing else.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await rateLimited(userId, "connect-token", 120, 60 * 60 * 1000);
  if (limited) return limited;
  try {
    const pass = await signRealtimePass(userId);
    return NextResponse.json(
      { ...pass, url: process.env.SUPABASE_URL ?? null, anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? null, channel: `user:${userId}` },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof SigningNotConfigured) return NextResponse.json({ error: "Live updates are not set up yet" }, { status: 503 });
    console.error("[connect] token failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not issue a pass" }, { status: 500 });
  }
}
