import Link from "next/link";
import { LuArrowRight, LuFlag } from "react-icons/lu";
import { ProjectRowMenu, ProjectRowMenuButton } from "@/components/projects/ProjectRowMenu";
import { QuickAssignDialog } from "@/components/operations/QuickAssignDialog";
import { DaysInStatus } from "@/components/operations/DaysInStatus";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/projects/StatusBadge";
import { PausedChip } from "@/components/projects/PausedChip";
import { ExpressChip } from "@/components/projects/ExpressChip";
import {
  PAYMENT_BADGE,
  ROW_ACCENT_DOT,
  paymentStanding,
  paymentStandingLabel,
  rowAccent,
  deadlineView,
  type RowAccent,
} from "@/lib/project-display";
import { cn, formatDate, formatNaira } from "@/lib/utils";
import type { ProjectListRow } from "@/lib/services/projects";
import type { StatusAge } from "@/lib/operations/pipeline-stages";
import { TURN_LABEL, type Turn } from "@/lib/operations/next-action";

/** A list row with how long it has sat in its status (computed by the page from the expected hours). */
export type ProjectListRowWithAge = ProjectListRow & { age: StatusAge; next: { turn: Turn; title: string } | null };

/** Whose turn it is, under the status. The people reading this list are the office. */
function TurnLine({ next, full }: { next: ProjectListRowWithAge["next"]; full?: boolean }) {
  if (!next || next.turn === "NOBODY") return null;
  return (
    <span title={next.title} className={cn("block text-xs", next.turn === "COO" ? "font-semibold text-primary" : "text-muted-foreground")}>
      {full ? next.title : next.turn === "COO" ? "Your turn" : next.turn === "HQ" ? TURN_LABEL.HQ : `With: ${TURN_LABEL[next.turn].toLowerCase()}`}
    </span>
  );
}

const DEADLINE_TEXT = {
  none: "text-muted-foreground",
  ok: "text-muted-foreground",
  soon: "text-gold",
  urgent: "text-gold",
  critical: "text-danger",
  overdue: "text-danger font-medium",
} as const;

function AccentDot({ accent }: { accent: RowAccent }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", ROW_ACCENT_DOT[accent])} />;
}

function DeadlineCell({ row }: { row: ProjectListRow }) {
  const { pause, deadline, info, finished } = deadlineView(row);
  if (finished) {
    // The work is over: when it was delivered and whether it was on time, never a countdown.
    return (
      <div className="whitespace-nowrap">
        <div className="text-foreground">{finished.date ? formatDate(finished.date) : finished.label}</div>
        <div className={cn("text-xs", finished.daysLate ? "text-gold" : finished.daysLate === 0 ? "text-success" : "text-muted-foreground")}>
          {finished.kind !== "delivered"
            ? `Deadline ${formatDate(deadline)}`
            : finished.daysLate === null
              ? "Delivered"
              : finished.daysLate === 0
                ? "Delivered on time"
                : `Delivered ${finished.daysLate} day${finished.daysLate === 1 ? "" : "s"} late`}
        </div>
      </div>
    );
  }
  if (pause) {
    // The clock is stopped, so the date here is where it will land if the
    // pause ended today — never a red "overdue" for standing still.
    return (
      <div className="whitespace-nowrap">
        <div className="text-foreground">{formatDate(deadline)}</div>
        <PausedChip pause={pause} className="mt-0.5" />
      </div>
    );
  }
  return (
    <div className="whitespace-nowrap">
      <div className={cn(info.urgency === "overdue" ? "text-danger" : "text-foreground")}>{info.urgency === "overdue" ? "Overdue" : formatDate(deadline)}</div>
      {info.daysLeft !== null ? <div className={cn("text-xs", DEADLINE_TEXT[info.urgency])}>{info.urgency === "overdue" ? formatDate(deadline) : info.label}</div> : null}
    </div>
  );
}

function tierLabel(tier: string): string {
  return tier.charAt(0) + tier.slice(1).toLowerCase();
}

function canQuickAssign(row: ProjectListRow): boolean {
  return row.status === "REQUIREMENTS_CONFIRMED" && !row.worker;
}

/** Flagged as a test project: waiting for the founder on Settings > Test data. */
function TestMark({ flagged }: { flagged: boolean }) {
  if (!flagged) return null;
  return (
    <span className="rounded-full bg-gold/10 px-1.5 py-px font-sans text-[11px] font-medium text-gold" title="Flagged as a test project">
      Test?
    </span>
  );
}

/**
 * Projects list. On desktop the table is the content — no container around
 * it, a clean header row and faint dividers. On phones each project becomes a
 * soft surface rather than a table row. An unassigned, confirmed project gets
 * an Assign button right on the row.
 */
