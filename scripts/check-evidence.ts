/**
 * Phase B (10 Dec 2026): "Also use secondary evidence" on Modes 2 and 6, the socio-legal Law layout, and the
 * conversion of a doctrinal Law report (EC-00034). No DB, no Claude.  npm run check:evidence
 */
import {
  CONVERSION_TEXT,
  chapterShape,
  conversionRefusal,
  evidenceFor,
  evidenceLayout,
  evidenceNotes,
  isSocioLegal,
  questionnaireChapters,
  questionnaireHoldFrom,
  usesDataset,
  type ConversionFacts,
} from "../src/lib/generation/secondary-evidence";
import { validateModeDecision, type ModeDecision } from "../src/lib/mode-classifier";
import { chapterCanStart, needsDataset, sequenceFor, waitsForQuestionnaire } from "../src/lib/generation/orchestrator-rules";
import { CHAPTER_WAIT_TEXT, chapterTitle, waitingReason } from "../src/lib/generation/progress-events";
import { requiredSections } from "../src/lib/quality/required-sections";
import { rewriteBar, REWRITE_BAR_TEXT } from "../src/lib/quality/chapter-gate";
import { loadChapterPrompt, type ChapterPromptInput } from "../src/lib/generation/prompt-loader";

let passed = 0;
let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${label}\n     got:  ${JSON.stringify(got)}\n     want: ${JSON.stringify(want)}`);
  }
}

// ── The value ───────────────────────────────────────────────────────────────
eq("Modes 2 and 6 keep the add-on", [evidenceFor(2, "DOCUMENTS"), evidenceFor(6, "DATASET")], ["DOCUMENTS", "DATASET"]);
eq("every other mode is NONE whatever is stored", [1, 3, 4, 5].map((m) => evidenceFor(m, "DATASET")), ["NONE", "NONE", "NONE", "NONE"]);
eq("a bad value is NONE", [evidenceFor(2, "PAPERS"), evidenceFor(2, null), evidenceFor(2, undefined)], ["NONE", "NONE", "NONE"]);
eq("a dataset: Mode 5 always, Modes 2 and 6 with DATASET", [usesDataset(5, null), usesDataset(2, "DATASET"), usesDataset(6, "DATASET"), usesDataset(2, "DOCUMENTS"), usesDataset(4, "DATASET")], [true, true, true, false, false]);
eq("socio-legal = Law survey with documents", [isSocioLegal("LAW_NON_DOCTRINAL", 2, "DOCUMENTS"), isSocioLegal("LAW_NON_DOCTRINAL", 2, "DATASET"), isSocioLegal("BUSINESS", 2, "DOCUMENTS"), isSocioLegal("LAW_DOCTRINAL", 1, "DOCUMENTS")], [true, false, false, false]);

// ── The layout ──────────────────────────────────────────────────────────────
eq("socio-legal Chapter 3 is written as a doctrinal chapter", chapterShape(3, 2, "LAW_NON_DOCTRINAL", "DOCUMENTS"), { mode: 1, section: "LAW_DOCTRINAL", doctrinalChapter: true });
eq("socio-legal Chapters 1, 4 and 5 stay Mode 2", [1, 4, 5].map((n) => chapterShape(n, 2, "LAW_NON_DOCTRINAL", "DOCUMENTS").mode), [2, 2, 2]);
eq("a business survey with documents keeps every chapter", chapterShape(3, 2, "BUSINESS", "DOCUMENTS"), { mode: 2, section: "BUSINESS", doctrinalChapter: false });
eq("the questionnaire chapters", [questionnaireChapters(false), questionnaireChapters(true)], [[1, 3, 4], [1, 4]]);
eq("the questionnaire hold", [questionnaireHoldFrom(false), questionnaireHoldFrom(true)], [3, 4]);
eq("layout of a socio-legal Law row", evidenceLayout({ modeNumber: 2, department: "Law", secondaryEvidence: "DOCUMENTS" }), { evidence: "DOCUMENTS", socioLegal: true, datasetNeeded: false, questionnaireFrom: 4 });
eq("layout of an Economics survey with a dataset", evidenceLayout({ modeNumber: 2, department: "Economics", secondaryEvidence: "DATASET" }), { evidence: "DATASET", socioLegal: false, datasetNeeded: true, questionnaireFrom: 3 });
eq("layout with no row", evidenceLayout(null).questionnaireFrom, 3);

// ── The notes ───────────────────────────────────────────────────────────────
const sl = (n: number) => evidenceNotes(n, 2, "LAW_NON_DOCTRINAL", "DOCUMENTS").join(" ");
eq("socio-legal Ch1 asks for RESEARCH METHODOLOGY before the synopsis", /RESEARCH METHODOLOGY/.test(sl(1)) && /SYNOPSIS/.test(sl(1)), true);
eq("socio-legal Ch3 forbids methodology and questionnaire data", /no research methodology section/.test(sl(3)), true);
eq("socio-legal Ch4 discusses against Chapter Three", /Chapter Three/.test(sl(4)), true);
eq("no notes for NONE", evidenceNotes(4, 2, "BUSINESS", "NONE"), []);
eq("documents Ch3 names the document section", /Documentary Sources and Method of Document Analysis/.test(evidenceNotes(3, 2, "BUSINESS", "DOCUMENTS").join(" ")), true);
eq("dataset Ch3 names variables and period", /every variable/.test(evidenceNotes(3, 2, "BUSINESS", "DATASET").join(" ")), true);
eq("Mode 6 dataset Ch4: no-statistics rule for Part B only", /governs Part B only/.test(evidenceNotes(4, 6, "BUSINESS", "DATASET").join(" ")), true);
eq("Mode 2 dataset Ch4 has no qualitative line", /governs Part B only/.test(evidenceNotes(4, 2, "BUSINESS", "DATASET").join(" ")), false);

// ── The mode card's rules ───────────────────────────────────────────────────
const law: ModeDecision = { department: "Law", modeNumber: 2, section: null, referencingStyle: "NALT", customStyleText: null, citationPlacement: null, thematicTitles: null, secondaryEvidence: "DOCUMENTS" };
const msgs = (d: Partial<ModeDecision>) => JSON.stringify(validateModeDecision({ ...law, ...d }));
eq("socio-legal without a Chapter 3 title is refused", msgs({}).includes("Chapter 3 title"), true);
eq("socio-legal with a title passes that rule", msgs({ thematicTitles: { chapter3: "The Legal and Regulatory Framework of Digital Lending in Nigeria", chapter4: null } }).includes("Chapter 3 title"), false);
eq("the add-on on Mode 1 is refused", msgs({ modeNumber: 1, secondaryEvidence: "DATASET" }).includes("Mode 2 (survey) and Mode 6"), true);
eq("NONE on Mode 1 is fine", msgs({ modeNumber: 1, secondaryEvidence: "NONE" }).includes("Mode 2 (survey) and Mode 6"), false);

// ── The orchestrator ────────────────────────────────────────────────────────
eq("Mode 2 hold from 3 by default", [waitsForQuestionnaire({ mode: 2, questionnaireReady: false }, 3), waitsForQuestionnaire({ mode: 2, questionnaireReady: false }, 2)], [true, false]);
eq("socio-legal hold from 4", [3, 4, 5].map((n) => waitsForQuestionnaire({ mode: 2, questionnaireReady: false, questionnaireFrom: 4 }, n)), [false, true, true]);
eq("needsDataset", [needsDataset({ mode: 5 }), needsDataset({ mode: 2, datasetNeeded: true }), needsDataset({ mode: 2 })], [true, true, false]);
const kinds = (s: ReturnType<typeof sequenceFor>) => s.map((x) => (x.kind === "chapter" ? `c${x.chapter}` : x.kind === "pause" ? `p${x.afterChapter}` : x.kind));
eq("Mode 2 with a dataset fetches after Chapter 3", kinds(sequenceFor(2, [1, 2, 3, 4, 5], { datasetNeeded: true })).includes("fetch"), true);
eq("Mode 2 without one does not", kinds(sequenceFor(2, [1, 2, 3, 4, 5])).includes("fetch"), false);
const settled = (upTo: number) => (n: number) => n <= upTo;
eq("Chapter 4 with a dataset waits for 1-3", [chapterCanStart(4, [1, 2, 3, 4, 5], 2, settled(2), true), chapterCanStart(4, [1, 2, 3, 4, 5], 2, settled(3), true)], [false, true]);

// ── The dashboard ───────────────────────────────────────────────────────────
eq("socio-legal Ch3 is not waiting for the questionnaire", waitingReason(3, { activePauseAfter: null, mode: 2, hasSecondaryData: false, questionnaireWaiting: true, questionnaireFrom: 4 }), CHAPTER_WAIT_TEXT.notStarted);
eq("socio-legal Ch4 is", waitingReason(4, { activePauseAfter: null, mode: 2, hasSecondaryData: false, questionnaireWaiting: true, questionnaireFrom: 4 }), CHAPTER_WAIT_TEXT.questionnaire);
eq("a Mode 2 dataset is waited for", waitingReason(4, { activePauseAfter: null, mode: 2, hasSecondaryData: false, datasetNeeded: true }), CHAPTER_WAIT_TEXT.secondaryData);
eq("socio-legal Chapter 3 shows its title", chapterTitle(2, 3, { chapter3: "The Legal Framework" }), "The Legal Framework");
eq("a dataset bars rewriting Chapter 3 in any mode", rewriteBar({ chapter: 3, mode: 2, pauses: [], hasDataset: true }), REWRITE_BAR_TEXT.dataset);

// ── The gate ────────────────────────────────────────────────────────────────
const ctx = { mode: 2, pureScience: false, hasHypotheses: false, hasAim: true };
const labels = (r: ReturnType<typeof requiredSections>) => (Array.isArray(r) ? r.map((s) => s.label) : r);
eq("socio-legal Ch1 requires Research Methodology", (labels(requiredSections("LAW_NON_DOCTRINAL", 1, { ...ctx, socioLegal: true })) as string[]).includes("Research Methodology"), true);
eq("plain Law survey Ch1 does not", (labels(requiredSections("LAW_NON_DOCTRINAL", 1, ctx)) as string[]).includes("Research Methodology"), false);
eq("socio-legal Ch3 is judged as thematic", requiredSections("LAW_NON_DOCTRINAL", 3, { ...ctx, socioLegal: true }), "THEMATIC");
eq("plain Law survey Ch3 is the methodology", Array.isArray(requiredSections("LAW_NON_DOCTRINAL", 3, ctx)), true);

// ── The conversion ──────────────────────────────────────────────────────────
const ok: ConversionFacts = { modeNumber: 1, locked: true, section: "LAW_DOCTRINAL", projectStatus: "IN_PROGRESS", chapterRunning: false, runStatus: "WAITING_FOR_APPROVAL", chapter3Title: "Consumer Protection and Regulatory Institutions in Digital Lending", humanVersionChapters: [], hasQuestionnaire: false };
eq("EC-00034's facts convert", conversionRefusal(ok), null);
eq("not Law doctrinal", conversionRefusal({ ...ok, section: "BUSINESS" }), CONVERSION_TEXT.notThematicLaw);
eq("not Mode 1", conversionRefusal({ ...ok, modeNumber: 2 }), CONVERSION_TEXT.notThematicLaw);
eq("in QA", conversionRefusal({ ...ok, projectStatus: "IN_QA_REVIEW" }), CONVERSION_TEXT.notInProgress);
eq("a chapter running", conversionRefusal({ ...ok, chapterRunning: true }), CONVERSION_TEXT.running);
eq("the run busy", ["GENERATING", "FETCHING_DATA", "QUALITY_CHECK"].map((s) => conversionRefusal({ ...ok, runStatus: s })), [CONVERSION_TEXT.runBusy, CONVERSION_TEXT.runBusy, CONVERSION_TEXT.runBusy]);
eq("no Chapter 3 title", conversionRefusal({ ...ok, chapter3Title: " " }), CONVERSION_TEXT.noTitle);
eq("a specialist's Chapter 4", conversionRefusal({ ...ok, humanVersionChapters: [4] }), CONVERSION_TEXT.humanVersion(4));
eq("a specialist's Chapter 2 does not block (it is kept)", conversionRefusal({ ...ok, humanVersionChapters: [2] }), null);
eq("a questionnaire already", conversionRefusal({ ...ok, hasQuestionnaire: true }), CONVERSION_TEXT.questionnaire);

// ── The prompts (real prompt library) ───────────────────────────────────────
const base: ChapterPromptInput = {
  chapter: 1,
  department: "Law",
  mode: 2,
  secondaryEvidence: "DOCUMENTS",
  references: [],
  fromEarlierChapters: { aim: "To examine the regulation of digital lending platforms in Nigeria.", objectives: ["To examine the legal framework", "To assess borrowers' experience"], researchQuestions: [], hypotheses: [] },
  thematicTitles: { chapter3: "The Legal and Regulatory Framework of Digital Lending in Nigeria", chapter4: null },
  project: { projectTitle: "The Regulation of Digital Lending Platforms in Nigeria", university: "University of Benin", supervisorName: null, hodName: null, matricNumber: null, projectPartners: null, projectType: "SURVEY_BASED", specialInstructions: null, minimumPages: null, referencingStyle: "NALT" },
} as ChapterPromptInput;

async function prompts() {
  const c1 = await loadChapterPrompt(base);
  eq("Ch1 carries the socio-legal note", c1.text.includes("SOCIO-LEGAL study"), true);
  eq("Ch1 is a Mode 2 chapter", c1.blocksUsed.some((u) => /MODE 2/.test(u)), true);
  const c3 = await loadChapterPrompt({ ...base, chapter: 3 });
  eq("Ch3 is written as Mode 1 doctrinal", [c3.section, c3.template, c3.blocksUsed.some((u) => /MODE 1/.test(u))], ["LAW_DOCTRINAL", "B", true]);
  eq("Ch3 has the legal framework note", c3.text.includes("LEGAL AND REGULATORY FRAMEWORK of a socio-legal study"), true);
  eq("Ch3 keeps the report's footnotes (NALT)", c3.citationPlacement, c1.citationPlacement);
  let refused = "";
  try {
    await loadChapterPrompt({ ...base, chapter: 3, thematicTitles: { chapter3: null, chapter4: null } });
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
  }
  eq("Ch3 without its title is refused", /Chapter 3 title/.test(refused), true);
  let qRefused = "";
  try {
    await loadChapterPrompt({ ...base, chapter: 3, questionnaire: "Q" });
  } catch (e) {
    qRefused = e instanceof Error ? e.message : String(e);
  }
  eq("the questionnaire never goes into a socio-legal Ch3", /Chapters 1, 4/.test(qRefused), true);
  const c4 = await loadChapterPrompt({ ...base, chapter: 4, questionnaire: "THE QUESTIONNAIRE TEXT" });
  eq("Ch4 takes the questionnaire and stays Mode 2", [c4.text.includes("THE QUESTIONNAIRE TEXT"), c4.section], [true, "LAW_NON_DOCTRINAL"]);
  const plain = await loadChapterPrompt({ ...base, chapter: 3, secondaryEvidence: "NONE", thematicTitles: { chapter3: null, chapter4: null } });
  eq("a plain Law survey's Ch3 is unchanged (the methodology)", [plain.section, plain.text.includes("socio-legal")], ["LAW_NON_DOCTRINAL", false]);
}

prompts().then(() => {
  if (failed) {
    console.error(`\n${failed} check(s) failed, ${passed} passed`);
    process.exit(1);
  }
  console.log(`Secondary evidence rules hold (${passed} checks).`);
});
