import { reportReviewSummary } from "@/components/generation/report-review-summary";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { canVerifyPayments } from "@/lib/rbac";
import { getProjectDetail } from "@/lib/services/projects";
import { listAllocatableAmbassadors } from "@/lib/services/ambassador-commission";
import { listRepriceServices } from "@/lib/services/finance/reprice";
import { ProjectDetailHeader } from "@/components/projects/ProjectDetailHeader";
import { ProjectTestControls } from "@/components/cleanup/ProjectTestControls";
import { displayNameOf } from "@/lib/services/project-cleanup";
import { mayFlagTestProjects, mayUnflag } from "@/lib/project-cleanup";
import { NextStepCard } from "@/components/projects/handoff/NextStepCard";
import { nextActionFor } from "@/lib/services/next-action";
import { allowedTransitions, toCandidate } from "@/lib/pipeline";
import { ProjectTabs, type ProjectTab } from "@/components/projects/ProjectTabs";
import { RequirementsTab } from "@/components/projects/tabs/RequirementsTab";
import { TimelineTab } from "@/components/projects/tabs/TimelineTab";
import { FinancialsTab } from "@/components/projects/tabs/FinancialsTab";
import { FilesTab } from "@/components/projects/tabs/FilesTab";
import { NotesTab } from "@/components/projects/tabs/NotesTab";
import { ClientMessagesTab } from "@/components/projects/tabs/ClientMessagesTab";
import { DocumentsTab } from "@/components/projects/tabs/DocumentsTab";
import { PapersCard } from "@/components/publication/PapersCard";
import { PresentationCard } from "@/components/presentation/PresentationCard";
import { TopicReviewCard } from "@/components/projects/TopicReviewCard";
import { RegistrationCard } from "@/components/projects/RegistrationCard";
import { getRegistrationView } from "@/lib/services/registration-view";
import { isOpenRegistration } from "@/lib/registration/rules";
import { TopicChangesCard } from "@/components/projects/TopicChangesCard";
import { StartOnTrust } from "@/components/projects/StartOnTrust";
import { TRUST_REASON_MIN, trustRefusals } from "@/lib/trust";
import { hasDeckTab } from "@/lib/presentation/deck-plan";
import { isPublicationService } from "@/lib/publication-pricing";
import { isEntService } from "@/lib/ent/ent-rules";
import { EntReportCard } from "@/components/ent/EntReportCard";
import { FormattingCard } from "@/components/formatting/FormattingCard";
import { formatTierFor } from "@/lib/formatting/rules";
import { OpsOverview } from "@/components/operations/OpsOverview";
import { CooActions, type TransitionOption } from "@/components/operations/CooActions";
import { NotesTimeline } from "@/components/operations/NotesTimeline";
import { SupervisorCorrectionsPanel } from "@/components/operations/SupervisorCorrectionsPanel";
import { CorrectionsReceived } from "@/components/corrections/CorrectionsReceived";
import { listStaffCorrections } from "@/lib/services/corrections/staff-view";
import { listDeliverablesForAdmin } from "@/lib/services/deliverables";
import { ensureChapterDrafts } from "@/lib/services/chapter-review";
import { approvedVersion } from "@/lib/chapter-review";
import { getResearchSummary } from "@/lib/services/research-summary";
import { getProjectOps } from "@/lib/services/operations/project-ops";
import { getExpectedHours } from "@/lib/services/operations/pipeline";
import { firstName, formatNaira } from "@/lib/utils";
import Link from "next/link";
import { BalanceHoldCard } from "@/components/projects/BalanceHoldCard";
import { BALANCE_HOLD_TEXT, amountOwedAtHold, balanceHoldView, canDeliverWithoutBalance } from "@/lib/balance-hold";
import { AddPapers } from "@/components/publication/AddPapers";
import { PAPERS_ORDER_TEXT, paysOnce } from "@/lib/publication/papers-order-rules";
import { papersOffer } from "@/lib/services/publication/papers-order";
import { remindersSent } from "@/lib/services/balance-hold";
import { effectiveRole } from "@/lib/rbac";
import { db } from "@/lib/db";
import { ModeCard } from "@/components/projects/mode/ModeCard";
import { DataPauseReviewCard } from "@/components/worker/DataPauseReviewCard";
import { getAdminPauses, supplierSwitchOf } from "@/lib/services/data-pause";
import { DataSupplierSwitch } from "@/components/projects/mode/DataSupplierSwitch";
import { SecondaryDataCard } from "@/components/projects/mode/SecondaryDataCard";
import { QuestionnaireCard } from "@/components/questionnaire/QuestionnaireCard";
import { getQuestionnaireCard } from "@/lib/services/questionnaire";
import { secondaryDataStatus } from "@/lib/services/secondary-data";
import { GenerationDashboard } from "@/components/generation/GenerationDashboard";
import { QualityGatePanel } from "@/components/generation/QualityGatePanel";
import { PreliminaryPagesCard } from "@/components/generation/PreliminaryPagesCard";
import { getPreliminaryPagesView } from "@/lib/services/preliminary-pages";
import { AppendicesCard } from "@/components/generation/AppendicesCard";
import { getAppendicesView } from "@/lib/services/report-appendices";
import { ResearchRerunControl } from "@/components/projects/ResearchRerunControl";
import { generationDashboardFor } from "@/lib/services/generation-dashboard";
import { getModeCard, isReportTemplate } from "@/lib/services/research-mode";
import { cashflowForProjectId } from "@/lib/services/cashflow";
import { personLegs } from "@/lib/finance/commission-config";
import { countUnread, getChat } from "@/lib/services/chat";
import { TeamTab, teamLabel } from "@/components/messages/TeamTab";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: { id: string };
}): Promise<Metadata> {
  const project = await getProjectDetail(params.id);
  return { title: project ? project.projectId : "Project not found" };
}