export function ProjectsTable({ rows }: { rows: ProjectListRowWithAge[] }) {
  return (
    <>
      {/* Mobile: surfaces */}
      <ul className="space-y-3 md:hidden">
        {rows.map((row) => {
          const accent = rowAccent(row);
          const { pause, info, finished } = deadlineView(row);
          const standing = paymentStanding(row);

          return (
            <li key={row.id} className="relative">
              {/* Three-dot trigger sits outside the Link (sibling, higher z-index) so it
                  never nests an interactive button inside an anchor. */}
              <div className="absolute right-3 top-3 z-10">
                <ProjectRowMenuButton row={row} />
              </div>
              <Link
                href={`/admin/projects/${row.projectId}`}
                className="surface block p-4 pr-12 transition-shadow duration-fast hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-mono text-sm font-medium text-foreground">
                    <AccentDot accent={accent} />
                    {row.projectId}
                    {row.atRisk ? <LuFlag className="size-3.5 text-danger" aria-label="At risk" /> : null}
                    <TestMark flagged={Boolean(row.testFlaggedAt)} />
                    <ExpressChip isExpress={row.isExpressDelivery} days={row.expressDays} dueAt={row.expressDueAt} onTime={row.expressOnTime} />
                  </span>
                  <StatusBadge status={row.status} short />
                </div>

                <p className="mt-2 truncate text-sm text-foreground">{row.projectTitle ?? "Untitled project"}</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  {row.client.fullName}
                  {row.client.department ? ` · ${row.client.department}` : ""} · {row.service.serviceName}
                </p>

                <div className="mt-2">
                  <TurnLine next={row.next} full />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className="text-muted-foreground">{row.worker ? row.worker.fullName : "Unassigned"}</span>
                  {finished ? (
                    <span className={finished.daysLate ? "text-gold" : "text-success"}>{finished.label}</span>
                  ) : pause ? (
                    <PausedChip pause={pause} />
                  ) : (
                    <span className={DEADLINE_TEXT[info.urgency]}>{info.daysLeft !== null ? info.label : "No deadline"}</span>
                  )}
                  <span className="text-muted-foreground">
                    <DaysInStatus age={row.age} className="text-xs" /> in status
                  </span>
                  <span className="text-muted-foreground">{row.ambassador ? `via ${row.ambassador.fullName}` : "Direct"}</span>
                  <span className="font-mono tabular-nums text-foreground">{row.isProBono ? "Pro bono" : formatNaira(row.price)}</span>
                  <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 font-medium", PAYMENT_BADGE[standing])}>{paymentStandingLabel(row)}</span>
                </div>
              </Link>
              {canQuickAssign(row) ? (
                <div className="mt-2 pl-1">
                  <QuickAssignDialog projectCode={row.projectId} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* Desktop: the table itself */}
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Project</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Service</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Deadline</TableHead>
              <TableHead>Ambassador</TableHead>
              <TableHead className="text-right">
                <span title="Days in current status">Days</span>
              </TableHead>
              <TableHead>Payment</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
              <TableHead>
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const accent = rowAccent(row);
              const standing = paymentStanding(row);

              return (
                <ProjectRowMenu key={row.id} row={row}>
                  <TableRow>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <AccentDot accent={accent} />
                        <Link
                          href={`/admin/projects/${row.projectId}`}
                          className="font-mono text-sm font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline"
                        >
                          {row.projectId}
                        </Link>
                        {row.atRisk ? <LuFlag className="size-3.5 text-danger" aria-label="At risk" /> : null}
                        <TestMark flagged={Boolean(row.testFlaggedAt)} />
                        <ExpressChip isExpress={row.isExpressDelivery} days={row.expressDays} dueAt={row.expressDueAt} onTime={row.expressOnTime} />
                      </span>
                      {row.projectTitle ? <div className="mt-0.5 max-w-[22ch] truncate pl-3.5 text-xs text-muted-foreground">{row.projectTitle}</div> : null}
                    </TableCell>
                    <TableCell className="text-sm">
                      {row.client.fullName}
                      <div className="text-xs text-muted-foreground">
                        {[row.client.university?.abbreviation, row.client.department].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{row.service.serviceName}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusBadge status={row.status} short />
                      <div className="mt-1">
                        <TurnLine next={row.next} />
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{row.worker ? row.worker.fullName : <span className="text-subtle">Unassigned</span>}</TableCell>
                    <TableCell className="text-sm">
                      <DeadlineCell row={row} />
                    </TableCell>
                    <TableCell className="text-sm">
                      {row.ambassador ? (
                        <>
                          {row.ambassador.fullName}
                          <div className="text-xs text-muted-foreground">{tierLabel(row.ambassador.tier)}</div>
                        </>
                      ) : (
                        <span className="text-subtle">Direct</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <DaysInStatus age={row.age} />
                    </TableCell>
                    <TableCell>
                      <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", PAYMENT_BADGE[standing])}>
                        {paymentStandingLabel(row)}
                      </span>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">{row.isProBono ? "Pro bono" : formatNaira(row.price)}</div>
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-1">
                        {canQuickAssign(row) ? <QuickAssignDialog projectCode={row.projectId} /> : null}
                        <ProjectRowMenuButton row={row} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/admin/projects/${row.projectId}`}
                        aria-label={`Open ${row.projectId}`}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <LuArrowRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                </ProjectRowMenu>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
