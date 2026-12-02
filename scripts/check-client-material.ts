/**
 * The client's own material (2 Dec 2026), proven without a database or any
 * Claude call. `npm run check:client-material`.
 *
 * Word-for-word matching, a reply held to its file (what is not in the file is
 * dropped; a PDF is marked to compare), a file that does not fit is set aside,
 * which file the aim and objectives come from (never a guide's examples, never
 * a mix of two files), the chapter plan, the works cited, the COO's ticks, the
 * card's view (drafting waits until confirmed), the Mode 1 titles, and the
 * looser rules for the client's own wording.
 */

import {
  CLIENT_MATERIAL_TEXT,
  DOSSIER_BLOCK_LINE,
  MATERIAL_TOOL_SCHEMA,
  MAX_MATERIAL_CHARS,
  applyUseChoices,
  buildDossierView,
  combineFacts,
  isVerbatim,
  normaliseForMatch,
  readStoredFiles,
  readThematicSuggestion,
  readingFromReply,
  textForReading,
  thematicFromFacts,
  unreadFile,
  type MaterialFile,
  GUIDE_BRIEF_TEXT,
  REWORK_SUGGEST_RATE,
  clientChapterFiles,
  guessCitationKind,
  guideBriefLines,
  parsedFromReply,
  readParsedCitations,
  titleSimilarity,
  voiceRate,
  workMatches,
} from "../src/lib/client-material/rules";
import { validateAim, validateObjectives } from "../src/lib/generation/objectives-rules";
import { tidyChapterTitle } from "../src/lib/generation/objectives-drafter";
import { GENERATION_TEXT, buildChapterBrief } from "../src/lib/generation/chapter-plan";
import { withoutPictures } from "../src/lib/generation/client-chapter";

let failed = 0;
let passed = 0;
function expect(name: string, actual: unknown, wanted: unknown) {
  const a = JSON.stringify(actual);
  const w = JSON.stringify(wanted);
  if (a === w) passed++;
  else {
    failed++;
    console.error(`FAIL ${name}\n  got:    ${a}\n  wanted: ${w}`);
  }
}

// ── Word for word ──
expect("normalising: case, spaces, curly quotes, dashes, a leading numeral, a closing stop", normaliseForMatch("  ii.  To  examine the ‘Rome Statute’ — its reach. "), "to examine the 'rome statute' - its reach");
expect("a line in the file is verbatim, whatever its numbering", isVerbatim("To examine the legal framework", "The specific objectives are:\n(i) to examine the legal framework;\n(ii) to assess"), true);
expect("a reworded line is not", isVerbatim("To analyse the legal framework", "(i) to examine the legal framework;"), false);
expect("a fragment too short to judge is not", isVerbatim("To x", "To x and y"), false);

