import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getWorkerByUserId } from "@/lib/services/worker-portal";
import { hqDraftHref } from "@/lib/services/hq-draft";
import { hqEditTarget } from "@/lib/services/hq-edit";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit HQ's draft" };

/** The specialist edits HQ's draft before handing it in; it is sent as their version, never straight to the client. */
export default async function WorkerHqEditPage({ params }: { params: { id: string; draft: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const worker = await getWorkerByUserId(session.user.id);
  if (!worker) notFound();
  const target = await hqEditTarget({ side: "WORKER", userId: session.user.id, workerId: worker.id }, params.id, params.draft);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  const api = `/api/worker/projects/${code}`;
  return (
    <DocumentEditorScreen
      mode={{ kind: "hq", openHref: hqDraftHref(api, target.draft) }}
      side="WORKER"
      userId={session.user.id}
      api={api}
      backHref={`/worker/projects/${code}`}
      fileId=""
      fileName={target.fileName}
      title={target.deliverable.title}
      deliverableId={target.deliverable.id}
      latest={target.latest}
      draft={null}
      refusal={target.refusal}
    />
  );
}
