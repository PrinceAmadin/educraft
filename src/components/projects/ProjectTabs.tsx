"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

const OPEN_TAB = "educraft:open-tab";

/** Opens a tab of the project page from anywhere on it, and brings it into view. */
export function openProjectTab(id: string) {
  window.dispatchEvent(new CustomEvent(OPEN_TAB, { detail: id }));
}

export interface ProjectTab {
  id: string;
  label: string;
  content: React.ReactNode;
}

/**
 * All panels are rendered server-side and mounted at once; this only toggles
 * visibility and keeps `?tab=` in the URL (via replaceState, no navigation) so
 * a tab is deep-linkable and survives refresh without a round trip.
 */
export function ProjectTabs({ tabs, initial }: { tabs: ProjectTab[]; initial?: string }) {
  const valid = React.useMemo(() => new Set(tabs.map((t) => t.id)), [tabs]);
  const [active, setActive] = React.useState(
    initial && valid.has(initial) ? initial : tabs[0]?.id
  );

  const select = React.useCallback((id: string) => {
    setActive(id);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", id);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* non-fatal */
    }
  }, []);

  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (!valid.has(id)) return;
      select(id);
      // Once the panel is drawn: before that the page can be too short to scroll this far.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const tab = document.getElementById(`tab-${id}`);
          tab?.focus({ preventScroll: true });
          // The tab itself may be off the side of a phone's tab row. The row is moved by hand: a second
          // scrollIntoView would cancel the page's own scroll.
          const row = tab?.parentElement;
          if (tab && row) row.scrollLeft = tab.offsetLeft - row.offsetLeft - (row.clientWidth - tab.clientWidth) / 2;
          root.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        })
      );
    };
    window.addEventListener(OPEN_TAB, open);
    return () => window.removeEventListener(OPEN_TAB, open);
  }, [select, valid]);

  // A link to another tab of the page that is already open (`?tab=documents`) switches it too.
  const asked = useSearchParams().get("tab");
  React.useEffect(() => {
    if (asked && valid.has(asked)) setActive(asked);
  }, [asked, valid]);

  return (
    <div ref={root} className="scroll-mt-20">
      <div
        role="tablist"
        aria-label="Project sections"
        className="no-scrollbar flex gap-1 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              onClick={() => select(tab.id)}
              className={cn(
                "-mb-px min-h-11 whitespace-nowrap border-b-2 px-3.5 text-sm font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                selected
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`panel-${tab.id}`}
          aria-labelledby={`tab-${tab.id}`}
          hidden={tab.id !== active}
          className="pt-6"
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
