import type { Metadata } from "next";
import { LuFolderKanban, LuInbox } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { WORKER_FINISHED_PAGE, getWorkerByUserId, listWorkerProjects, type WorkerProjectView } from "@/lib/services/worker-portal";
import { WorkerAssignmentList } from "@/components/worker/WorkerAssignmentList";
import { ListViewTabs } from "@/components/shared/ListViewTabs";
import { EmptyState } from "@/components/shared/EmptyState";

export const metadata: Metadata = { title: "My projects" };
export const dynamic = "force-dynamic";

/** Every sentence on this page. */
const TEXT = {
  active: "Your work still to do, soonest deadline first.",
  finished: "Delivered, completed or closed work, latest first.",
  finishedCapped: (shown: number, total: number) => `Showing the latest ${shown} of ${total}.`,
  noActive: { title: "Nothing to work on right now", description: "New assignments will appear here." },
  noFinished: { title: "No finished projects yet", description: "Delivered work moves here." },
} as const;

export default async function WorkerProjectsPage({ searchParams }: { searchParams: { view?: string } }) {
  const session = await auth();
  const worker = session?.user ? await getWorkerByUserId(session.user.id) : null;
  if (!worker) {
    return <EmptyState icon={LuInbox} title="No worker profile" description="Contact an admin to get set up." />;
  }

  const view: WorkerProjectView = searchParams.view === "finished" ? "finished" : "active";
  const { rows, counts } = await listWorkerProjects(worker.id, view);
  const empty = view === "finished" ? TEXT.noFinished : TEXT.noActive;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">My projects</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {TEXT[view]}
          {view === "finished" && counts.finished > WORKER_FINISHED_PAGE ? ` ${TEXT.finishedCapped(WORKER_FINISHED_PAGE, counts.finished)}` : ""}
        </p>
      </div>
      <ListViewTabs
        basePath="/worker/projects"
        current={view}
        tabs={[
          { id: "active", label: "Active", count: counts.active },
          { id: "finished", label: "Finished", count: counts.finished },
        ]}
      />
      {rows.length === 0 ? (
        <EmptyState icon={LuFolderKanban} title={empty.title} description={empty.description} />
      ) : (
        <WorkerAssignmentList rows={rows} />
      )}
    </div>
  );
}
