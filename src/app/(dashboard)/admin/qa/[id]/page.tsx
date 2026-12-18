import { ProjectFileRow } from "@/components/documents/viewer/ProjectFileRow";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuArrowLeft, LuCircleAlert, LuCircleCheck, LuDownload, LuTriangleAlert } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { getQaReviewDetail } from "@/lib/services/operations/qa-reviews";
import { QaDecisionPanel } from "@/components/operations/QaDecisionPanel";
import { QaReadingSplit } from "@/components/operations/QaReadingSplit";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { viewerKind } from "@/lib/documents/viewer-kinds";
import { QaCorrectionPanel } from "@/components/operations/QaCorrectionPanel";
import { qaCorrectionView } from "@/lib/services/operations/qa-reviews";
import { QaStartReview } from "@/components/qa/QaStartReview";
import { StatusBadge } from "@/components/projects/StatusBadge";
import { buttonVariants } from "@/components/ui/button";
import { cn, deadlineInfo, formatDate, formatDateTime } from "@/lib/utils";
import { fileHref } from "@/lib/files/links";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const data = await getQaReviewDetail(params.id);
  return { title: data ? `QA · ${data.project.projectId}` : "QA review" };
}

const REFERENCING_LABELS: Record<string, string> = {
  APA_7TH: "APA 7th",
  APA_6TH: "APA 6th",
  HARVARD: "Harvard",
  IEEE: "IEEE",
  CHICAGO: "Chicago",
  MLA: "MLA",
  CUSTOM: "Custom",
};

/**
 * The inline QA review: the exact version under review, what HQ checked
 * itself, the project's other files, the two checklists and the decision.
 */
