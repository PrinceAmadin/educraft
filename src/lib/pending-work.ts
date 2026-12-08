/**
 * The browser side of within-budget.ts. A slow action may answer HTTP 202
 * { pending: true } when the work outlasts the host's request limit; the work
 * goes on, and the page checks back until its result shows.
 */

export const PENDING_NOTICE = "Still working on it. This one is taking a little longer. You can leave this page: the result is saved and shows here when it is ready.";

export function isPendingAnswer(res: Response, body: unknown): boolean {
  return res.status === 202 && Boolean(body && typeof body === "object" && (body as { pending?: unknown }).pending === true);
}

/**
 * Calls `check` every `everyMs` until it returns true or `forMs` has passed.
 * `check` reads the saved state (a GET, a router refresh) and says whether
 * the result has landed.
 */
export async function pollUntil(check: () => Promise<boolean>, opts: { everyMs?: number; forMs?: number; signal?: AbortSignal } = {}): Promise<boolean> {
  const everyMs = opts.everyMs ?? 8_000;
  const until = Date.now() + (opts.forMs ?? 6 * 60_000);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, everyMs));
    if (opts.signal?.aborted) return false;
    try {
      if (await check()) return true;
    } catch {
      // A failed read is retried on the next turn.
    }
  }
  return false;
}
