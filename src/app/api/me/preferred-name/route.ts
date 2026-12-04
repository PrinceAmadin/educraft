import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { CallNameError, savePreferredName } from "@/lib/services/call-name";

/** PATCH { preferredName }: the signed-in person sets what HQ calls them. Their own login only. */
export async function PATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { preferredName?: unknown } | null;
  if (typeof body?.preferredName !== "string") {
    return NextResponse.json({ error: "Tell us what to call you." }, { status: 400 });
  }
  try {
    const preferredName = await savePreferredName(session.user.id, body.preferredName);
    return NextResponse.json({ preferredName });
  } catch (err) {
    if (err instanceof CallNameError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[me/preferred-name]", err);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
