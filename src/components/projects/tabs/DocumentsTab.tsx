import { db } from "@/lib/db";
import type { ProjectDetail } from "@/lib/services/projects";
import type { DeliverableView } from "@/lib/services/deliverables";
import { clientProjectPath } from "@/lib/services/client-notify";
import { siteUrl } from "@/lib/site-url";
import { greetingName, toWaNumber } from "@/lib/whatsapp";
import { DeliverableReviewCard } from "@/components/projects/documents/DeliverableReviewCard";
import { AddDeliverableForm, ResearchShareControl } from "@/components/projects/documents/DocumentsControls";
import { formatDate } from "@/lib/utils";
import { hasPdf } from "@/lib/services/research-files";
import { currentOwnPages } from "@/lib/services/own-pages";
import { MIN_MERGE } from "@/lib/chapter-merge";
import { MergeChaptersControl } from "@/components/documents/MergeChaptersControl";
import { LuFileArchive } from "react-icons/lu";

const QA_PASSED = ["APPROVED", "BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED"];

function payState(p: ProjectDetail): string {
  if (p.isProBono) return "Pro bono: both payments count as paid.";
  const down = p.downpaymentStatus === "Verified" ? "Downpayment paid" : "Downpayment not paid";
  const bal = p.balanceStatus === "Verified" ? "balance paid" : "balance not paid";
  return `${down}, ${bal}.`;
}

/**
 * What the client downloads, managed by EduCraft: each chapter/document with
 * the upload waiting for review, what's released, and when the client may
 * download it. Plus the research papers, shared in the client's dashboard
 * instead of a Drive link.
 */