// ── One file read ──
const chapterOne = [
  "CHAPTER ONE",
  "INTRODUCTION",
  "1.3 Aim and Objectives of the Study",
  "The aim of this study is to examine the impact of armed conflicts on human rights in Africa.",
  "The specific objectives are to:",
  "i. examine the legal framework protecting human rights during armed conflict;",
  "ii. assess the human rights violations during the Nigerian civil war;",
  "iii. evaluate the effectiveness of the African human rights system.",
  "1.2.1 Research Questions",
  "1. What is the legal framework protecting human rights during armed conflict?",
  "1.7 Synopsis",
  "Chapter three examines international humanitarian law in Africa.",
  "Chapter four turns to the war itself.",
  "FOOTNOTES",
  "1 Geneva Convention IV 1949, art 3.",
].join("\n");
const reply = {
  kind: "EXISTING_CHAPTERS",
  chapters: [1, 1, 9],
  fits: true,
  mismatch: "",
  summary: "The student's Chapter One.",
  aim: "The aim of this study is to examine the impact of armed conflicts on human rights in Africa.",
  objectives: [
    "i. examine the legal framework protecting human rights during armed conflict",
    "assess the human rights violations during the Nigerian civil war",
    "To evaluate how well the African system works", // reworded: not in the file
  ],
  researchQuestions: ["What is the legal framework protecting human rights during armed conflict?"],
  chapterTitles: [
    { chapter: 1, title: "CHAPTER ONE: Introduction", asWritten: true },
    { chapter: 3, title: "International Humanitarian Law in Africa", asWritten: true },
    { chapter: 4, title: "The Nigerian Civil War and Human Rights", asWritten: false },
    { chapter: 12, title: "Nope", asWritten: false },
  ],
  citations: ["Geneva Convention IV 1949, art 3.", "Geneva Convention IV 1949, art 3.", "x"],
  guideRules: [{ topic: "referencing", rule: "Use OSCOLA" }],
};
const read = readingFromReply({ fileId: "f1", fileName: "Chapter 1.docx" }, reply, chapterOne);
expect("kind, chapters (deduplicated, out-of-range dropped)", [read.kind, read.chapters], ["EXISTING_CHAPTERS", [1]]);
expect("the aim is kept word for word", read.aim, reply.aim);
expect("objectives in the file are kept (marker stripped), the reworded one dropped", read.objectives, [
  "examine the legal framework protecting human rights during armed conflict",
  "assess the human rights violations during the Nigerian civil war",
]);
expect("the dropped line is listed for the COO", read.dropped, ["To evaluate how well the African system works"]);
expect("research questions kept", read.researchQuestions, ["What is the legal framework protecting human rights during armed conflict?"]);
expect("chapter titles: prefix removed, out of range dropped, 'as written' believed only when in the file", read.chapterTitles, [
  { chapter: 1, title: "Introduction", asWritten: true },
  { chapter: 3, title: "International Humanitarian Law in Africa", asWritten: true },
  { chapter: 4, title: "The Nigerian Civil War and Human Rights", asWritten: false },
]);
expect("citations deduplicated, junk dropped", read.citations, ["Geneva Convention IV 1949, art 3."]);
expect("a chapter carries no guide rules", read.guideRules, []);
expect("a fitting file is used by default", [read.fits, read.use, read.unverifiable], [true, true, false]);

const pdf = readingFromReply({ fileId: "f2", fileName: "Topic.pdf" }, { ...reply, kind: "TOPIC_APPROVAL", objectives: ["To anything at all here"] }, null);
expect("a PDF cannot be checked: kept and marked to compare", [pdf.objectives, pdf.unverifiable, pdf.dropped], [["To anything at all here"], true, []]);

const wrongGuide = readingFromReply(
  { fileId: "g2", fileName: "Medicine guide.pdf" },
  { kind: "GUIDELINE", chapters: [], fits: false, mismatch: "", summary: "A Medicine guide.", aim: "", objectives: [], researchQuestions: [], chapterTitles: [], citations: [], guideRules: [{ topic: "length", rule: "60 pages" }] },
  null,
);
expect("a file that does not fit is set aside, with a reason", [wrongGuide.fits, wrongGuide.use, wrongGuide.mismatch], [false, false, "It does not appear to belong to this order."]);
expect("an unknown kind reads as OTHER; a list sent as a JSON string is read", readingFromReply({ fileId: "x", fileName: "x" }, { kind: "essay", citations: '["Smith 2020, p. 4"]' }, null).kind === "OTHER" && readingFromReply({ fileId: "x", fileName: "x" }, { kind: "EXISTING_CHAPTERS", citations: '["Smith 2020, p. 4"]' }, null).citations.length === 1, true);

