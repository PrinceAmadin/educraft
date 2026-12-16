/** The facts behind "What happens now" (`lib/operations/next-action.ts`), read once for one project or a whole list. */

import { db } from "@/lib/db";
import { expectedChapters, isFinishedWork } from "@/lib/deliverables";
import { reportReview, type ReviewDeliverable } from "@/lib/chapter-review";
import { nextAction, type DraftState, type NextAction, type NextFacts, type WorkKind, type WorkPart } from "@/lib/operations/next-action";
import { stopsSending } from "@/lib/operations/hand-in";
import { runLine, type RunStatus } from "@/lib/generation/orchestrator-rules";
import { isPublicationService } from "@/lib/publication-pricing";
import { isEntService } from "@/lib/ent/ent-rules";
import { formatTierFor } from "@/lib/formatting/rules";
import { isSlidesOrder, isStandaloneSlidesOrder } from "@/lib/presentation/deck-plan";
import { isOpenRegistration } from "@/lib/registration/rules";
import { isReportTemplate } from "@/lib/services/research-mode";
import { readApproval, readPaperJournal } from "@/lib/publication/journal-rules";

type Checks = { items?: { id: string; status: string }[] } | null;

/** A writer's run as one word. Its own statuses differ; what a person does about them does not. */
function draftState(run: { status: string; checks: unknown } | undefined): DraftState {
  if (!run) return "NOT_STARTED";
  if (run.status === "FAILED") return "STOPPED";
  if (run.status !== "COMPLETED") return "RUNNING";
  const items = (run.checks as Checks)?.items;
  return items && !items.some(stopsSending) ? "READY" : "UNREADY";
}

