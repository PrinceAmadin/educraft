import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { serverError } from "@/lib/api";
import { ConnectError, type ConnectViewer } from "@/lib/services/connect";

/** Every Connect route: whoever is signed in, any role; the service decides what they may do. */
export async function connectViewer(): Promise<{ ok: true; viewer: ConnectViewer } | { ok: false; response: NextResponse }> {
  const session = await auth();
  if (!session?.user?.id || !session.user.role) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  return { ok: true, viewer: { userId: session.user.id, userRole: session.user.role } };
}

export function connectFailed(where: string, error: unknown) {
  if (error instanceof ConnectError) return NextResponse.json({ error: error.message }, { status: error.status });
  return serverError(where, error);
}

export const noStore = { headers: { "Cache-Control": "no-store" } };