// ── Several files together ──
const guide = readingFromReply(
  { fileId: "g1", fileName: "NALT guide.docx" },
  {
    kind: "GUIDELINE",
    chapters: [],
    fits: true,
    mismatch: "",
    summary: "The Faculty of Law guide.",
    aim: "",
    objectives: ["To examine the example topic"],
    researchQuestions: [],
    chapterTitles: [{ chapter: 2, title: "Literature Review", asWritten: true }, { chapter: 3, title: "Guide Chapter Three", asWritten: true }],
    citations: ["A guide citation, 2001"],
    guideRules: [{ topic: "referencing", rule: "Use NALT footnotes." }, { topic: "nonsense", rule: "Margins 1 inch." }],
  },
  "To examine the example topic\nLiterature Review\nGuide Chapter Three",
);
const topicForm = readingFromReply(
  { fileId: "t1", fileName: "Topic form.docx" },
  { kind: "TOPIC_APPROVAL", chapters: [], fits: true, mismatch: "", summary: "", aim: "", objectives: ["To study something else entirely"], researchQuestions: [], chapterTitles: [], citations: [], guideRules: [] },
  "To study something else entirely",
);
const all = [guide, topicForm, read];
const facts = combineFacts(all);
expect("the aim and objectives come from the student's Chapter One, not the topic form or the guide", [facts.aim, facts.objectives.length], [reply.aim, 2]);
expect("chapter plan: the student's own; a guide's headings are the guide's chapters, never the plan", facts.chapterTitles, {
  "1": { title: "Introduction", asWritten: true, fileId: "f1" },
  "3": { title: "International Humanitarian Law in Africa", asWritten: true, fileId: "f1" },
  "4": { title: "The Nigerian Civil War and Human Rights", asWritten: false, fileId: "f1" },
});
expect("works cited come from the student's chapters only", facts.citations.map((c) => c.text), ["Geneva Convention IV 1949, art 3."]);
expect("the guide's rules are kept (an unknown topic reads as other)", facts.guideRules.map((r) => [r.topic, r.rule]), [["referencing", "Use NALT footnotes."], ["other", "Margins 1 inch."]]);
expect("chapters already written", facts.existingChapters, [1]);
expect("a dropped line is a note", facts.notes.some((n) => n.includes("not in the file word for word")), true);

const noChapter = combineFacts([guide, topicForm]);
expect("without a chapter: the topic form gives the objectives; a guide's examples never do", noChapter.objectives, ["To study something else entirely"]);
expect("a guide alone gives no aim or objectives", combineFacts([guide]).objectives, []);
expect("objectives without an aim: a note says one will be drafted", combineFacts([topicForm]).notes.some((n) => n.includes("one aim will be drafted")), true);

const untickedChapter = applyUseChoices(all, { f1: false, nope: true });
expect("unticking the chapter: the topic form takes over", combineFacts(untickedChapter).objectives, ["To study something else entirely"]);
expect("a mismatched file kept by hand counts, and is noted", combineFacts(applyUseChoices([wrongGuide], { g2: true })).notes.some((n) => n.includes("kept by hand")), true);
expect("a skipped file is never used, even ticked", applyUseChoices([unreadFile({ fileId: "s", fileName: "old.doc" }, "skipped", "old Word")], { s: true })[0].use, false);
expect("stored files read back; junk skipped", readStoredFiles([read, null, { fileId: 3 }, "x"]).length, 1);

// ── The Mode 1 titles ──
expect("both Chapter 3 and 4 in the plan: they are the suggestion", thematicFromFacts(facts), {
  chapter3: "International Humanitarian Law in Africa",
  chapter4: "The Nigerian Civil War and Human Rights",
  from: "client",
});
expect("only one of them: no suggestion from the client", thematicFromFacts(combineFacts([guide])), null);
expect("stored suggestion reads back", [readThematicSuggestion({ chapter3: "A", chapter4: "B", from: "drafted" }), readThematicSuggestion({ chapter3: "A" }), readThematicSuggestion(null)], [
  { chapter3: "A", chapter4: "B", from: "drafted" },
  null,
  null,
]);
expect("a drafted title is tidied", [tidyChapterTitle("Chapter Three: The Law of Armed Conflict."), tidyChapterTitle("x"), tidyChapterTitle(5)], ["The Law of Armed Conflict", null, null]);

