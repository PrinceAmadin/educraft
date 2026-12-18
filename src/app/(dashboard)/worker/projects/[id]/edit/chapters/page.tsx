import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getWorkerByUserId } from "@/lib/services/worker-portal";
import { rangeEditTarget } from "@/lib/services/range-edit";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit chapters" };

const num = (v: string | undefined) => (v && /^\d{1,2}$/.test(v) ? Number(v) : NaN);

/** The specialist edits Chapters from..to as one Word file; each changed chapter is sent as their new version. */
export default async function WorkerRangeEditPage({ params, searchParams }: { params: { id: string }; searchParams: { from?: string; to?: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const worker = await getWorkerByUserId(session.user.id);
  if (!worker) notFound();
  const from = num(searchParams.from);
  const to = num(searchParams.to);
  const target = await rangeEditTarget({ side: "WORKER", userId: session.user.id, workerId: worker.id }, params.id, from, to);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  const api = `/api/worker/projects/${code}`;
  return (
    <DocumentEditorScreen
      mode={{
        kind: "range",
        openHref: `${api}/documents/range?from=${from}&to=${to}`,
        saveHref: `${api}/documents/range`,
        from,
        to,
        bases: Object.fromEntries(target.chapters.map((c) => [String(c.number), c.latestVersionId])),
      }}
      side="WORKER"
      userId={session.user.id}
      api={api}
      backHref={`/worker/projects/${code}?tab=documents`}
      fileId=""
      fileName={`${target.project.code} Chapters ${from}-${to}.docx`}
      title={`Chapters ${from} to ${to}`}
      deliverableId={target.chapters[0]?.deliverableId ?? ""}
      latest={null}
      draft={null}
      refusal={target.refusal}
    />
  );
}
