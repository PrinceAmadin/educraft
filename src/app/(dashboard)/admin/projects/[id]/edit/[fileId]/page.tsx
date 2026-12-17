import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { editTarget } from "@/lib/services/document-drafts";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit document" };

/** Editing a chapter or document in HQ (the founder and the COO; the route rules decide who reaches it). */
export default async function AdminEditPage({ params, searchParams }: { params: { id: string; fileId: string }; searchParams: { from?: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const target = await editTarget({ side: "ADMIN", userId: session.user.id }, params.id, params.fileId);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  const backHref = searchParams.from === "qa" ? `/admin/qa/${code}` : `/admin/projects/${code}?tab=documents`;
  return (
    <DocumentEditorScreen
      side="ADMIN"
      userId={session.user.id}
      api={`/api/admin/projects/${code}`}
      backHref={backHref}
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