// ── The card ──
const t0 = Date.parse("2026-12-02T10:00:00Z");
const row = (over: Partial<Parameters<typeof buildDossierView>[0] & object>) => ({
  status: "READ",
  files: all,
  aim: null,
  objectives: [],
  researchQuestions: [],
  chapterTitles: null,
  citations: null,
  guideRules: null,
  existingChapters: [],
  notes: [],
  lockedUntil: null,
  lastError: null,
  readAt: new Date(t0),
  confirmedAt: null,
  updatedAt: new Date(t0),
  ...over,
});
expect("no files and no row: no section", buildDossierView(null, { fileCount: 0, locked: false }), null);
const unread = buildDossierView(null, { fileCount: 2, locked: false, now: t0 })!;
expect("files not read: drafting waits, Read is offered", [unread.status, unread.blocksDrafting, unread.canRead, unread.givesObjectives], ["NONE", true, true, false]);
const readView = buildDossierView(row({}), { fileCount: 3, locked: false, now: t0 })!;
expect("read, not confirmed: still waits; Confirm is offered", [readView.blocksDrafting, readView.canConfirm, readView.facts?.objectives.length], [true, true, 2]);
const confirmed = buildDossierView(row({ status: "CONFIRMED", confirmedAt: new Date(t0) }), { fileCount: 3, locked: false, now: t0 })!;
expect("confirmed with objectives: drafting goes ahead and uses them", [confirmed.blocksDrafting, confirmed.givesObjectives], [false, true]);
const confirmedNone = buildDossierView(row({ status: "CONFIRMED", files: [guide] }), { fileCount: 1, locked: false, now: t0 })!;
expect("confirmed without objectives: drafting goes ahead and writes them", [confirmedNone.blocksDrafting, confirmedNone.givesObjectives], [false, false]);
const live = buildDossierView(row({ status: "READING", lockedUntil: new Date(t0 + 60_000), updatedAt: new Date(t0) }), { fileCount: 3, locked: false, now: t0 })!;
expect("reading under a live lease: running, no Read again", [live.running, live.stopped, live.canRead], [true, false, false]);
const quiet = buildDossierView(row({ status: "READING", lockedUntil: new Date(t0 - 1), updatedAt: new Date(t0 - 4 * 60_000) }), { fileCount: 3, locked: false, now: t0 })!;
expect("a read gone quiet: stopped, with Read again and a reason", [quiet.running, quiet.stopped, quiet.canRead, Boolean(quiet.error)], [false, true, true, true]);
const lockedView = buildDossierView(row({ status: "CONFIRMED" }), { fileCount: 3, locked: true, now: t0 })!;
expect("a locked card offers neither read nor confirm", [lockedView.canRead, lockedView.canConfirm], [false, false]);
expect("the block line names the files", DOSSIER_BLOCK_LINE.includes("client's files"), true);

// ── The client's own wording ──
const clientObjectives = ["examine the legal framework protecting human rights during armed conflict", "assess the violations"];
expect("HQ's form refuses the client's wording…", validateObjectives(clientObjectives).ok, false);
expect("…the client's rule keeps it, word for word", validateObjectives(clientObjectives, { fromClient: true }), { ok: true, objectives: clientObjectives });
expect("the client's rule still refuses nothing, nine, a repeat", [
  validateObjectives([], { fromClient: true }).ok,
  validateObjectives(Array.from({ length: 9 }, (_, i) => `objective number ${i} here`), { fromClient: true }).ok,
  validateObjectives(["the same objective", "The same objective"], { fromClient: true }).ok,
], [false, false, false]);
expect("an aim in the client's own form passes their rule, not HQ's", [
  validateAim("This research seeks to examine armed conflict and human rights in Africa.").ok,
  validateAim("This research seeks to examine armed conflict and human rights in Africa.", { fromClient: true }).ok,
  validateAim("Too short.", { fromClient: true }).ok,
], [false, true, false]);

