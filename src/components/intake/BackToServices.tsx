"use client";

import * as React from "react";
import Link from "next/link";
import { LuArrowLeft } from "react-icons/lu";

/** Where the price list keeps its last view for this browser tab (tab, search, ticked services). */
export const SERVICES_VIEW_KEY = "ec:services-view";

/** The price list's own URL, as it last stood in this tab; null when there is none. */
export function lastServicesView(): string | null {
  try {
    const v = window.sessionStorage.getItem(SERVICES_VIEW_KEY);
    return v && v.startsWith("/services") ? v : null;
  } catch {
    return null;
  }
}

/**
 * "All services": back to the price list on the tab the client came from, with
 * what they had ticked (founder, 8 Dec 2026). The price list records its view
 * for this browser tab as it changes; without one, the plain list opens,
 * carrying the referral code.
 */
export function BackToServices({ href = "/services", label = "All services" }: { href?: string; label?: string }) {
  const [target, setTarget] = React.useState(href);
  React.useEffect(() => {
    const last = lastServicesView();
    if (!last) return;
    // The referral code in this page's link wins over one the old view had.
    const url = new URL(last, window.location.origin);
    const ref = new URL(href, window.location.origin).searchParams.get("ref");
    if (ref) url.searchParams.set("ref", ref);
    setTarget(url.pathname + url.search);
  }, [href]);
  return (
    <Link
      href={target}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:underline"
    >
      <LuArrowLeft className="size-4" aria-hidden />
      {label}
    </Link>
  );
}
