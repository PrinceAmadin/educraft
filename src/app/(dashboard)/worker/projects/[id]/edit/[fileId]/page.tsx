import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getWorkerByUserId } from "@/lib/services/worker-portal";
import { editTarget } from "@/lib/services/document-drafts";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit document" };

/** The specialist edits their chapter or document in HQ; it is sent as an upload, never straight to the client. */
export default async function WorkerEditPage({ params }: { params: { id: string; fileId: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const worker = await getWorkerByUserId(session.user.id);
  if (!worker) notFound();
  const target = await editTarget({ side: "WORKER", userId: session.user.id, workerId: worker.id }, params.id, params.fileId);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  return (
    <DocumentEditorScreen
      side="WORKER"
      userId={session.user.id}
      api={`/api/worker/projects/${code}`}
      backHref={`/worker/projects/${code}?tab=documents`}
      fileId={target.file.id}
      fileName={target.file.fileName}
      title={target.deliverable.title}
      deliverableId={target.deliverable.id}
      latest={target.latest}
      draft={target.draft}
      refusal={target.refusal}
    />
  );
}