// ── What Claude is sent ──
const order = { title: "The impact of armed conflicts", department: "Law", faculty: "Law", university: "AAU", level: "Undergraduate (final year)", service: "Final Year Project" };
expect("the user prompt carries the order and the file's text", [CLIENT_MATERIAL_TEXT.user(order, "c1.docx", "TEXT").includes("Department: Law"), CLIENT_MATERIAL_TEXT.user(order, "c1.docx", "TEXT").endsWith("TEXT")], [true, true]);
expect("a PDF is said to be attached", CLIENT_MATERIAL_TEXT.user(order, "g.pdf", null).includes("attached above as a PDF"), true);
expect("the system prompt forbids writing objectives", CLIENT_MATERIAL_TEXT.system.includes("COPY, NEVER WRITE"), true);
expect("the tool requires every field", MATERIAL_TOOL_SCHEMA.required.length, Object.keys(MATERIAL_TOOL_SCHEMA.properties).length);
const long = "A".repeat(MAX_MATERIAL_CHARS + 5_000) + "REFERENCES-TAIL";
expect("a long file keeps its head and its tail (the reference list)", [textForReading(long).length <= MAX_MATERIAL_CHARS + 100, textForReading(long).endsWith("REFERENCES-TAIL")], [true, true]);
expect("a short file is sent whole", textForReading("one\r\n\r\n\r\n\r\ntwo"), "one\n\ntwo");

// ── Step 3: the client's citations ──
expect("kinds guessed from the citation alone", [
  guessCitationKind("Abacha v Fawehinmi (2000) 6 NWLR (Pt 660) 228"),
  guessCitationKind("Constitution of the Federal Republic of Nigeria 1999 (as amended)"),
  guessCitationKind("African Charter on Human and Peoples' Rights 1981"),
  guessCitationKind("Achebe, C. (2012). There Was a Country. New York: Penguin Press."),
  guessCitationKind("Ibid, 34."),
], ["CASE", "STATUTE", "TREATY", "WORK", "OTHER"]);
const parsed = parsedFromReply("Smith, J. (2019). Armed conflict and rights. Journal of Peace, 4(2), 1-20. https://doi.org/10.1234/JP.2019.55.", { kind: "work", authors: "Smith", year: 2019, title: "“Armed conflict and rights”", doi: "10.9999/invented" });
expect("a parsed row: kind normalised, quotes stripped, the DOI only as written in the citation", [parsed.kind, parsed.title, parsed.doi, parsed.year], ["WORK", "Armed conflict and rights", "10.1234/jp.2019.55", 2019]);
expect("a row the model missed falls back to the guess, with no invented parts", parsedFromReply("Abacha v Fawehinmi (2000) 6 NWLR 228", undefined), { text: "Abacha v Fawehinmi (2000) 6 NWLR 228", kind: "CASE", authors: "", year: null, title: null, doi: null });
expect("stored parsed citations read back; junk skipped", readParsedCitations([parsed, { text: 1 }, null]).length, 1);
expect("title similarity: the same title, reworded case and stop words aside", [titleSimilarity("The Biafran War and Postcolonial Humanitarianism", "the biafran war and postcolonial humanitarianism"), titleSimilarity("Armed conflict", "Climate finance") ], [1, 0]);
const cite = { text: "x", kind: "WORK" as const, authors: "Heerten", year: 2017, title: "The Biafran War and Postcolonial Humanitarianism: Spectacles of Suffering", doi: null };
expect("a work matches: same title and year", workMatches(cite, { doi: "10.1/a", title: "The Biafran War and Postcolonial Humanitarianism: Spectacles of Suffering", year: 2017, authors: "Heerten, L." }), true);
expect("a similar but different work does not", workMatches(cite, { doi: "10.1/b", title: "Postcolonial Humanitarianism in West Africa", year: 2017, authors: "Okafor, B." }), false);
expect("a near title ten years apart does not", workMatches(cite, { doi: "10.1/c", title: "The Biafran War and Postcolonial Humanitarianism: Spectacles of Suffering", year: 2007, authors: "Heerten, L." }), false);
expect("a review of the book (same title, another author) is not the book", workMatches({ ...cite, authors: "Achebe", title: "There Was a Country: A Personal History of Biafra", year: 2012 }, { doi: "10.5860/choice.51-1026", title: "There Was a Country: A Personal History of Biafra", year: 2013, authors: "Smith, R." }), false);
expect("a body's document with no year matches nothing by title alone", workMatches({ ...cite, authors: "", title: "The Universal Declaration of Human Rights", year: null }, { doi: "10.1007/x", title: "The Universal Declaration of Human Rights", year: 1979, authors: "Robinson, N." }), false);
expect("the same DOI always matches", workMatches({ ...cite, doi: "10.1/x" }, { doi: "10.1/X", title: "Anything", year: null, authors: "" }), true);