export async function DocumentsTab({
  project,
  deliverables,
  isSuperAdmin,
}: {
  project: ProjectDetail;
  deliverables: DeliverableView[];
  isSuperAdmin: boolean;
}) {
  const job = await db.researchJob.findUnique({
    where: { projectId: project.id },
    select: {
      status: true,
      releasedToClientAt: true,
      references: { where: { status: "KEPT" }, select: { pdfBlobPath: true, driveFileId: true } },
    },
  });
  const contact = {
    waNumber: toWaNumber(project.client.phone),
    fullName: project.client.fullName,
    clientId: project.client.clientId,
    documentsUrl: `${siteUrl()}${clientProjectPath(project.projectId, "documents")}`,
  };
  const canReleaseFinal = QA_PASSED.includes(project.status);
  const active = deliverables.filter((d) => !d.archived);
  const archived = deliverables.filter((d) => d.archived);
  const withPdf = job?.references.filter(hasPdf).length ?? 0;
  // Chapter review: a report the pipeline writes (its chapters carry a review state).
  const chapterReview = deliverables.some((d) => d.review != null);
  // The founder's own preliminary and supplementary pages, shown on the complete document.
  const ownPages = chapterReview ? await currentOwnPages(project.id) : {};
  // Merged download: every chapter of the order is choosable; the route builds approved-only or a working copy.
  const chapterNumbers = [...new Set(active.filter((d) => d.kind === "CHAPTER" && d.chapter != null).map((d) => d.chapter as number))].sort((a, b) => a - b);
  const mergeRuns: number[][] = [];
  for (const n of chapterNumbers) {
    const last = mergeRuns[mergeRuns.length - 1];
    if (last && last[last.length - 1] === n - 1) last.push(n);
    else mergeRuns.push([n]);
  }
  const runs = mergeRuns.filter((r) => r.length >= MIN_MERGE);
  // "Approved only" offers just the chapters that have an approved version (else the route refuses with a 409).
  const hasApproval = new Set(["APPROVED", "CHANGES_REQUESTED", "UPDATE_WAITING"]);
  const approvedNumbers = active
    .filter((d) => d.kind === "CHAPTER" && d.chapter != null && d.review && hasApproval.has(d.review.state))
    .map((d) => d.chapter as number);
  const approvedRuns = runs
    .flatMap((r) => {
      const parts: number[][] = [];
      for (const n of r) {
        if (!approvedNumbers.includes(n)) continue;
        const last = parts[parts.length - 1];
        if (last && last[last.length - 1] === n - 1) last.push(n);
        else parts.push([n]);
      }
      return parts;
    })
    .filter((r) => r.length >= MIN_MERGE);

  return (
    <div className="space-y-12">
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Chapters and documents</h2>
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">
            {chapterReview
              ? `Each chapter starts as an AI draft the specialist reviews in Word. You approve their version, or return it with correction notes. Only approved chapters reach the client${
                  deliverables.some((d) => d.access === "WITH_COMPLETE")
                    ? " (Chapters 1 and 2 on their own, the rest in the complete project, which is built from the approved chapters and opens at full payment)."
                    : ", each once it is paid for in full, and the complete document is built from the approved chapters."
                }`
              : "The worker uploads here and you release each one to the client or send it back with a note. A released item downloads once its payment is in."}{" "}
            {payState(project)}
          </p>
        </div>
        {chapterReview && runs.length > 0 ? (
          <MergeChaptersControl runs={runs} approvedRuns={approvedRuns} href={`/api/admin/projects/${encodeURIComponent(project.projectId)}/documents/merged`} variant="admin" />
        ) : null}
        <div className="divide-y divide-border/80">
          {active.map((d) => (
            <DeliverableReviewCard
              key={d.id}
              projectCode={project.projectId}
              deliverable={d}
              canReleaseFinal={canReleaseFinal}
              isSuperAdmin={isSuperAdmin}
              contact={contact}
              chapterReview={chapterReview}
              ownPages={d.kind === "FINAL" ? ownPages : undefined}
            />
          ))}
        </div>
        <AddDeliverableForm projectCode={project.projectId} isSuperAdmin={isSuperAdmin} />
        {archived.length > 0 ? (
          <details className="group">
            <summary className="cursor-pointer text-[13px] font-medium text-muted-foreground hover:text-foreground">
              Archived ({archived.length})
            </summary>
            <div className="mt-2 divide-y divide-border/80">
              {archived.map((d) => (
                <DeliverableReviewCard
                  key={d.id}
                  projectCode={project.projectId}
                  deliverable={d}
                  canReleaseFinal={canReleaseFinal}
                  isSuperAdmin={isSuperAdmin}
                  contact={contact}
                  chapterReview={chapterReview}
                />
              ))}
            </div>
          </details>
        ) : null}
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Research papers</h2>
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">
            Shared papers show in the client&apos;s Documents tab: the free PDFs download there, paywalled ones link to
            their DOI, and the reference list comes as a Word file. The Drive folder stays private.
          </p>
        </div>
        {!job ? (
          <p className="text-sm text-muted-foreground">No research has been run for this project.</p>
        ) : job.status !== "PASSED" ? (
          <p className="text-sm text-muted-foreground">The research step hasn&apos;t finished yet.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-foreground">
              <span className="font-mono">{job.references.length}</span> papers,{" "}
              <span className="font-mono">{withPdf}</span> with a free PDF.{" "}
              {job.releasedToClientAt ? (
                <span className="text-success">Shared with the client on {formatDate(job.releasedToClientAt)}.</span>
              ) : (
                <span className="text-muted-foreground">Not shared with the client.</span>
              )}
            </p>
            {withPdf > 0 ? (
              <a
                href={`/api/admin/projects/${encodeURIComponent(project.projectId)}/research/papers.zip`}
                download
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <LuFileArchive className="size-4" aria-hidden />
                Download all {withPdf} papers (zip)
              </a>
            ) : null}
            <ResearchShareControl
              projectCode={project.projectId}
              shared={Boolean(job.releasedToClientAt)}
              clientFirstName={greetingName(project.client.fullName)}
            />
          </div>
        )}
      </section>
    </div>
  );
}
