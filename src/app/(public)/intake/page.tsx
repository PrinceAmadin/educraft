import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * The old "Start a project" grid (retired 8 Dec 2026, founder): the price list
 * at /services is the one place to choose a service. Links already shared as
 * `/intake?ref=CODE` or `/intake?plan=TOKEN` keep working: the code and the
 * plan ride along to the price list, which carries them into the form.
 */
export default function IntakeIndex({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const q = new URLSearchParams();
  for (const key of ["ref", "plan"] as const) {
    const v = searchParams[key];
    if (typeof v === "string" && v.trim()) q.set(key, v.trim().slice(0, 200));
  }
  const qs = q.toString();
  redirect(qs ? `/services?${qs}` : "/services");
}