export async function nextActionsFor(projectDbIds: readonly string[]): Promise<Map<string, NextAction>> {
  const out = new Map<string, NextAction>();
  if (!projectDbIds.length) return out;
  const projects = await db.project.findMany({
    where: { id: { in: [...projectDbIds] } },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      status: true,
      downpaymentStatus: true,
      balanceStatus: true,
      isProBono: true,
      topicStage: true,
      registrationStage: true,
      chapterCount: true,
      additionalData: true,
      parentProjectId: true,
      parentProject: { select: { projectId: true } },
      qaNotes: true,
      service: { select: { serviceCode: true, intakeFormTemplate: true } },
      worker: { select: { fullName: true } },
      qaReview: { select: { reviewerName: true } },
      orchestratorRun: { select: { status: true, currentChapter: true, reason: true, reasonDetail: true } },
      pauses: { where: { status: { in: ["OPEN", "SUBMITTED"] } }, select: { status: true }, orderBy: { createdAt: "desc" }, take: 1 },
      paperRuns: { orderBy: { paperNumber: "asc" }, select: { paperNumber: true, status: true, checks: true, journal: true, authorApproval: true } },
      businessReportRun: { select: { status: true, checks: true } },
      presentationRuns: { orderBy: { deckNumber: "desc" }, select: { status: true, checks: true, completedAt: true } },
      formattingRun: { select: { editStatus: true } },
      correctionSubmissions: { where: { status: "SENT" }, select: { id: true }, take: 1 },
      _count: { select: { generationCheckpoints: true } },
      deliverables: {
        where: { archivedAt: null },
        orderBy: { sortOrder: "asc" },
        select: {
          key: true,
          kind: true,
          title: true,
          chapter: true,
          changeNote: true,
          versions: { orderBy: { version: "desc" }, select: { id: true, version: true, status: true, submittedByRole: true, releaseNo: true, releasedAt: true, createdAt: true, reviewNote: true } },
        },
      },
    },
  });

  for (const p of projects) {
    const code = p.service.serviceCode;
    const slides = isStandaloneSlidesOrder(code, p.parentProjectId);
    const tier = formatTierFor(code);
    const written = p._count.generationCheckpoints > 0;
    const byHand = p.deliverables.some((d) => d.versions.some((v) => v.submittedByRole !== "SYSTEM"));
    const kind: WorkKind = isPublicationService(code)
      ? "paper"
      : isEntService(code)
        ? "business"
        : slides
          ? "slides"
          : tier
            ? "formatting"
            : // A report somebody is writing by hand, outside HQ's writer, is plain work.
              isReportTemplate(p.service.intakeFormTemplate) && (written || p.orchestratorRun || !byHand)
              ? "report"
              : "plain";

    const draftOf = (key: string): DraftState | null => {
      if (kind === "paper") return draftState(p.paperRuns.find((r) => `paper${r.paperNumber}` === key));
      if (kind === "business") return draftState(p.businessReportRun ?? undefined);
      if (kind === "slides") return draftState(p.presentationRuns[0]);
      if (kind === "formatting") {
        if (!p.formattingRun) return "NOT_STARTED";
        if (p.formattingRun.editStatus === "RUNNING") return "RUNNING";
        if (p.formattingRun.editStatus === "STOPPED") return "STOPPED";
        // Editing & Formatting is written only once the writing was edited too.
        return tier === "EDIT_AND_FORMAT" && !p.formattingRun.editStatus ? "NOT_STARTED" : "READY";
      }
      return null;
    };

    const parts: WorkPart[] = p.deliverables
      .filter((d) => isFinishedWork(d))
      .map((d) => {
        const latest = d.versions.find((v) => v.status !== "SUPERSEDED");
        return {
          title: d.title,
          file: latest?.status === "SUBMITTED" ? "WAITING" : latest?.status === "RELEASED" ? "RELEASED" : latest?.status === "RETURNED" ? "RETURNED" : "NONE",
          draft: draftOf(d.key),
        };
      });

    let report: NextFacts["report"] = null;
    if (kind === "report") {
      const expected = expectedChapters({ serviceCode: code, additionalData: p.additionalData, chapterCount: p.chapterCount });
      const review = reportReview(
        p.deliverables.map((d) => ({ kind: d.kind, chapter: d.chapter, archived: false, changeNote: d.changeNote, versions: d.versions.map((v) => ({ ...v, fileName: "" })) })) as ReviewDeliverable[],
        expected,
      );
      const pick = (...s: string[]) => [...review.states].filter(([, v]) => s.includes(v)).map(([n]) => n);
      const run = p.orchestratorRun;
      report = {
        run: run?.status ?? (written ? "STOPPED" : null),
        runDetail: run ? runLine({ ...run, status: run.status as RunStatus }, { score: null, total: null }) : null,
        total: expected.length,
        toFix: pick("DRAFT_READY", "RETURNED", "CHANGES_REQUESTED"),
        awaiting: pick("AWAITING_APPROVAL", "UPDATE_WAITING"),
        approved: review.approved.length,
      };
    }

    const returnedNote = p.deliverables.flatMap((d) => d.versions.slice(0, 1)).find((v) => v.status === "RETURNED")?.reviewNote ?? null;
    const topicOpen = p.topicStage && p.topicStage !== "UPGRADED";
    const deck = p.deliverables.filter((d) => d.key === "slides" || d.key.startsWith("slides-order:"));
    out.set(
      p.id,
      nextAction({
        code: p.projectId,
        status: p.status,
        downpaymentStatus: p.downpaymentStatus,
        balanceStatus: p.balanceStatus,
        isProBono: p.isProBono,
        workerName: p.worker?.fullName ?? null,
        kind,
        parts,
        report,
        dataPause: (p.pauses[0]?.status as "OPEN" | "SUBMITTED" | undefined) ?? null,
        reviewerName: p.qaReview?.reviewerName ?? null,
        // A chapter's own note is shown on that chapter, so a report carries only QA's note on the whole work.
        returnNote: p.status === "REVISION_NEEDED" ? (p.qaNotes ?? returnedNote) : p.status === "IN_PROGRESS" && kind !== "report" ? returnedNote : null,
        correctionWaiting: p.correctionSubmissions.length > 0,
        slidesOwed: kind !== "slides" && deck.some((d) => !d.versions.some((v) => v.status === "SUBMITTED" || v.status === "RELEASED")),
        approvalMissing: p.paperRuns
          .filter((r) => r.status === "COMPLETED" && readPaperJournal(r.journal) && !readApproval(r.authorApproval))
          .map((r) => p.deliverables.find((d) => d.key === `paper${r.paperNumber}`)?.title ?? `Paper ${r.paperNumber}`),
        briefMissing: p.projectTitle ? null : "The project has no title yet",
        builtOn: isSlidesOrder(code, p.parentProjectId) ? (p.parentProject?.projectId ?? null) : null,
        ownTab: isOpenRegistration(p.registrationStage) ? { tab: "registration", label: "Registration" } : topicOpen ? { tab: "topic", label: "Topic" } : null,
      }),
    );
  }
  return out;
}

export async function nextActionFor(projectDbId: string): Promise<NextAction | null> {
  return (await nextActionsFor([projectDbId])).get(projectDbId) ?? null;
}
