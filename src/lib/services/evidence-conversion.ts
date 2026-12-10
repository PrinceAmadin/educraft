import { db } from "@/lib/db";
import { ACTIVE_STATUSES, GenerationError, startChapterGeneration } from "@/lib/generation/generate-chapter";
import { scheduleGenerationStep } from "@/lib/generation/generation-runner";
import { approvedChapterInput } from "@/lib/generation/approved-inputs";
import { CONVERSION_REWRITES, CONVERSION_TEXT, conversionRefusal, sectionOf } from "@/lib/generation/secondary-evidence";
import { redraftQuestionnaire } from "@/lib/services/questionnaire";

/**
 * B2 (10 Dec 2026): a Law report written in Mode 1 (doctrinal) becomes a socio-legal survey, Mode 2 with
 * documents, as EC-00034's supervisor asked. Founder only (the route checks).
 *
 *  - Chapters 2 and 3 are kept as they are: the literature review, and Chapter 3 becomes the legal framework.
 *  - Chapters 1, 4 and 5 are rewritten. Their current AI drafts stay as earlier versions (marked superseded),
 *    so nothing is deleted: Chapter One is reworked now from its own text, Chapters 4 and 5 are written again
 *    once the questionnaire's data is in.
 *  - A printed questionnaire is opened (HQ drafts it in the background), which holds Chapter 4.
 */
export class ConversionError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

export async function convertToSocioLegal(idOrCode: string, actor: { userId: string; name: string }): Promise<{ projectCode: string; reworkStarted: boolean; note: string | null }> {
  const p = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      researchMode: { select: { id: true, modeNumber: true, isLocked: true, department: true, sectionOverride: true, thematicTitleChapter3: true, cooNotes: true } },
      generationCheckpoints: { select: { id: true, chapterNumber: true, status: true, lockedUntil: true } },
      orchestratorRun: { select: { id: true, status: true } },
      questionnaire: { select: { id: true } },
      deliverables: {
        where: { kind: "CHAPTER", archivedAt: null },
        select: { chapter: true, versions: { where: { file: { deletedAt: null } }, select: { id: true, status: true, submittedByRole: true } } },
      },
    },
  });
  if (!p) throw new ConversionError("Project not found", 404);
  const mode = p.researchMode;
  const now = new Date();
  const refusal = conversionRefusal({
    modeNumber: mode?.modeNumber ?? null,
    locked: Boolean(mode?.isLocked),
    section: mode ? sectionOf(mode) : null,
    projectStatus: p.status,
    chapterRunning: p.generationCheckpoints.some((c) => ACTIVE_STATUSES.includes(c.status) && c.lockedUntil != null && c.lockedUntil > now),
    runStatus: p.orchestratorRun?.status ?? null,
    chapter3Title: mode?.thematicTitleChapter3 ?? null,
    humanVersionChapters: p.deliverables.filter((d) => d.chapter != null && d.versions.some((v) => v.submittedByRole !== "SYSTEM")).map((d) => d.chapter as number),
    hasQuestionnaire: Boolean(p.questionnaire),
  });
  if (refusal || !mode) throw new ConversionError(refusal ?? CONVERSION_TEXT.notThematicLaw);

  const rewrites: number[] = [...CONVERSION_REWRITES];
  const superseded = p.deliverables
    .filter((d) => d.chapter != null && rewrites.includes(d.chapter))
    .flatMap((d) => d.versions.filter((v) => v.submittedByRole === "SYSTEM" && v.status !== "SUPERSEDED").map((v) => v.id));

  await db.$transaction(
    async (tx) => {
      // Guard against a second click: the mode must still be Mode 1.
      const moved = await tx.researchMode.updateMany({
        where: { id: mode.id, modeNumber: 1 },
        data: {
          modeNumber: 2,
          modeName: "SURVEY",
          secondaryEvidence: "DOCUMENTS",
          thematicTitleChapter4: null,
          cooNotes: [mode.cooNotes?.trim(), CONVERSION_TEXT.cooNote(actor.name)].filter(Boolean).join("\n"),
        },
      });
      if (moved.count === 0) throw new ConversionError("The report was converted just now. Refresh the page.");
      if (superseded.length) {
        await tx.deliverableVersion.updateMany({ where: { id: { in: superseded } }, data: { status: "SUPERSEDED", reviewNote: CONVERSION_TEXT.supersededNote } });
      }
      // Chapters 4 and 5 are written again after the questionnaire (their text is kept in the versions above).
      await tx.generationCheckpoint.deleteMany({ where: { projectId: p.id, chapterNumber: { in: [4, 5] } } });
      // The questionnaire, printed by default (the card can still switch it to online while it is a draft).
      // Its row holds Chapter 4 from this moment.
      await tx.questionnaire.create({ data: { projectId: p.id, format: "PRINTED", status: "DRAFT" } });
      if (p.orchestratorRun) {
        await tx.orchestratorRun.update({
          where: { id: p.orchestratorRun.id },
          data: {
            status: "QUEUED",
            currentChapter: null,
            reason: null,
            reasonDetail: null,
            statementsReadAt: null,
            statementsAccepted: false,
            researchQuestions: [],
            hypotheses: [],
            kickCount: 0,
            lastKickAt: null,
            gateAttempts: 0,
            gateRequestedAt: null,
            gateError: null,
            // Looked at on the next tick (null would park the run until something woke it).
            nextCheckAt: new Date(),
          },
        });
      }
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  console.info(`[convert] ${p.projectId}: converted to a socio-legal survey by ${actor.name}`);

  // HQ drafts the questionnaire in the background (the questionnaire card polls).
  await redraftQuestionnaire(p.id, { userId: actor.userId, name: actor.name, kind: "approver" }).catch((error) =>
    console.warn(`[convert] ${p.projectId}: the questionnaire draft did not start; start it from the card`, error instanceof Error ? error.message : error),
  );

  // Chapter One is reworked now, from its own text, with the methodology section added.
  try {
    const input = await approvedChapterInput(p.id, 1);
    const created = await startChapterGeneration({ project: p.id, prompt: input, requestedById: actor.userId, replace: true, qualityFailures: [CONVERSION_TEXT.reworkLine] });
    if (p.orchestratorRun) await db.orchestratorRun.update({ where: { id: p.orchestratorRun.id }, data: { status: "GENERATING", currentChapter: 1 } });
    await scheduleGenerationStep(created.id).catch((error) => console.warn(`[convert] ${p.projectId}: Chapter One was created but not handed to the runner yet`, error));
    return { projectCode: p.projectId, reworkStarted: true, note: null };
  } catch (error) {
    const message = error instanceof GenerationError ? error.message : "Chapter One could not be started.";
    console.warn(`[convert] ${p.projectId}: Chapter One rework did not start`, error);
    return { projectCode: p.projectId, reworkStarted: false, note: `${message} The report is converted; rewrite Chapter One from the Report tab.` };
  }
}
