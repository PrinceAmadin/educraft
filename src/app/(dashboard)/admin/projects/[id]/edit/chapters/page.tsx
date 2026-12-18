import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { rangeEditTarget } from "@/lib/services/range-edit";
import { DocumentEditorScreen } from "@/components/documents/editor/DocumentEditorScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit chapters" };

const num = (v: string | undefined) => (v && /^\d{1,2}$/.test(v) ? Number(v) : NaN);

/** Chapters from..to edited as one Word file; each changed chapter is saved as its new version. */
export default async function AdminRangeEditPage({ params, searchParams }: { params: { id: string }; searchParams: { from?: string; to?: string; back?: string } }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const from = num(searchParams.from);
  const to = num(searchParams.to);
  const target = await rangeEditTarget({ side: "ADMIN", userId: session.user.id }, params.id, from, to);
  if (!target) notFound();
  const code = encodeURIComponent(target.project.code);
  const api = `/api/admin/projects/${code}`;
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
      side="ADMIN"
      userId={session.user.id}
      api={api}
      backHref={searchParams.back === "qa" ? `/admin/qa/${code}` : `/admin/projects/${code}?tab=documents`}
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
