"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

type Counts = Record<string, number>;

const SidebarAttentionContext = React.createContext<Counts>({});

/** The "needs attention" counts for the sidebar, keyed by href. Empty off the admin area. */
export function useSidebarAttention(): Counts {
  return React.useContext(SidebarAttentionContext);
}

/**
 * Polls the role-scoped counts endpoint (mirrors NotificationBell: on mount,
 * every 60s, and on navigation so acting on an item clears its badge promptly).
 * Only fetches when `enabled` — worker/ambassador/client shells pass false and
 * get the empty default, so no admin call is ever made there.
 */
export function SidebarAttentionProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [counts, setCounts] = React.useState<Counts>({});
  const pathname = usePathname();

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/admin/sidebar-attention", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { counts?: Counts };
      setCounts(data.counts ?? {});
    } catch {
      /* offline — keep the last state */
    }
  }, []);

  React.useEffect(() => {
    if (!enabled) return;
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [enabled, load]);

  // Refetch when the route changes (an approval on one page clears its badge).
  React.useEffect(() => {
    if (enabled) void load();
  }, [enabled, pathname, load]);

  return <SidebarAttentionContext.Provider value={enabled ? counts : {}}>{children}</SidebarAttentionContext.Provider>;
}
