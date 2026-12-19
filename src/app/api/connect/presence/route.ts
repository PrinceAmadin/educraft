import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { serverError } from "@/lib/api";
import { touchPresence } from "@/lib/services/connect";

export const dynamic = "force-dynamic";

/** POST: "still here" from an open HQ screen, once a minute (Connect 1.8 online status). Any signed-in login. */
export async function POST() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  try {
    await touchPresence(userId);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return serverError("POST /api/connect/presence", error);
  }
}