export default async function QaReviewPage({ params }: { params: { id: string } }) {
  const [data, session] = await Promise.all([getQaReviewDetail(params.id), auth()]);
  if (!data) notFound();

  const { project, checklist, checked, delivery, deliveryItems, underReview, draftChecks, deliversOnApproval, deliveryDone, deliveryTotal, submittedAt } = data;
  const review = project.qaReview;
  const deadline = project.internalDeadline ?? project.clientDeadline;
  const info = deadlineInfo(deadline);
  const reviewed = new Set(underReview.map((u) => u.file.id));
  const otherFiles = project.files.filter((f) => !reviewed.has(f.id));
  const routeBase = `/api/admin/projects/${encodeURIComponent(project.projectId)}`;
  // What the reader beside the checklist can open: files HQ holds, of a type it can show.
  const docs = underReview.flatMap((u) => {
    const href = u.file.storage === "PRIVATE_BLOB" && viewerKind(u.file.fileName) ? fileHref(u.file, routeBase) : null;
    return href ? [{ title: u.title, href, fileName: u.file.fileName }] : [];
  });
  const inReview = project.status === "IN_QA_REVIEW";
  // Phase 5: a report built from chapters is corrected through its chapters while QA reviews it.
  const correction = inReview ? await qaCorrectionView(project.id) : null;
  const submitted = project.status === "SUBMITTED";
  const reviewerLabel = review?.reviewerName ? (review.reviewerId === session?.user?.id ? "You" : review.reviewerName) : "Not yet assigned";
  const gatesRan = review != null && (review.formattingScore != null || review.structuralPass != null || review.referenceVerPass != null || review.voiceCheckPass != null);

  return (
    <div className="space-y-6">
      <Link href="/admin/qa" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:underline">
        <LuArrowLeft className="size-4" aria-hidden />
        QA queue
      </Link>

      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-xl font-bold tracking-tight text-foreground">{project.projectId}</h1>
              <StatusBadge status={project.status} />
              {project.revisionCount > 0 ? <span className="rounded-full bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold">Revision #{project.revisionCount}</span> : null}
              {review && review.round > 1 ? <span className="rounded-full bg-elevated px-2 py-0.5 text-xs font-medium text-muted-foreground">Review round {review.round}</span> : null}
            </div>
            <p className="mt-1 text-sm text-foreground">
              {project.client.fullName} · {project.client.department} · {project.service.serviceName}
              {project.projectTitle ? <span className="text-muted-foreground"> · {project.projectTitle}</span> : null}
            </p>
          </div>
          <Link href={`/admin/projects/${project.projectId}`} className="text-xs font-medium text-primary hover:underline">
            Full project →
          </Link>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl bg-zone p-4 text-sm sm:grid-cols-4">
          <Field label="Worker">{project.worker?.fullName ?? "—"}</Field>
          <Field label="Submitted">{submittedAt ? formatDateTime(submittedAt) : "—"}</Field>
          <Field label="Reviewer">
            {reviewerLabel}
            {review?.reviewerType === "WORKER" ? <span className="text-muted-foreground"> (junior)</span> : null}
          </Field>
          <Field label="Deadline">
            <span className={info.urgency === "overdue" ? "text-danger" : undefined}>
              {formatDate(deadline)}
              {info.daysLeft !== null ? ` · ${info.label}` : ""}
            </span>
          </Field>
          <Field label="Referencing">{project.referencingStyle ? REFERENCING_LABELS[project.referencingStyle] ?? project.referencingStyle : "—"}</Field>
          {project.chapterCount != null ? <Field label="Chapters">{String(project.chapterCount)}</Field> : null}
          {project.minimumPages ? <Field label="Min pages">{project.minimumPages}</Field> : null}
          <Field label="Delivery checks">
            <span className={cn("font-mono tabular-nums", deliveryDone === deliveryTotal ? "text-success" : "")}>
              {deliveryDone}/{deliveryTotal}
            </span>
          </Field>
        </dl>

        {project.specialInstructions ? (
          <div>
            <p className="meta-label">Special instructions</p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{project.specialInstructions}</p>
          </div>
        ) : null}
      </div>

      <QaReadingSplit docs={docs}>
      <div className={cn("grid gap-8 lg:grid-cols-[300px_1fr]", docs.length > 0 && "xl:grid-cols-1")}>
        <aside className={cn("space-y-6 lg:sticky lg:top-20 lg:self-start", docs.length > 0 && "xl:static")}>
          {underReview.length || project.status === "SUBMITTED" || project.status === "IN_QA_REVIEW" ? <UnderReview items={underReview} routeBase={routeBase} /> : null}

          <section>
            <h2 className="text-sm font-semibold text-foreground">What HQ checked</h2>
            {draftChecks.map((c) => (
              <DraftChecks key={c.title} title={c.title} items={c.items} />
            ))}
            {gatesRan && review ? (
              <ul className="mt-2 space-y-1 text-[13px]">
                {review.qualityScore != null ? (
                  <Gate label="Quality check" value={`${review.qualityScore} of ${review.qualityTotal ?? 89}${review.qualityPassed ? ", passed" : ", not passed"}`} />
                ) : null}
                <Gate
                  label="Formatting (Layer 1)"
                  value={review.formattingScore != null ? `${review.formattingScore} of 71 (${Math.round((review.formattingScore / 71) * 1000) / 10}%)` : null}
                />
                <Gate
                  label="Structure (Layer 3)"
                  value={review.structuralScore != null ? `${review.structuralScore} of 16` : review.structuralPass == null ? null : review.structuralPass ? "Pass" : "Fail"}
                />
                <Gate label="References (Layer 2b)" value={review.referenceVerPass == null ? null : review.referenceVerPass ? "Pass" : "Fail"} />
                <Gate label="Voice (Layer 2a)" value={review.voiceCheckPass == null ? null : review.voiceCheckPass ? "Pass" : "Fail"} />
                {review.tier3Triggered ? <li className="text-gold">Tier 3 reference check was triggered for this project.</li> : null}
                {review.qualityScore != null ? (
                  <li>
                    <Link href={`/admin/projects/${project.projectId}?tab=report`} className="text-xs font-medium text-primary hover:underline">
                      Full quality report →
                    </Link>
                  </li>
                ) : null}
              </ul>
            ) : draftChecks.length ? null : (
              <p className="mt-2 text-[13px] text-muted-foreground">
                HQ has no checks of its own for this work, so it rests on your review.{project.supervisorHighRisk ? " The supervisor is marked high risk: check the references with extra care." : ""}
              </p>
            )}
          </section>

          {otherFiles.length > 0 ? (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-foreground">Other files on this project ({otherFiles.length})</summary>
              <FileList files={otherFiles} routeBase={routeBase} />
            </details>
          ) : null}
        </aside>

        <section>
          {correction ? (
            <div className="mb-6">
              <QaCorrectionPanel projectCode={project.projectId} chapters={correction.chapters} stale={correction.stale} />
            </div>
          ) : null}
          {inReview ? (
            <QaDecisionPanel projectCode={project.projectId} def={checklist} items={deliveryItems} delivers={deliversOnApproval} initialChecked={checked} initialDelivery={delivery} initialNotes={project.qaNotes} />
          ) : submitted ? (
            <div className="space-y-4">
              <QaStartReview projectCode={project.projectId} />
              <p className="text-[13px] text-muted-foreground">
                {review?.reviewerName ? `Assigned to ${reviewerLabel}. ` : "Nobody has been assigned yet. "}
                To hand it to a junior reviewer instead, use Assign on the <Link href="/admin/qa" className="text-primary hover:underline">queue</Link>.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-zone p-4 text-sm">
              <p className="font-medium text-foreground">This project is not in QA: it is {project.status.replace(/_/g, " ").toLowerCase()}.</p>
              {review?.decision ? (
                <p className="mt-1 text-muted-foreground">
                  Last decision: {review.decision.replace(/_/g, " ").toLowerCase()}
                  {review.completedAt ? ` on ${formatDateTime(review.completedAt)}` : ""}
                  {review.reviewerName ? ` by ${review.reviewerName}` : ""}.
                </p>
              ) : null}
              <Link href={`/admin/projects/${project.projectId}`} className="mt-2 inline-flex text-sm font-medium text-primary hover:underline">
                Open the project
              </Link>
            </div>
          )}
        </section>
      </div>
      </QaReadingSplit>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="meta-label">{label}</dt>
      <dd className="mt-0.5 text-foreground">{children}</dd>
    </div>
  );
}

function Gate({ label, value }: { label: string; value: string | null }) {
  const ok = value != null && value !== "Fail";
  return (
    <li className="flex items-center gap-2">
      <span className={cn("size-1.5 rounded-full", value == null ? "bg-border" : ok ? "bg-success" : "bg-danger")} aria-hidden />
      <span className="text-foreground">{label}:</span>
      <span className={cn(value == null ? "text-muted-foreground" : ok ? "text-success" : "text-danger")}>{value ?? "not run"}</span>
    </li>
  );
}

type ListedFile = { id: string; fileName: string; fileUrl: string; storage: string; createdAt: Date };

const BY_LABEL = { specialist: "the specialist", office: "the office", HQ: "HQ, after its quality check" } as const;

/** Exactly what the decision is about: the newest version of each finished part. */
function UnderReview({ items, routeBase }: { items: { title: string; version: number; by: keyof typeof BY_LABEL; note: string | null; file: ListedFile }[]; routeBase: string }) {
  return (
    <section>
      <h2 className="text-sm font-semibold text-foreground">Read this</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">No finished document is waiting here. Send the work back with a note, or upload it on the project&apos;s Documents tab.</p>
      ) : (
        <ul className="mt-2 space-y-4">
          {items.map((u) => {
            const href = fileHref(u.file, routeBase);
            return (
              <li key={u.file.id} className="text-sm">
                <p className="font-medium text-foreground">{u.title}</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  Version {u.version}, sent by {BY_LABEL[u.by]} on {formatDateTime(u.file.createdAt)}
                </p>
                {u.note ? <p className="mt-1 whitespace-pre-wrap text-[13px] text-foreground">{u.note}</p> : null}
                {href ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {u.file.storage === "PRIVATE_BLOB" ? (
                      <ViewLink href={href} title={u.title} fileName={u.file.fileName} editHref={`${routeBase.replace(/^\/api/, "")}/edit/${u.file.id}?from=qa`} className={cn(buttonVariants({ size: "sm" }), "h-11")} />
                    ) : null}
                    <a href={href} target={u.file.storage === "PRIVATE_BLOB" ? undefined : "_blank"} rel="noopener noreferrer" className={cn(buttonVariants({ size: "sm", variant: "outline" }), "h-11")}>
                      <LuDownload className="size-4" aria-hidden />
                      Download
                      <span className="sr-only"> {u.title}</span>
                    </a>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-danger">Unsafe link hidden</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DraftChecks({ title, items }: { title: string; items: { title: string; status: string; summary: string }[] }) {
  const failed = items.filter((i) => i.status === "FAIL").length;
  return (
    <details className="mt-2 text-[13px]" open={failed > 0}>
      <summary className="cursor-pointer text-foreground">
        {title} as HQ wrote it: {failed ? `${failed} of ${items.length} checks failed` : `all ${items.length} checks passed`}
      </summary>
      <ul className="mt-2 space-y-2">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-2">
            {i.status === "FAIL" ? (
              <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Failed" />
            ) : i.status === "WARN" ? (
              <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-label="To look at" />
            ) : (
              <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-label="Passed" />
            )}
            <span className="min-w-0">
              <span className="text-foreground">{i.title}</span>
              <span className="block text-muted-foreground">{i.summary}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function FileList({ files, routeBase }: { files: ListedFile[]; routeBase: string }) {
  return (
        <ul className="mt-2 space-y-1.5">
          {files.map((f) => (
            <li key={f.id}>
              <ProjectFileRow file={f} routeBase={routeBase} />
              <p className="pl-8 text-[11px] text-subtle">{formatDate(f.createdAt)}</p>
            </li>
          ))}
        </ul>
  );
}
