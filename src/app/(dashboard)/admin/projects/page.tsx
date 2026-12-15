import type { Metadata } from "next";
import Link from "next/link";
import { LuFlaskConical, LuFolderKanban, LuGift, LuLink, LuPlus, LuSearchX, LuWallet } from "react-icons/lu";
import { TopicPackagesPanel } from "@/components/projects/TopicPackagesPanel";
import { RegistrationPanel } from "@/components/projects/RegistrationPanel";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ProjectsFilterBar } from "@/components/projects/ProjectsFilterBar";
import { ProjectsTable, type ProjectListRowWithAge } from "@/components/projects/ProjectsTable";
import { OpsPipelineBar } from "@/components/operations/OpsPipelineBar";
import { OpsActionRequired } from "@/components/operations/OpsActionRequired";
import { Pagination } from "@/components/shared/Pagination";
import { ListViewTabs } from "@/components/shared/ListViewTabs";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageHeader } from "@/components/shared/PageHeader";
import { getFilterFacets, listProjects, PAGE_SIZE } from "@/lib/services/projects";
import { getOperationsOverview } from "@/lib/services/operations/pipeline";
import { nextActionsFor } from "@/lib/services/next-action";
import { statusAge } from "@/lib/operations/pipeline-stages";
import { projectListParamsSchema } from "@/lib/validations/projects";

export const metadata: Metadata = { title: "Projects" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function firstValue(params: SearchParams): Record<string, string | undefined> {
  const flat: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    flat[key] = Array.isArray(value) ? value[0] : value;
  }
  return flat;
}

/**
 * The project pipeline, the COO's command centre: the pipeline bar (click a
 * stage to filter), what needs a hand today, then the list with days in
 * status and one-click assignment.
 */
export default async function ProjectsListPage({ searchParams }: { searchParams: SearchParams }) {
  const parsed = projectListParamsSchema.parse(firstValue(searchParams));
  const now = new Date();
  const session = await auth();

  const isSuperAdmin = session?.user?.role === "SUPER_ADMIN";
  const [{ rows, total, page, pageCount, view, counts }, facets, overview, flaggedTests] = await Promise.all([
    listProjects(
      {
        status: parsed.status,
        stage: parsed.stage,
        serviceId: parsed.service,
        universityId: parsed.university,
        workerId: parsed.worker,
        department: parsed.dept,
        payment: parsed.payment,
        deadline: parsed.deadline,
        from: parsed.from,
        to: parsed.to,
        q: parsed.q,
        flag: parsed.flag,
        page: parsed.page,
        view: parsed.view,
      },
      now
    ),
    getFilterFacets(),
    getOperationsOverview(now),
    isSuperAdmin ? db.project.count({ where: { testFlaggedAt: { not: null } } }) : Promise.resolve(0),
  ]);

  const nextOf = await nextActionsFor(rows.map((row) => row.id));
  const enriched: ProjectListRowWithAge[] = rows.map((row) => ({
    ...row,
    next: nextOf.has(row.id) ? { turn: nextOf.get(row.id)!.turn, title: nextOf.get(row.id)!.staff.title } : null,
    age: statusAge(row.statusLog[0]?.createdAt ?? row.createdAt, row.status, overview.expected, now),
  }));

  const hasFilters = Boolean(
    parsed.status || parsed.stage || parsed.service || parsed.university || parsed.worker || parsed.dept || parsed.payment || parsed.deadline || parsed.from || parsed.to || parsed.q || parsed.flag
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Projects"
        description="Every project between payment and completion. The grid shows where the work sits; the list below is what needs a hand."
        actions={
          <div className="flex flex-wrap gap-2">
            {isSuperAdmin ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/settings/cleanup">
                  <LuFlaskConical className="size-4" aria-hidden />
                  Test data{flaggedTests ? ` (${flaggedTests} flagged)` : ""}
                </Link>
              </Button>
            ) : null}
            {isSuperAdmin ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/projects/probono">
                  <LuGift className="size-4" aria-hidden />
                  Pro bono links
                </Link>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/projects?view=registration#registration-links">
                <LuLink className="size-4" aria-hidden />
                Registration links
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/projects/payment-plans">
                <LuWallet className="size-4" aria-hidden />
                Payment plans
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/admin/projects/new">
                <LuPlus className="size-4" aria-hidden />
                New project
              </Link>
            </Button>
          </div>
        }
      />

      <OpsPipelineBar summary={overview.summary} activeStage={parsed.stage} />

      <OpsActionRequired actions={overview.actions} />

      <div className="space-y-5">
        <h2 className="text-[15px] font-semibold text-foreground">
          {view === "finished" ? "Finished projects" : view === "active" ? "Active projects" : view === "balance" ? "Waiting for balance" : view === "topics" ? "Topic packages" : view === "registration" ? "Registrations" : "All projects"}
          <span className="ml-2 font-mono text-[13px] font-normal tabular-nums text-muted-foreground">{total}</span>
        </h2>
        {/* Delivered work kept apart from the work that needs a hand (founder, 5 Dec 2026). A status or
            stage picked in the filters or the pipeline bar shows across both, so the tabs step aside. */}
        {parsed.status || parsed.stage ? null : (
          <ListViewTabs
            basePath="/admin/projects"
            current={view}
            keep={{
              service: parsed.service,
              university: parsed.university,
              worker: parsed.worker,
              dept: parsed.dept,
              payment: parsed.payment,
              deadline: parsed.deadline,
              from: parsed.from,
              to: parsed.to,
              q: parsed.q,
              flag: parsed.flag,
            }}
            tabs={[
              { id: "active", label: "Active", count: counts.active },
              // The balance hold: finished work waiting only for the client's balance, not active (founder, 10 Dec 2026).
              { id: "balance", label: "Waiting for balance", count: counts.balance },
              { id: "finished", label: "Finished", count: counts.finished },
              { id: "all", label: "All", count: counts.active + counts.balance + counts.finished },
              // Topic packages are deposits, not work in progress: their own tab, never in the others (founder, 7 Dec 2026).
              { id: "topics", label: "Topic packages", count: counts.topics },
              // Students registered before their topic is approved: no days count until Activate (founder, 11 Dec 2026).
              { id: "registration", label: "Registration", count: counts.registration },
            ]}
          />
        )}
        {view === "topics" || view === "registration" ? null : <ProjectsFilterBar facets={facets} />}

        {view === "topics" ? (
          <TopicPackagesPanel />
        ) : view === "registration" ? (
          <RegistrationPanel />
        ) : enriched.length === 0 ? (
          hasFilters ? (
            <EmptyState icon={LuSearchX} title="No projects match these filters" description="Try widening the date range or clearing a filter." />
          ) : (
            <EmptyState
              icon={LuFolderKanban}
              title="No projects yet"
              description="Projects will appear here when clients submit through the intake form, or when you create one manually."
            />
          )
        ) : (
          <div className="space-y-4">
            <ProjectsTable rows={enriched} />
            <Pagination page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
          </div>
        )}
      </div>
    </div>
  );
}
