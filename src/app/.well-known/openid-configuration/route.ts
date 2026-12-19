import { NextResponse } from "next/server";
import { openIdConfiguration } from "@/lib/connect/signing";

/** Supabase reads this to find HQ's public signing key (EduCraft Connect 0.2). Public by design. */
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(openIdConfiguration(), { headers: { "Cache-Control": "public, max-age=300" } });
}
