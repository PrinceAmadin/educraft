import { NextResponse } from "next/server";
import { SigningNotConfigured, publicJwks } from "@/lib/connect/signing";

/** HQ's public signing key, which Supabase uses to check Connect passes (EduCraft Connect 0.2). Public by design: it holds no secret. */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await publicJwks(), { headers: { "Cache-Control": "public, max-age=300" } });
  } catch (error) {
    if (error instanceof SigningNotConfigured) return NextResponse.json({ keys: [] }, { status: 503 });
    console.error("[connect] jwks failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Unavailable" }, { status: 500 });
  }
}
