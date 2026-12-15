import Link from "next/link";
import { LuArrowRight, LuZap } from "react-icons/lu";
import { StatusBadge } from "@/components/projects/StatusBadge";
import { cn, deadlineInfo, formatDate, formatDateTime, formatNaira } from "@/lib/utils";
import type { WorkerAssignmentRow } from "@/lib/services/worker-portal";

const DEADLINE_TEXT = {
  none: "text-muted-foreground",
  ok: "text-muted-foreground",
  soon: "text-gold",
  urgent: "text-gold",
  critical: "text-danger",
  overdue: "text-danger font-medium",
} as const;

const DEADLINE_DOT = {
  none: "bg-transparent",
  ok: "bg-success/60",
  soon: "bg-gold",
  urgent: "bg-gold",
  critical: "bg-danger",
  overdue: "bg-danger",
} as const;

/** A worker's assignments as soft surfaces; urgency reads from a dot, not a coloured edge. */
export function WorkerAssignmentList({ rows }: { rows: WorkerAssignmentRow[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {rows.map((row) => {
        const info = deadlineInfo(row.deadline);
        // A paused assignment reads blue, not red: the clock is stopped on purpose.
        return (
          <li key={row.id} className="min-w-0">
            <Link
              href={`/worker/projects/${row.projectId}`}
              className="surface block p-4 transition-shadow duration-fast hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-mono text-sm font-medium text-foreground">
                  <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", row.finished ? "bg-transparent" : row.paused ? "bg-info" : DEADLINE_DOT[info.urgency])} />
                  {row.projectId}
                </span>
                <StatusBadge status={row.status} short />
              </div>
              <p className="mt-2 truncate text-[15px] text-foreground">{row.projectTitle ?? row.serviceName}</p>
              <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {row.serviceName} · {row.clientName}
              </p>
              {row.next ? (
                <p className={cn("mt-2 text-sm", row.next.yours ? "font-semibold text-primary" : "text-muted-foreground")}>{row.next.title}</p>
              ) : null}
              {row.express ? (
                <p className={cn("mt-2 flex items-center gap-1.5 text-[13px]", row.express.state === "missed" ? "text-muted-foreground" : "text-foreground")}>
                  <LuZap className="size-3.5 shrink-0 text-gold" aria-hidden />
                  {row.express.state === "earned"
                    ? `Express bonus of ${formatNaira(row.express.bonus)} earned`
                    : row.express.state === "missed"
                      ? `Express date missed: no ${formatNaira(row.express.bonus)} bonus`
                      : row.express.dueAt
                        ? `Express: hand it in by ${formatDateTime(row.express.dueAt)} to earn ${formatNaira(row.express.bonus)}`
                        : `Express: ${formatNaira(row.express.bonus)} bonus once the client pays and you hand it in on time`}
                </p>
              ) : null}
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className={cn("text-xs", row.finished ? (row.late ? "text-gold" : "text-success") : row.paused ? "text-info" : DEADLINE_TEXT[info.urgency])}>
                  {row.finished
                    ? row.finished
                    : row.deadline
                    ? `${formatDate(row.deadline)} · ${row.paused ?? (info.daysLeft !== null ? info.label : "")}`.replace(/ · $/, "")
                    : row.paused ?? "No deadline set"}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
                  View
                  <LuArrowRight className="size-3.5" aria-hidden />
                </span>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
