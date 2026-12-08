import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimited } from "@/lib/rate-limit";
import { CallNameError, saveOwnNameParts } from "@/lib/services/call-name";

/**
 * PATCH { surname, firstName, middleName? }: the signed-in person sets their own
 * name boxes (founder, 6 Dec 2026). Their own login only; a real rename still
 * goes through staff (see `saveOwnNameParts`).
 */
export async function PATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await rateLimited(session.user.id, "me-name", 10, 60_000);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  try {
    const result = await saveOwnNameParts(session.user.id, {
      surname: str(body?.surname),
      firstName: str(body?.firstName),
      middleName: str(body?.middleName),
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CallNameError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[me/name]", err);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
