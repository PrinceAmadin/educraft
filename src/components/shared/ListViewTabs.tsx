import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Two or three views of one list, kept in the URL (`?view=`), each with its count: Active / Finished on
 * the project lists. Links, not buttons, so a view can be opened, shared or refreshed as it is. The first
 * tab is the default and carries no query string.
 */
export function ListViewTabs({
  basePath,
  current,
  tabs,
  keep = {},
}: {
  basePath: string;
  current: string;
  tabs: { id: string; label: string; count?: number }[];
  /** Other query values to carry across (filters already applied). */
  keep?: Record<string, string | undefined>;
}) {
  return (
    <nav aria-label="Project views" className="flex gap-1 overflow-x-auto rounded-xl bg-zone p-1 sm:inline-flex">
      {tabs.map((t, i) => {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(keep)) if (v) params.set(k, v);
        if (i > 0) params.set("view", t.id);
        const qs = params.toString();
        const active = t.id === current;
        return (
          <Link
            key={t.id}
            href={qs ? `${basePath}?${qs}` : basePath}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors sm:flex-none",
              active ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.count != null ? (
              <span className={cn("rounded-full px-1.5 font-mono text-xs tabular-nums", active ? "bg-primary/10 text-primary" : "bg-elevated text-muted-foreground")}>
                {t.count.toLocaleString("en-NG")}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
