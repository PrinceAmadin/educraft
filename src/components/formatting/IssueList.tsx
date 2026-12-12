import { LuChevronDown } from "react-icons/lu";
import type { ContentIssue } from "@/lib/formatting/engine/content-issues";

/** The free list of writing problems, as the client reads it. */
export function IssueList({ issues }: { issues: ContentIssue[] }) {
  return (
    <ul className="divide-y divide-border/60">
      {issues.map((g) => (
        <li key={g.id}>
          <details className="group py-1">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 font-medium text-foreground">{g.title}</span>
              <span className="font-mono tabular-nums text-muted-foreground">{g.count}</span>
              <LuChevronDown className="size-4 shrink-0 text-subtle transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-2 pb-3 text-sm">
              <p className="text-muted-foreground">{g.note}</p>
              <ul className="space-y-2">
                {g.examples.map((e) => (
                  <li key={e} className="break-words text-foreground">
                    {e}
                  </li>
                ))}
              </ul>
              {g.count > g.examples.length ? <p className="text-subtle">and {g.count - g.examples.length} more</p> : null}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
