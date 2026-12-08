import { NextResponse } from "next/server";
import { waitUntil } from "@/lib/background";
import { requestBudgetMs } from "@/lib/host";

/**
 * For a route that does slow work while the person waits (a quality check,
 * an aim from Claude, drawing figures): answer with the result if it is ready
 * in time, otherwise answer "still working" before the host's request limit
 * and let the work finish in the background.
 *
 * On Vercel the budget is 270 s, so nothing changes there. On Hostinger it is
 * about 40 s, under its measured 60 s proxy cut. The work saves its own result (the
 * QaReview row, the brief, the figures), so the page shows it once it lands:
 * the browser keeps checking (see pending-work.ts), and a person who leaves
 * finds it there when they come back.
 */

/** Seconds kept back from the budget for the answer itself. */
const ANSWER_MARGIN_MS = 10_000;

export type WithinBudget<T> = { finished: true; value: T } | { finished: false };

export async function finishWithinBudget<T>(work: Promise<T>, label: string, budgetMs = requestBudgetMs() - ANSWER_MARGIN_MS): Promise<WithinBudget<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), Math.max(5_000, budgetMs));
  });
  // Errors are rethrown to the route while it still waits; after that, logged.
  const settled = work.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const first = await Promise.race([settled, late]);
  clearTimeout(timer);
  if (first === "late") {
    waitUntil(
      settled.then((r) => {
        if (!r.ok) console.error(`[${label}] failed after the request was answered`, r.error);
      }),
    );
    return { finished: false };
  }
  if (!first.ok) throw first.error;
  return { finished: true, value: first.value };
}

/** The "still working" answer: HTTP 202 with { pending: true, message } plus anything the page can show now. */
export function pendingResponse(message: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ ...extra, pending: true, message }, { status: 202, headers: { "Cache-Control": "no-store" } });
}
