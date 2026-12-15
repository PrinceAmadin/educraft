import { reportReviewSummary } from "@/components/generation/report-review-summary";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LuFile, LuDownload, LuTriangleAlert } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { getWorkerAssignment, getWorkerByUserId } from "@/lib/services/worker-portal";
import { canSubmitDeliverable, listDeliverablesForWorker, whySubmitClosed } from "@/lib/services/deliverables";
import { ensureChapterDrafts } from "@/lib/services/chapter-review";
import { approvedVersion, CHAPTER_REVIEW_TEXT } from "@/lib/chapter-review";
import { OrderDetailsNotice } from "@/components/projects/OrderDetailsNotice";
import { fileHref } from "@/lib/files/links";
import { WorkerAssignmentActions } from "@/components/worker/WorkerAssignmentActions";
import { ResearchPanel } from "@/components/worker/ResearchPanel";
import { WorkerDeliverablesPanel } from "@/components/worker/WorkerDeliverablesPanel";
import { DataPauseReviewCard } from "@/components/worker/DataPauseReviewCard";
import { getWorkerPauseView } from "@/lib/services/data-pause";
import { SecondaryDataCard } from "@/components/projects/mode/SecondaryDataCard";
import { QuestionnaireCard } from "@/components/questionnaire/QuestionnaireCard";
import { getQuestionnaireCard } from "@/lib/services/questionnaire";
import { secondaryDataStatus } from "@/lib/services/secondary-data";
import { GenerationDashboard } from "@/components/generation/GenerationDashboard";
import { QualityGatePanel } from "@/components/generation/QualityGatePanel";
import { PreliminaryPagesCard } from "@/components/generation/PreliminaryPagesCard";
import { getPreliminaryPagesView } from "@/lib/services/preliminary-pages";
import { generationDashboardFor } from "@/lib/services/generation-dashboard";
import { approvedAimAndObjectives } from "@/lib/research/source-stage-actions";
import { ApprovedAimObjectives } from "@/components/projects/mode/ApprovedAimObjectives";
import { deriveResearchPanelGenerationState } from "@/lib/generation/research-panel-state";
import { ProjectTabs } from "@/components/projects/ProjectTabs";
import { StatusBadge } from "@/components/projects/StatusBadge";
import { EmptyState } from "@/components/shared/EmptyState";
import { LuInbox } from "react-icons/lu";
import { formatDate, formatDateTime, formatNaira } from "@/lib/utils";
import { WRITTEN_PAPERS_TEXT, writtenPapers } from "@/lib/publication/paper-list";
import { deadlineView } from "@/lib/project-display";
import { isPublicationService } from "@/lib/publication-pricing";
import { isFinishedWork } from "@/lib/deliverables";
import { PapersCard } from "@/components/publication/PapersCard";
import { EntReportCard } from "@/components/ent/EntReportCard";
import { FormattingCard } from "@/components/formatting/FormattingCard";
import { formatTierFor } from "@/lib/formatting/rules";
import { isEntService } from "@/lib/ent/ent-rules";
import { PresentationCard } from "@/components/presentation/PresentationCard";
import { hasDeckTab } from "@/lib/presentation/deck-plan";
import { CorrectionsReceived } from "@/components/corrections/CorrectionsReceived";
import { listStaffCorrections } from "@/lib/services/corrections/staff-view";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: { id: string };
}): Promise<Metadata> {
  return { title: `Assignment · ${params.id}` };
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

export default async function WorkerAssignmentPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { tab?: string };
}) {
  const session = await auth();
  const worker = session?.user ? await getWorkerByUserId(session.user.id) : null;
  if (!worker) {
    return <EmptyState icon={LuInbox} title="No worker profile" description="Contact an admin." />;
  }

  const project = await getWorkerAssignment(worker.id, params.id);
  if (!project) notFound();

  const { pause: clockStop, deadline, info, finished } = deadlineView(project);
  const clientFiles = project.files.filter((f) => f.category === "from_client" || f.category === "department_outline" || f.category === "manuscript");
  // Links pasted before uploads existed; new work lives in Documents.
  const earlierLinks = project.files.filter((f) => f.category === "from_worker" && !f.deliverableId);
  const showRevisionFeedback = project.status === "REVISION_NEEDED" && project.qaNotes;
  const routeBase = `/api/worker/projects/${encodeURIComponent(project.projectId)}`;
  // A publication paper is written from an existing report that already holds every source: no research step.
  const publication = isPublicationService(project.service.serviceCode);
  // D4: the report waits here for the client's data; the worker checks it (and may add their own).
  // D5: Mode 5 projects get their dataset fetched from the World Bank and the CBN once Chapter 3 is written.
  // D6: the report's live dashboard (null for anything that is not a written report).
  const [pause, secondary, dashboard, approvedAim, questionnaire, corrections] = await Promise.all([
    getWorkerPauseView(worker.id, project.projectId),
    secondaryDataStatus(project.id, project.projectId),
    // A specialist sees where the report's run stands, without the founder's and the COO's buttons (D9).
    generationDashboardFor(project.id, "worker"),
    // The approved aim and objectives, so a chapter corrected in Word keeps them word for word.
    approvedAimAndObjectives(project.id).catch(() => null),
    // Mode 2: the questionnaire the specialist writes for the study.
    getQuestionnaireCard(project.id).catch(() => null),
    // Correction Arm: the supervisor's corrections the client sent from their dashboard.
    listStaffCorrections(project.id).catch(() => []),
  ]);
  // D7b: the preliminary pages the report carries, read-only for the specialist (no staff names, no QA-copy note).
  const prelimView = dashboard ? await getPreliminaryPagesView(project.id).catch(() => null) : null;
  const prelims =
    prelimView?.applies && prelimView.pages
      ? { ...prelimView, pages: { ...prelimView.pages, editedBy: null }, qaCopyOlder: null }
      : null;
  const renderedAt = new Date().toISOString();
  const pauseCard = pause ? (
    // The file count is in the key: files added from the D6 banner remount the card with the new list.
    <DataPauseReviewCard key={`${pause.id}-${pause.status}-${pause.round}-${pause.files.length}`} initial={pause} actionEndpoint={`${routeBase}/data-pause`} uploadEndpoint={`${routeBase}/upload`} />
  ) : null;
  const questionnaireCard = questionnaire?.eligible ? (
    <QuestionnaireCard initial={questionnaire} endpoint={`${routeBase}/questionnaire`} filesBase={routeBase} />
  ) : null;
  const secondaryCard = secondary.eligible ? (
    <SecondaryDataCard initial={secondary} endpoint={`${routeBase}/generation/fetch-secondary-data`} uploadEndpoint={`${routeBase}/generation/upload-secondary-data`} companyEndpoint={`${routeBase}/generation/company-data`} filesBase={routeBase} />
  ) : null;

  // Chapter review: a finished chapter with no AI draft gets one now (normally made when it was written).
  if (dashboard) await ensureChapterDrafts(project.id).catch((error) => console.warn("[chapter review] drafts not checked", error instanceof Error ? error.message : error));
  const [listed, papers] = await Promise.all([listDeliverablesForWorker(project.id), writtenPapers(project.id)]);
  const chapterReview = listed.some((d) => d.review);
  const deliverables = listed.map((d) => {
    let open = canSubmitDeliverable(d.kind, project.status);
    let closedReason = open ? null : whySubmitClosed(d.kind, project.status);
    // The complete project is built from the approved chapters; a chapter is uploaded once the AI has written it.
    if (chapterReview && d.kind === "FINAL") {
      open = false;
      closedReason = CHAPTER_REVIEW_TEXT.finalByHandRefused;
    } else if (d.review?.state === "WRITING") {
      open = false;
      // Chapter gate: written, and being checked (or written again after its check) before the draft comes.
      closedReason =
        d.aiText?.stage === "checking" && d.chapter
          ? CHAPTER_REVIEW_TEXT.check.beingChecked(d.chapter)
          : d.aiText?.stage === "rewriting" && d.chapter
            ? CHAPTER_REVIEW_TEXT.check.beingRewritten(d.chapter)
            : CHAPTER_REVIEW_TEXT.specialistLine.WRITING;
    }
    return {
      id: d.id,
      title: d.title,
      kind: d.kind,
      status: d.status,
      versions: d.versions,
      canSubmit: open,
      closedReason,
      goesToQa: !chapterReview && isFinishedWork(d) && (project.status === "IN_PROGRESS" || project.status === "REVISION_NEEDED"),
      review: d.review,
      chapter: d.chapter,
      aiText: d.aiText,
      fix: d.fix,
    };
  });
  // The complete report opens for the specialist once every chapter has an approved version.
  const reviewChapters = listed.filter((d) => d.review && d.chapter != null);
  const reportReview = reviewChapters.length
    ? { audience: "specialist" as const, ...reportReviewSummary(reviewChapters) }
    : null;

  return (
    <div className="space-y-5">
      <Link
        href="/worker/projects"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        My projects
      </Link>

      <div className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-xl font-bold tracking-tight text-foreground">
            {project.projectId}
          </h1>
          <StatusBadge status={project.status} />
          {project.revisionCount > 0 ? (
            <span className="rounded-full bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold">
              Revision #{project.revisionCount}
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-foreground">
          {project.service.serviceName}
          {project.projectTitle ? (
            <span className="text-muted-foreground"> · {project.projectTitle}</span>
          ) : null}
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-3">
          <Field label="Department">
            {project.client.department}
            {project.client.university?.abbreviation
              ? ` · ${project.client.university.abbreviation}`
              : ""}
          </Field>
          <Field label={finished?.kind === "delivered" ? "Delivered" : "Deadline"}>
            <span className={!clockStop && info.urgency === "overdue" ? "text-danger font-medium" : undefined}>
              {finished ? finished.label : formatDate(deadline)}
              {!finished && !clockStop && info.daysLeft !== null ? ` · ${info.label}` : ""}
            </span>
            {clockStop ? (
              <span className="mt-1 block text-xs text-info">
                {clockStop.label} · {clockStop.detail.toLowerCase()}. The date moves on by the days paused.
              </span>
            ) : null}
          </Field>
          {project.expressWorkerShare && project.expressWorkerShare > 0 ? (
            <Field label="Express bonus">
              <span className="font-mono tabular-nums">{formatNaira(project.expressWorkerShare)}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {project.expressOnTime === true
                  ? "Earned: you handed it in by the express date. Paid with this job."
                  : project.expressOnTime === false
                    ? "Missed: it was handed in after the express date."
                    : project.expressDueAt
                      ? `Hand the work in by ${formatDateTime(project.expressDueAt)} to earn it.`
                      : "The express clock starts when the client pays."}
              </span>
            </Field>
          ) : null}
          {project.referencingStyle ? (
            <Field label="Referencing">
              {REFERENCING_LABELS[project.referencingStyle] ?? project.referencingStyle}
            </Field>
          ) : null}
          {project.chapterCount != null ? (
            <Field label="Chapters">{String(project.chapterCount)}</Field>
          ) : null}
          {project.minimumPages ? <Field label="Min pages">{project.minimumPages}</Field> : null}
          {project.supervisorName ? (
            <Field label="Supervisor">{project.supervisorName}</Field>
          ) : null}
          {project.otherSupervisors ? <Field label="Co-supervisor">{project.otherSupervisors}</Field> : null}
        </dl>
      </div>

      {showRevisionFeedback ? (
        <div className="rounded-2xl bg-danger/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-danger">
            <LuTriangleAlert className="size-4" aria-hidden />
            QA feedback — revision needed
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{project.qaNotes}</p>
        </div>
      ) : null}

      {dashboard ? (
        // D6: the pause lives on the Report tab; this line makes sure the worker sees that the client sent files.
        pause?.status === "SUBMITTED" ? (
          <a href="?tab=report" className="flex items-center gap-2 rounded-2xl bg-gold/10 p-4 text-sm font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none">
            <LuTriangleAlert className="size-4 shrink-0 text-gold" aria-hidden />
            The client sent data files — check them in Report.
          </a>
        ) : null
      ) : (
        pauseCard
      )}

      <WorkerAssignmentActions projectCode={project.projectId} status={project.status} />

      <ProjectTabs
        initial={searchParams.tab}
        tabs={[
          {
            id: "brief",
            label: "Brief",
            content: (
              <div className="space-y-5">
                <OrderDetailsNotice
                  audience="worker"
                  additionalData={project.additionalData}
                  client={{ ...project.client, phone: "", email: null }}
                  universityName={project.client.university?.name ?? ""}
                />
                {project.departmentOutline || project.specialInstructions ? (
                  <section className="surface p-4">
                    <h2 className="text-sm font-semibold text-foreground">Requirements</h2>
                    {project.departmentOutline ? (
                      <div className="mt-2">
                        <p className="meta-label">Department outline</p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{project.departmentOutline}</p>
                      </div>
                    ) : null}
                    {project.specialInstructions ? (
                      <div className="mt-3">
                        <p className="meta-label">Special instructions</p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{project.specialInstructions}</p>
                      </div>
                    ) : null}
                  </section>
                ) : null}
                {publication ? (
                  <section className="surface p-4">
                    <h2 className="text-sm font-semibold text-foreground">{WRITTEN_PAPERS_TEXT.briefHeading}</h2>
                    <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{WRITTEN_PAPERS_TEXT.briefBody}</p>
                  </section>
                ) : null}
                <FileGroup title="From client" files={clientFiles} routeBase={routeBase} emptyHint="No files from the client." />
                {project.qaNotes && !showRevisionFeedback ? (
                  <section className="surface p-4">
                    <h2 className="text-sm font-semibold text-foreground">QA feedback</h2>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{project.qaNotes}</p>
                  </section>
                ) : null}
              </div>
            ),
          },
          ...(hasDeckTab(project.service.serviceCode, project.service.intakeFormTemplate, project.parentProjectId)
            ? [{ id: "presentation", label: "Presentation", content: <PresentationCard projectCode={project.projectId} endpoint={`${routeBase}/presentation`} specialist /> }]
            : []),
          ...(formatTierFor(project.service.serviceCode)
            ? [{ id: "formatting", label: formatTierFor(project.service.serviceCode) === "FORMAT_ONLY" ? "Formatting" : "Editing & formatting", content: <FormattingCard endpoint={`${routeBase}/formatting`} /> }]
            : []),
          ...(isEntService(project.service.serviceCode)
            ? [{ id: "ent", label: "ENT report", content: <EntReportCard projectCode={project.projectId} endpoint={`${routeBase}/ent`} specialist /> }]
            : []),
          ...(publication
            ? [{ id: "papers", label: "Papers", content: <PapersCard projectCode={project.projectId} endpoint={`${routeBase}/papers`} specialist /> }]
            : [
          {
            id: "research",
            label: "Research",
            content: (
              <div className="space-y-8">
                <ResearchPanel projectCode={project.projectId} generationState={deriveResearchPanelGenerationState(dashboard)} />
                {dashboard ? null : questionnaireCard}
                {dashboard ? null : secondaryCard}
              </div>
            ),
          },
              ]),
          ...(dashboard
            ? [
                {
                  id: "report",
                  label: pause?.status === "SUBMITTED" ? "Report · data to check" : "Report",
                  content: (
                    <div className="space-y-8">
                      {approvedAim ? <ApprovedAimObjectives aim={approvedAim.aim} objectives={approvedAim.objectives} /> : null}
                      <GenerationDashboard
                        initial={dashboard}
                        renderedAt={renderedAt}
                        streamUrl={`${routeBase}/generation/progress`}
                        uploadEndpoint={`${routeBase}/upload`}
                        actionEndpoint={`${routeBase}/data-pause`}
                        downloadUrl={`${routeBase}/documents/docx`}
                        review={reportReview}
                      />
                      <QualityGatePanel key={dashboard.run?.gateRanAt ?? "not-run"} endpoint={`${routeBase}/quality`} canRegenerate={false} />
                      {prelims ? <PreliminaryPagesCard initial={prelims} readOnly /> : null}
                      {questionnaireCard}
                      {pauseCard}
                      {secondaryCard}
                    </div>
                  ),
                },
              ]
            : []),
          ...(corrections.length
            ? [
                {
                  id: "corrections",
                  label: `Corrections (${corrections.length})`,
                  content: <CorrectionsReceived submissions={corrections} filesBase={`${routeBase}/files`} decideUrl={`${routeBase}/corrections/decide`} />,
                },
              ]
            : []),
          {
            id: "documents",
            label: "Documents",
            content: (
              <div className="space-y-8">
                {papers.length ? (
                  <section className="space-y-3" aria-labelledby="papers-to-correct">
                    <div>
                      <h2 id="papers-to-correct" className="text-base font-semibold text-foreground">
                        {WRITTEN_PAPERS_TEXT.heading}
                      </h2>
                      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{WRITTEN_PAPERS_TEXT.intro}</p>
                    </div>
                    <ul className="divide-y divide-border/60">
                      {papers.map((p) => (
                        <li key={p.paper} className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div className="min-w-0">
                            <p className="meta-label">Paper {p.paper}</p>
                            <p className="text-sm font-medium text-foreground">{p.title}</p>
                          </div>
                          <a
                            href={`/api/worker/projects/${encodeURIComponent(project.projectId)}/papers/${p.paper}/docx`}
                            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary hover:bg-zone"
                          >
                            <LuDownload className="h-4 w-4" aria-hidden />
                            {WRITTEN_PAPERS_TEXT.download}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <WorkerDeliverablesPanel
                  projectCode={project.projectId}
                  deliverables={deliverables}
                  intro={
                    publication
                      ? WRITTEN_PAPERS_TEXT.uploadIntro
                      : formatTierFor(project.service.serviceCode) === "FORMAT_ONLY"
                        ? "Upload the finished Word file here. HQ checks it against the formatting rules and the client's own words before it goes to the QA review."
                        : formatTierFor(project.service.serviceCode)
                          ? "Upload the finished Word file here. HQ checks the layout, the writing and the references, and shows you what changed against the client's file, before it goes to the QA review."
                          : undefined
                  }
                />
                {earlierLinks.length > 0 ? (
                  <FileGroup title="Earlier submissions (links)" files={earlierLinks} routeBase={routeBase} emptyHint="" />
                ) : null}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="meta-label">
        {label}
      </dt>
      <dd className="mt-0.5 text-foreground">{children}</dd>
    </div>
  );
}

function FileGroup({
  title,
  files,
  routeBase,
  emptyHint,
}: {
  title: string;
  files: { id: string; fileName: string; fileUrl: string; storage: string; createdAt: Date }[];
  routeBase: string;
  emptyHint: string;
}) {
  return (
    <div className="surface p-4">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {files.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {files.map((f) => {
            const href = fileHref(f, routeBase);
            return (
              <li key={f.id}>
                {href ? (
                  <a
                    href={href}
                    target={f.storage === "PRIVATE_BLOB" ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 rounded-md p-1.5 text-sm text-foreground transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none"
                  >
                    <LuFile className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{f.fileName}</span>
                    <LuDownload className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </a>
                ) : (
                  <p className="flex items-center gap-2 p-1.5 text-sm text-foreground">
                    <LuFile className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{f.fileName}</span>
                    <span className="text-xs text-danger">Unsafe link hidden</span>
                  </p>
                )}
                <p className="pl-8 text-[11px] text-subtle">{formatDate(f.createdAt)}</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