// ── Step 4: the client's chapters ──
const oneChapter = read;
const fullDraft = { ...read, fileId: "f9", fileName: "Whole project.docx", chapters: [1, 2, 3] };
const pdfChapter = { ...read, fileId: "f8", fileName: "Chapter 2.pdf", chapters: [2] };
const starts = clientChapterFiles([oneChapter, fullDraft, pdfChapter, guide]);
expect("one chapter per Word file starts that chapter", [...starts.byChapter.entries()], [[1, "f1"]]);
expect("a file of several chapters, or a PDF, is not used and the card says why", starts.notes.length, 2);
expect("a set-aside file starts nothing", clientChapterFiles(applyUseChoices([oneChapter], { f1: false })).byChapter.size, 0);
expect("the voice rate is findings per 1,000 words", [voiceRate(6, 2000), voiceRate(0, 0)], [3, 0]);
expect("Rework is suggested from 3 per 1,000", REWORK_SUGGEST_RATE, 3);

// ── Step 5: the guide in the chapters ──
expect("no guide: nothing in the brief", guideBriefLines([]), []);
const guideLines = guideBriefLines([{ topic: "referencing", rule: "Use NALT footnotes." }, { topic: "other", rule: "" }]);
expect("the guide's rules ride in the brief, ranked above the general instructions, never above the hard rules", [guideLines[0], guideLines[1], guideLines.length, guideLines[2].includes("never override")], [GUIDE_BRIEF_TEXT.heading, "- Use NALT footnotes.", 3, true]);

const briefBase = { chapter: 1 as const, projectTitle: "T", university: "U", department: "Law", template: "B" as const, objectives: ["To x y z"] };
const plain = buildChapterBrief(briefBase);
const withGuide = buildChapterBrief({ ...briefBase, guideLines: guideLines, reworkBase: ["[H1] CHAPTER ONE", "The client's text."].join("\n") });
expect("a brief without client material is unchanged by the new fields", buildChapterBrief({ ...briefBase, guideLines: [], reworkBase: null }) === plain, true);
expect("the brief carries the guide and, on a Rework, the client's text after the heading", [withGuide.includes(GUIDE_BRIEF_TEXT.heading), withGuide.includes(GENERATION_TEXT.reworkHeading), withGuide.endsWith("The client's text.")], [true, true, true]);
expect("figures in an imported chapter become placeholders", withoutPictures(["Text", "[IMAGE: img1 | 400x300]", "More"].join("\n")), { text: ["Text", "[FIGURE PLACEHOLDER]", "More"].join("\n"), pictures: 1 });

const _typecheck: MaterialFile = read;
void _typecheck;
console.log(`check:client-material — ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
