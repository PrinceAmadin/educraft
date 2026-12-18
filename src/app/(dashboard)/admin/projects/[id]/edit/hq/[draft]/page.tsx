import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { hqDraftHref } from "@/lib/services/hq-draft";
import { hqEditTarget } from "@/lib/services/hq-edit";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit HQ's draft" };

/** HQ's own draft (paper, ENT report, deck) edited before it is handed in; saving files it as the next version. */
export default async function AdminHqEditPage({ params }: { params: { id: string; draft: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const target = await hqEditTarget({ side: "ADMIN", userId: session.user.id }, params.id, params.draft);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  const api = `/api/admin/projects/${code}`;
  return (
    <DocumentEditorScreen
      mode={{ kind: "hq", openHref: hqDraftHref(api, target.draft) }}
      side="ADMIN"
      userId={session.user.id}
      api={api}
      backHref={`/admin/projects/${code}`}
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
