import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { isValidSignature, type MoneyMovesEvent } from "@/lib/moneymoves";
import { handleMoneyMovesEvent } from "@/lib/services/moneymoves-events";

export const dynamic = "force-dynamic";

/** Money Moves counts an answer later than 10 s as a failure. */
const ANSWER_WITHIN_MS = 8_000;

/**
 * Money Moves webhook — no session auth, verified by the signed body. A failure
 * on our side answers 500 so they deliver it again; work that outlasts their
 * 10 s limit is answered 200 and finishes in the background (if it then fails,
 * the client's page, or finance's Sync, still credits it).
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (!isValidSignature(rawBody, req.headers.get("mm-signature"), process.env.MONEYMOVES_WEBHOOK_SECRET)) {
    console.error("[POST /api/webhooks/money-moves] invalid signature");
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  let event: MoneyMovesEvent;
  try {
    event = JSON.parse(rawBody) as MoneyMovesEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const work = handleMoneyMovesEvent(event).then(
    () => true,
    (error) => {
      console.error("[POST /api/webhooks/money-moves]", event?.type, event?.id, error);
      return false;
    }
  );
  waitUntil(work);
  const ok = await Promise.race([work, new Promise<true>((resolve) => setTimeout(() => resolve(true), ANSWER_WITHIN_MS))]);
  return ok ? NextResponse.json({ received: true }) : NextResponse.json({ error: "Could not be processed, send it again" }, { status: 500 });
}
