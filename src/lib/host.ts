/**
 * Where this code is running, without assuming Vercel.
 *
 * HQ runs on two hosts during the move off Vercel (Dec 2026): Vercel (the
 * fallback, educraft-hq.vercel.app) and Hostinger's Node.js hosting
 * (educraft-hq.com). Both serve the same database. Everything that used to read
 * VERCEL / VERCEL_ENV directly asks here instead.
 *
 * APP_ENV names the deployment on a host that is not Vercel: "production" for
 * the live site, anything else ("staging", "development") for a test server.
 * On Vercel, VERCEL_ENV is used when APP_ENV is not set.
 */

export function onVercel(): boolean {
  return Boolean(process.env.VERCEL);
}

/** "production", "preview", "staging", "development"... */
export function deployEnv(): string {
  return process.env.APP_ENV?.trim() || process.env.VERCEL_ENV || "development";
}

/** True only on the live site (never on a preview, a staging server or a laptop). */
export function isProductionDeploy(): boolean {
  return deployEnv() === "production";
}

/** Vercel's function limit for the routes that declare maxDuration = 300, less room for saves. */
const VERCEL_BUDGET_MS = 270_000;
/** Hostinger's proxy cuts a request at 60 s (measured 8 Dec 2026: nginx 504 at 59 s, though the plan says 120 s); this leaves room for saves and the answer. */
const DEFAULT_HOST_BUDGET_MS = 50_000;
const MIN_BUDGET_MS = 30_000;

function budgetFromEnv(name: string): number | null {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.max(MIN_BUDGET_MS, Math.floor(raw)) : null;
}

/**
 * How long a request may be held open before it must answer: a progress
 * stream before it closes and lets the browser reconnect, a route that does
 * its work while the person waits. REQUEST_BUDGET_MS overrides it.
 */
export function requestBudgetMs(): number {
  return budgetFromEnv("REQUEST_BUDGET_MS") ?? (onVercel() ? VERCEL_BUDGET_MS : DEFAULT_HOST_BUDGET_MS);
}

/**
 * How long one background slice of a long job may run (a chapter run, a
 * research job, a paper) before it saves and hands over to the next slice.
 * A slice runs after its request has been answered, so it is not bound by
 * the request limit; a slice cut short by a restart loses at most this much
 * work, and the lease plus the scheduler's tick resume it.
 * SLICE_BUDGET_MS overrides it.
 */
export function sliceBudgetMs(): number {
  return budgetFromEnv("SLICE_BUDGET_MS") ?? VERCEL_BUDGET_MS;
}

/**
 * How many times a background run may hand itself on to a fresh request.
 * Vercel refuses a chain more than 5 deep (HTTP 508); other hosts have no such
 * rule, and a run is bounded there by its lease, its step count and the
 * orchestrator's watchdog.
 */
export function maxHops(vercelLimit = 5): number {
  return onVercel() ? vercelLimit : 10_000;
}