function isoDay(d: Date | null): string | null {
  if (!d) return null;
  // The internal deadline is saved as the end of a Lagos day; show that day.
  const lagos = new Date(d.getTime() + 60 * 60_000);
  return lagos.toISOString().slice(0, 10);
}

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { tab?: string };
}) {
  const session = await auth();
  const [project, ambassadors] = await Promise.all([
    getProjectDetail(params.id),
    listAllocatableAmbassadors(),
  ]);
  if (!project) notFound();
  const reportProject = isReportTemplate(project.service.intakeFormTemplate);
  // Chapter review: a finished chapter with no AI draft gets one now (normally made when it was written).
  if (reportProject) await ensureChapterDrafts(project.id).catch((error) => console.warn("[chapter review] drafts not checked", error instanceof Error ? error.message : error));
  const [researchSummary, unreadFromClient, deliverables, ops, expected, modeCard, pauses, secondary, generation, prelims, repriceServices, supplier] = await Promise.all([
    getResearchSummary(project.id),
    countUnread(project.id, "PROJECT_CLIENT", "STAFF"),
    listDeliverablesForAdmin(project.id),
    getProjectOps(project.id),
    getExpectedHours(),
    // D3: the research-mode card the COO approves, for written reports only.
    reportProject ? getModeCard(project.id).then((r) => r.card) : Promise.resolve(null),
    // D4: the report's data pauses (the client's files, checked by the specialist or here).
    reportProject ? getAdminPauses(project.id) : Promise.resolve([]),
    // D5: a Mode 5 project's dataset (World Bank + CBN), fetched once Chapter 3 is written.
    reportProject ? secondaryDataStatus(project.id, project.projectId) : Promise.resolve(null),
    // D6: the live report dashboard (chapters, pause, queue).
    reportProject ? generationDashboardFor(project.id) : Promise.resolve(null),
    // D7b: the acknowledgement, abstract and abbreviations the page writer adds to a full report.
    reportProject ? getPreliminaryPagesView(project.id) : Promise.resolve(null),
    // Super admin only: the services + options the reprice dialog offers.
    session?.user?.role === "SUPER_ADMIN" ? listRepriceServices() : Promise.resolve([]),
    // Who does the implementation a data pause asks for (the "handled by EduCraft" switch).
    reportProject ? supplierSwitchOf(project.id) : Promise.resolve(null),
  ]);
  // Mode 2: the questionnaire written in HQ (the card decides whether it applies).
  const questionnaire = reportProject ? await getQuestionnaireCard(project.id).catch(() => null) : null;
  // Correction Arm: the supervisor's corrections the client sent from their dashboard.
  const corrections = await listStaffCorrections(project.id).catch(() => []);
  // The appendix writer (10 Dec 2026): every appendix after the references, carried or written.
  const appendices = reportProject ? await getAppendicesView(project.id).catch(() => null) : null;
  const adminBase = `/api/admin/projects/${encodeURIComponent(project.projectId)}`;
  // The HOG's leg under the cashflow version this project was created under.
  const structure = await cashflowForProjectId(db, project.id);
  const hog = personLegs(project, structure).find((l) => l.role === "HOG");
  const hogLeg = hog ? { amount: hog.amount, ratePercent: hog.ratePercent } : null;
  const dataToCheck = pauses.some((p) => p.status === "SUBMITTED");
  // An AI draft waits for the specialist, not for the COO: only people's uploads count here.
  const toReview = deliverables.filter((d) => !d.archived && d.versions.some((v) => v.status === "SUBMITTED" && !v.aiDraft)).length;
  const isSuperAdmin = session?.user?.role === "SUPER_ADMIN";
  const flaggedByName = project.testFlaggedAt ? await displayNameOf(project.testFlaggedById) : null;
  // Chapter review: which chapters are approved (the Report tab's working copy), and which a person has
  // reviewed (the quality panel returns those to the specialist instead of re-generating them).
  const reviewChapters = deliverables.filter((d) => d.review && !d.archived && d.chapter != null);
  const reportReview = reviewChapters.length
    ? { audience: "staff" as const, ...reportReviewSummary(reviewChapters) }
    : null;
  const chapterReviewMap = reviewChapters.length
    ? Object.fromEntries(reviewChapters.map((d) => [d.chapter as number, { deliverableId: d.id, reviewed: d.versions.some((v) => !v.aiDraft) }]))
    : null;

  const candidate = toCandidate(project);
  // The balance hold (src/lib/balance-hold.ts): APPROVED waits for the client's balance.
  const holdView = balanceHoldView(
    { ...project, onPaymentPlan: project.paymentPlan != null },
    project.status === "APPROVED" ? await remindersSent(project.id) : 0,
  );
  // An order paid once, when it is ready; and, on a report, the papers that can be added to it.
  const payOnce = paysOnce(project);
  const papers = isOpenRegistration(project.registrationStage)
    ? null
    : await papersOffer({ id: project.id, status: project.status, serviceCode: project.service.serviceCode, intakeFormTemplate: project.service.intakeFormTemplate }).catch(() => null);
  // A registration is not work yet: only Activate moves it on (or a cancellation).
  const registration = project.registrationStage ? await getRegistrationView(project.id) : null;
  const registrationOpen = isOpenRegistration(project.registrationStage);
  const transitions: TransitionOption[] = allowedTransitions(candidate)
    .filter((r) => !registrationOpen || r.to === "CANCELLED" || r.to === "REFUNDED")
    .map((r) => ({
    to: r.to,
    label: r.action,
    blocked: r.guard?.(candidate) ?? null,
    requiresNote: Boolean(r.requiresNote),
  }));

  const [team, unreadTeam] = await Promise.all([getChat(project.id, "PROJECT_TEAM", { userId: session?.user?.id ?? "", side: "STAFF", founder: isSuperAdmin }), countUnread(project.id, "PROJECT_TEAM", "STAFF")]);
  const tabs: ProjectTab[] = [
    ...(registration
      ? [
          {
            id: "registration",
            label: "Registration",
            content: <RegistrationCard view={registration} endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/registration`} />,
          },
        ]
      : []),
    // A topic package opens on its topics and approval page (it stays readable after the upgrade).
    ...(project.topicStage
      ? [{ id: "topic", label: "Topic", content: <TopicReviewCard endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/topic`} /> }]
      : []),
    { id: "requirements", label: "Requirements", content: <RequirementsTab project={project} /> },
    ...(modeCard
      ? [
          {
            id: "report",
            label: dataToCheck ? "Report · data to check" : modeCard.status === "APPROVED" || modeCard.generationStarted ? "Report" : "Report · mode",
            content: (
              <div className="space-y-8">
                {generation && (modeCard.status === "APPROVED" || modeCard.generationStarted) ? (
                  <GenerationDashboard
                    initial={generation}
                    renderedAt={new Date().toISOString()}
                    streamUrl={`${adminBase}/generation/progress`}
                    uploadEndpoint={`${adminBase}/upload`}
                    actionEndpoint={`${adminBase}/data-pause`}
                    downloadUrl={`${adminBase}/documents/docx`}
                    // D9: Start, Stop, Continue and a chapter's restart, for the founder and the COO.
                    controls={{ generation: `${adminBase}/generation`, dataPause: `${adminBase}/data-pause` }}
                    review={reportReview}
                  />
                ) : null}
                {generation && (modeCard.status === "APPROVED" || modeCard.generationStarted) ? (
                  // The key is the last quality run: a check the orchestrator ran by itself reloads the panel.
                  <QualityGatePanel
                    key={generation.run?.gateRanAt ?? "not-run"}
                    endpoint={`${adminBase}/quality`}
                    canRegenerate
                    chapterReview={chapterReviewMap}
                    changesBase={`${adminBase}/deliverables`}
                  />
                ) : null}
                {prelims?.applies && generation && (modeCard.status === "APPROVED" || modeCard.generationStarted) ? (
                  <PreliminaryPagesCard
                    key={`${prelims.pages?.updatedAt ?? "none"}-${generation.run?.gateRanAt ?? "not-run"}`}
                    initial={prelims}
                    endpoint={`${adminBase}/generation/preliminary-pages`}
                    editIntakeHref={`/admin/projects/${encodeURIComponent(project.projectId)}/edit-intake`}
                  />
                ) : null}
                {appendices?.applies && generation && (modeCard.status === "APPROVED" || modeCard.generationStarted) ? (
                  <AppendicesCard
                    key={`${appendices.written?.at ?? "none"}-${generation.run?.gateRanAt ?? "not-run"}`}
                    initial={appendices}
                    endpoint={`${adminBase}/generation/appendices`}
                  />
                ) : null}
                {supplier?.applies ? (
                  <DataSupplierSwitch initial={supplier} endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/data-pause`} />
                ) : null}
                {questionnaire?.eligible ? (
                  <QuestionnaireCard
                    initial={questionnaire}
                    endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/questionnaire`}
                    filesBase={`/api/admin/projects/${encodeURIComponent(project.projectId)}`}
                    approver
                  />
                ) : null}
                {pauses.map((p) => (
                  <DataPauseReviewCard
                    key={`${p.id}-${p.status}-${p.round}-${p.files.length}-${p.internal}`}
                    initial={p}
                    actionEndpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/data-pause`}
                    uploadEndpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/upload`}
                    isAdmin
                  />
                ))}
                {secondary?.eligible ? (
                  <SecondaryDataCard
                    initial={secondary}
                    endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/generation/fetch-secondary-data`}
                    uploadEndpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/generation/upload-secondary-data`}
                    companyEndpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/generation/company-data`}
                    filesBase={`/api/admin/projects/${encodeURIComponent(project.projectId)}`}
                  />
                ) : null}
                {generation?.run ? (
                  // D9: the research can be run again until the first chapter exists; then the button stays, greyed out.
                  <ResearchRerunControl
                    endpoint={`${adminBase}/research/rerun`}
                    references={generation.run.references}
                    research={generation.run.research}
                    generationStarted={generation.run.generationStarted}
                  />
                ) : null}
                <ModeCard initial={modeCard} founder={isSuperAdmin} />
              </div>
            ),
          },
        ]
      : []),
    // The publication arm: each paper of a PUB order is written, checked and downloaded here.
    ...(isPublicationService(project.service.serviceCode)
      ? [{ id: "papers", label: "Papers", content: <PapersCard projectCode={project.projectId} endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/papers`} /> }]
      : []),
    // The formatting arm, both tiers (12 Dec 2026): the client's own file edited, formatted, checked and finished here.
    ...(formatTierFor(project.service.serviceCode)
      ? [{ id: "formatting", label: formatTierFor(project.service.serviceCode) === "FORMAT_ONLY" ? "Formatting" : "Editing & formatting", content: <FormattingCard endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/formatting`} /> }]
      : []),
    // The ENT arm: a business proposal or feasibility report is written, checked and downloaded here.
    ...(isEntService(project.service.serviceCode)
      ? [{ id: "ent", label: "ENT report", content: <EntReportCard projectCode={project.projectId} endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/ent`} /> }]
      : []),
    // The Presentation arm: every report can have defence decks built from its chapters; a linked
    // slides order shows the deck it pays for.
    ...(hasDeckTab(project.service.serviceCode, project.service.intakeFormTemplate, project.parentProjectId)
      ? [{ id: "presentation", label: "Presentation", content: <PresentationCard projectCode={project.projectId} endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/presentation`} /> }]
      : []),
    // Topic and scope changes the supervisor asks for (10 Dec 2026): written reports, not a topic package.
    ...(reportProject && !project.topicStage
      ? [{ id: "topic-changes", label: "Topic changes", content: <TopicChangesCard endpoint={`${adminBase}/topic-changes`} isSuperAdmin={isSuperAdmin} /> }]
      : []),
    { id: "timeline", label: "Timeline", content: <TimelineTab project={project} /> },
    {
      id: "financials",
      label: "Financials",
      content: <FinancialsTab
          project={project}
          ambassadors={ambassadors}
          canProBono={isSuperAdmin}
          canVerify={canVerifyPayments(session?.user?.role)}
          canReprice={isSuperAdmin}
          repriceServices={repriceServices}
        />,
    },
    {
      id: "documents",
      label: toReview > 0 ? `Documents · ${toReview}` : "Documents",
      content: <DocumentsTab project={project} deliverables={deliverables} isSuperAdmin={isSuperAdmin} />,
    },
    { id: "files", label: "Files", content: <FilesTab project={project} /> },
    {
      id: "messages",
      label: unreadFromClient > 0 ? `Messages · ${unreadFromClient}` : "Messages",
      content: <ClientMessagesTab project={project} researchSummary={researchSummary} />,
    },
    // The specialist and the office. Nobody to write to until somebody has the project.
    ...(project.worker || team!.items.length
      ? [{ id: "team", label: teamLabel(unreadTeam), content: <TeamTab side="STAFF" projectCode={project.projectId} initial={team!} otherName={project.worker?.fullName ?? null} founder={isSuperAdmin} /> }]
      : []),
    {
      id: "notes",
      label: "Notes",
      content: (
        <NotesTab
          projectId={project.projectId}
          initialNotes={project.internalNotes}
          qaNotes={project.qaNotes}
        />
      ),
    },
  ];

  // The cart: the other projects bought in the same checkout, and what this one waits for.
  const orderSiblings = project.orderGroupId
    ? await db.project.findMany({
        where: { orderGroupId: project.orderGroupId, NOT: { id: project.id } },
        orderBy: { createdAt: "asc" },
        select: { projectId: true, status: true, service: { select: { serviceName: true } } },
      })
    : [];
  const waitsOn = project.waitsForParent && project.parentProjectId
    ? await db.project.findUnique({ where: { id: project.parentProjectId }, select: { projectId: true, status: true } })
    : null;

  const next = await nextActionFor(project.id);

  return (
    <div className="space-y-8">
      {orderSiblings.length > 0 || waitsOn ? (
        <div className="space-y-1 rounded-2xl bg-zone px-4 py-3 text-sm">
          {waitsOn ? (
            <p className="text-foreground">
              Waits for{" "}
              <Link href={`/admin/projects/${waitsOn.projectId}`} className="font-mono text-primary hover:underline">
                {waitsOn.projectId}
              </Link>{" "}
              ({waitsOn.status.toLowerCase().replaceAll("_", " ")}). The client pays for this one once that report is approved.
            </p>
          ) : null}
          {orderSiblings.length > 0 ? (
            <p className="text-muted-foreground">
              Same order:{" "}
              {orderSiblings.map((s, i) => (
                <span key={s.projectId}>
                  {i > 0 ? ", " : null}
                  <Link href={`/admin/projects/${s.projectId}`} className="font-mono text-primary hover:underline">
                    {s.projectId}
                  </Link>{" "}
                  {s.service.serviceName}
                </span>
              ))}
            </p>
          ) : null}
        </div>
      ) : null}

      <ProjectDetailHeader
        project={project}
        testControls={
          <>
            {/* The CEO alone may start an unpaid order before its downpayment (src/lib/trust.ts). */}
            {isSuperAdmin && trustRefusals(project, "x".repeat(TRUST_REASON_MIN)).length === 0 ? (
              <StartOnTrust projectCode={project.projectId} />
            ) : null}
            {papers ? <AddPapers projectCode={project.projectId} offer={papers} canPayWhenReady={isSuperAdmin} /> : null}
            <ProjectTestControls
              code={project.projectId}
              flag={project.testFlaggedAt ? { at: project.testFlaggedAt.toISOString(), byName: flaggedByName, note: project.testFlagNote } : null}
              canFlag={mayFlagTestProjects(session?.user?.role, false)}
              canUnflag={Boolean(session?.user) && mayUnflag(session?.user?.role, session!.user.id, project.testFlaggedById)}
              canDelete={isSuperAdmin}
            />
          </>
        }
      />

      {next ? (
        <NextStepCard
          side="admin"
          projectCode={project.projectId}
          view={next.staff}
          steps={next.steps}
          tabs={tabs.map((t) => t.id)}
          moves={
            registrationOpen
              ? []
              : allowedTransitions(candidate)
                  .filter((r) => !r.external)
                  .map((r) => ({ to: r.to, label: r.action, blocked: r.guard?.(candidate) ?? null, requiresNote: Boolean(r.requiresNote) }))
          }
        />
      ) : null}

      {holdView ? (
        <BalanceHoldCard
          code={project.projectId}
          label={payOnce ? holdView.label.replace(BALANCE_HOLD_TEXT.title, PAPERS_ORDER_TEXT.holdTitle) : holdView.label}
          since={holdView.since?.toISOString() ?? null}
          remindersSent={holdView.remindersSent}
          nextReminderDay={holdView.nextReminderDay}
          owed={formatNaira(amountOwedAtHold(project))}
          payOnce={payOnce}
          paidUnverified={payOnce ? project.downpaymentStatus === "Paid" : project.balanceStatus === "Paid"}
          canDeliver={!payOnce && canDeliverWithoutBalance(effectiveRole(session?.user?.role))}
        />
      ) : null}

      <SupervisorCorrectionsPanel
        code={project.projectId}
        rounds={ops.rounds}
        inCorrections={project.status === "SUPERVISOR_CORRECTIONS"}
        hasWorker={Boolean(project.worker?.userId)}
      />

      <CorrectionsReceived
        submissions={corrections}
        filesBase={`/api/admin/projects/${encodeURIComponent(project.projectId)}/files`}
        readAgainUrl={`/api/admin/projects/${encodeURIComponent(project.projectId)}/corrections/read`}
        decideUrl={`/api/admin/projects/${encodeURIComponent(project.projectId)}/corrections/decide`}
      />

      <OpsOverview
        project={project}
        ops={ops}
        expected={expected}
        hogLeg={hogLeg}
        actions={
          <CooActions
            code={project.projectId}
            status={project.status}
            transitions={transitions}
            isSuperAdmin={isSuperAdmin}
            hasWorker={Boolean(project.worker)}
            atRisk={project.atRisk}
            atRiskNote={project.atRiskNote}
            internalDeadline={isoDay(project.internalDeadline)}
            seniorReviewRequestedAt={project.seniorReviewRequestedAt?.toISOString() ?? null}
            seniorReviewNote={project.seniorReviewNote}
            parentCode={ops.parent?.projectId ?? null}
            clientFirstName={firstName(project.client.fullName)}
            nextTitle={next?.staff.title ?? null}
          />
        }
        timeline={<NotesTimeline code={project.projectId} entries={ops.timeline} />}
      />

      {/* The tabs sit on the page — the tab track is the only line. */}
      <ProjectTabs tabs={tabs} initial={searchParams.tab} />
    </div>
  );
}
