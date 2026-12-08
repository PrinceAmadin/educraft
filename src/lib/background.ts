import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import { onVercel } from "@/lib/host";

/**
 * Work that carries on after a request has been answered: an email, a log
 * row, the next slice of a chapter run.
 *
 * On Vercel this is Vercel's waitUntil, which keeps the function alive until
 * the promise settles. Off Vercel (Hostinger's Node.js hosting, a laptop) the
 * server is one long-lived Node process, so the promise simply keeps running
 * there; this keeps a count of what is in flight, logs a failure instead of
 * letting it crash the process, and lets a shutdown wait for it to finish.
 *
 * Nothing that matters is lost if the process dies mid-way: every long job is
 * a leased database row that the scheduler's tick resumes, and each unit of
 * work is sized to fit one request budget (see requestBudgetMs in host.ts).
 *
 * Same signature as @vercel/functions' waitUntil, so call sites import this
 * instead and change nothing else.
 */

const inFlight = new Set<Promise<unknown>>();
let shutdownHooked = false;

/** Longest a shutdown waits for background work before the process exits anyway. */
const DRAIN_MS = 25_000;

function hookShutdown(): void {
  if (shutdownHooked || typeof process === "undefined" || typeof process.once !== "function") return;
  shutdownHooked = true;
  const drain = async (signal: string) => {
    if (inFlight.size > 0) {
      console.log(`[background] ${signal}: waiting for ${inFlight.size} background task(s)`);
      await Promise.race([Promise.allSettled([...inFlight]), new Promise((r) => setTimeout(r, DRAIN_MS))]);
    }
    process.exit(0);
  };
  process.once("SIGTERM", () => void drain("SIGTERM"));
  process.once("SIGINT", () => void drain("SIGINT"));
}

export function waitUntil(promise: Promise<unknown>): void {
  if (promise === null || typeof promise !== "object" || typeof (promise as Promise<unknown>).then !== "function") {
    throw new TypeError(`waitUntil can only be called with a Promise, got ${typeof promise}`);
  }
  if (onVercel()) {
    vercelWaitUntil(promise);
    return;
  }
  hookShutdown();
  const tracked = promise
    .catch((error) => console.error("[background] a background task failed", error))
    .finally(() => inFlight.delete(tracked));
  inFlight.add(tracked);
}

/** How many background tasks are running in this process (for /api/health). */
export function backgroundTasksInFlight(): number {
  return inFlight.size;
}
