/**
 * Phase D8 checks (no database, no Claude): the quality gate's 89 checks on a
 * structurally complete Business report (scripts/fixtures/quality-fixture.ts),
 * then one change at a time that must fail exactly its rule: Word XML edits for
 * Layer 1, chapter edits for voice, references and structure. Also the scoring
 * (85 of 89, the CRITICAL block), the 30-minute recall, the failure block a
 * re-generated chapter carries, the phrase tables against
 * prompts/shared/anti_ai_rules.md and the required sections against the
 * chapter prompt files.
 *
 *   npm run check:quality
 */

import { headingsWithBlankLine } from "@/lib/assembly/heading-gaps";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AssemblyInput } from "../src/lib/assembly/assemble";
import { referenceDuplicateKey } from "../src/lib/assembly/text-rules";
import { distinctNoteNumbers } from "../src/lib/quality/structural-checks";
import { isLawSection, NALT_RQ_SUBSECTION, NALT_SECTIONS } from "../src/lib/law/nalt";
import { buildChapterBrief } from "../src/lib/generation/chapter-plan";
import { extractDepartmentSection, type ChapterNumber } from "../src/lib/generation/prompt-loader";
import type { SectionKey } from "../src/lib/generation/department-map";
import { TRANSITIONS } from "../src/lib/pipeline";
import { briefStatements, failureLinesForChapter, knownCommonCitation } from "../src/lib/quality-gate";
import { finishReport, prepareReport, type AiResults, type PreparedReport } from "../src/lib/quality/evaluate";
import { runFormattingChecks, FORMATTING_RULES, type DocxParts } from "../src/lib/quality/formatting-checks";
import { recallState, recallWindowEnd, RECALL_WINDOW_MINUTES } from "../src/lib/quality/recall";
import { requiredSections } from "../src/lib/quality/required-sections";
import { scoreQuality, LAYER_TOTALS, MAX_FAILURES, PASS_MARK, QUALITY_TOTAL } from "../src/lib/quality/score";
import type { TraceabilityResult } from "../src/lib/quality/structural-checks";
import type { CheckResult, QualityLayer } from "../src/lib/quality/types";
import { BANNED_OPENERS, META_PHRASES, PROMOTIONAL, TRANSITION_WORDS, fixMechanicalVoice, scanVoice, validateAiVoiceFindings } from "../src/lib/quality/voice-scan";
import { proseParagraphs, splitSentences } from "../src/lib/quality/prose";
import { parseStoredPath } from "../src/lib/files/paths";
import { generatedReportPath } from "../src/lib/services/deliverables";
import { FIXTURE_OBJECTIVES, FIXTURE_REFERENCES, FIXTURE_TITLE, fixtureChapters, type FixtureChapter } from "./fixtures/quality-fixture";
import { QUESTIONNAIRE_FIXTURE } from "./fixtures/questionnaire-fixture";
import { E_OBJECTIVES, E_REFERENCES, E_THEMATIC, E_TITLE, endnotesChapters } from "./fixtures/endnotes-fixture";

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}
const eq = (label: string, got: unknown, want: unknown) => check(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ─── D7b: the Claude-written preliminary pages, as the gate scores them ─────

const ABSTRACT_SENTENCES = [
  "The study examined mobile money adoption among market traders in Lagos State.",
  "It set out to measure how perceived usefulness, ease of use and transaction cost shaped the use of mobile money for daily sales.",
  "A structured questionnaire was given to traders in four markets, and the returned copies were analysed with multiple regression.",
  "Perceived usefulness raised adoption, ease of use raised it by a smaller margin, and transaction cost lowered it.",
  "Traders who kept written sales records used mobile money more often than those who did not.",
  "The study concludes that fees and network failures, not a lack of interest, hold traders back.",
  "It recommends lower transfer charges for small payments and agent points inside each market.",
];
/** About 260 words of plain third-person abstract (the sentences repeated, cut at a full stop). */
const GOOD_ABSTRACT = [0, 1, 2]
  .map(() => ABSTRACT_SENTENCES.join(" "))
  .join("\n\n")
  .split(" ")
  .slice(0, 262)
  .join(" ")
  .replace(/[^.]*$/, "");
const GOOD_ACK = [
  "The researcher wishes to express gratitude to Dr. K. Bello for the guidance and careful reading of every chapter.",
  "Special appreciation goes to the parents of the researcher, whose support sustained the work through every stage of the programme.",
].join("\n\n");
const pagesWith = (over: Partial<NonNullable<AssemblyInput["preliminary"]>> = {}): Partial<AssemblyInput> => ({
  preliminary: { acknowledgement: GOOD_ACK, abstract: GOOD_ABSTRACT, abbreviations: [{ token: "SPSS", expansion: "Statistical Package for the Social Sciences" }], needsReview: false, ...over },
});
const OPENER = "In today’s rapidly evolving world, traders face new ways to pay.";

/** Mode 2 (9 Dec 2026): the approved questionnaire printed as Annexures 1 and 2 costs the report nothing. */
async function checkAnnexures(cleanScore: number) {
  const run = await prepare(fixtureChapters(), { annexures: QUESTIONNAIRE_FIXTURE });
  const res = finish(run.prepared, run.chapters);
  const doc = run.prepared.parts.document;
  eq("annexures: no check fails", failed(res.checks), []);
  check("annexures: the same score as without them", res.score.qualityScore === cleanScore, String(res.score.qualityScore));
  // The appendix writer (10 Dec 2026, founder): the questionnaire is lettered like every other appendix and listed.
  check("annexures: lettered Appendix A and B in the Appendix Heading style, after the references", /<w:pStyle w:val="AppendixHeading"\/>(?:(?!<\/w:p>)[\s\S])*APPENDIX A: INFORMED CONSENT/.test(doc) && doc.includes("APPENDIX B: QUESTIONNAIRE") && doc.lastIndexOf("APPENDIX A: INFORMED") > doc.lastIndexOf(">REFERENCES<"));
  for (const id of ["LA1", "LA2", "LA3"]) check(`annexures: ${id} passes (the List of Appendices lists them)`, statusOf(res.checks, id) === "PASS", JSON.stringify(byId(res.checks, id)));
  check("annexures: the questionnaire's tables are in the report", (doc.match(/<w:cantSplit\/>/g) ?? []).length >= 22);
}

async function checkWrittenPrelims() {
  const written = await prepare(fixtureChapters(), pagesWith());
  const ok = finish(written.prepared, written.chapters);
  check("D7b: written pages -> ST1 PASS", statusOf(ok.checks, "ST1") === "PASS", JSON.stringify(byId(ok.checks, "ST1").issues));
  check("D7b: written pages -> still full marks", ok.score.qualityScore === QUALITY_TOTAL && ok.score.passed, String(ok.score.qualityScore));
  check("D7b: plain pages give the voice check nothing to say", !byId(ok.checks, "VOICE").issues.some((i) => i.chapter == null), JSON.stringify(byId(ok.checks, "VOICE").issues.filter((i) => i.chapter == null)));
  check("D7b: the scored copy carries the abstract", written.prepared.parts.document.includes("mobile money adoption among market traders"));
  eq("D7b: no prelim placeholder recorded once written", written.prepared.report.prelimPlaceholders, []);

  const short = finish((await prepare(fixtureChapters(), pagesWith({ abstract: ABSTRACT_SENTENCES.join(" "), needsReview: true }))).prepared, written.chapters);
  check("D7b: abstract flagged for review -> ST1 WARN with its word count", statusOf(short.checks, "ST1") === "WARN" && byId(short.checks, "ST1").issues.some((i) => /^The abstract is \d+ words; it should be 240–320\./.test(i.message)), JSON.stringify(byId(short.checks, "ST1").issues));

  const blank = finish((await prepare(fixtureChapters(), pagesWith({ acknowledgement: GOOD_ACK.replace("Dr. K. Bello", "Dr. [SUPERVISOR_NAME]") }))).prepared, written.chapters);
  check("D7b: a [BLANK] in the acknowledgement -> ST1 WARN naming it", byId(blank.checks, "ST1").issues.some((i) => i.message.includes("[SUPERVISOR_NAME]")), JSON.stringify(byId(blank.checks, "ST1").issues));

  const empty = await prepare(fixtureChapters(), pagesWith({ acknowledgement: "  " }));
  check("D7b: an empty stored acknowledgement keeps its placeholder", empty.prepared.report.prelimPlaceholders.includes("[ACKNOWLEDGEMENT TO BE SUPPLIED]") && empty.prepared.parts.document.includes("[ACKNOWLEDGEMENT TO BE SUPPLIED]"));
  check("D7b: ... and ST1 says it is not written", byId(finish(empty.prepared, empty.chapters).checks, "ST1").issues.some((i) => /^Not written: \[ACKNOWLEDGEMENT/.test(i.message)));

  const opener = await prepare(fixtureChapters(), pagesWith({ abstract: OPENER + " " + GOOD_ABSTRACT }));
  const openerRun = finish(opener.prepared, opener.chapters);
  const prelimVoice = byId(openerRun.checks, "VOICE").issues.filter((i) => i.chapter == null);
  check("D7b: a banned opener in the abstract is found", prelimVoice.some((i) => /in the abstract/.test(i.message)), JSON.stringify(prelimVoice));
  check("D7b: ... as a WARN for the COO, not a failure", prelimVoice.length > 0 && prelimVoice.every((i) => i.level === "WARN") && statusOf(openerRun.checks, "VOICE") !== "FAIL");
  check("D7b: ... whose fix points at the Preliminary pages card", prelimVoice.length > 0 && prelimVoice.every((i) => /Preliminary pages card/.test(i.fix ?? "")));

  const firstPerson = await prepare(fixtureChapters(), pagesWith({ acknowledgement: "I wish to thank Dr. K. Bello for the guidance given throughout the work on this project and for reading every chapter." }));
  const fpIssues = byId(finish(firstPerson.prepared, firstPerson.chapters).checks, "VOICE").issues;
  // 15 Dec 2026: the acknowledgement is the student speaking, so first person is right there (and still wrong in the abstract).
  check("D7b: first person in the acknowledgement is left alone", !fpIssues.some((i) => i.chapter == null), JSON.stringify(fpIssues.filter((i) => i.chapter == null)));
  const fpAbstract = await prepare(fixtureChapters(), pagesWith({ abstract: `We surveyed the traders. ${GOOD_ABSTRACT}` }));
  check("D7b: first person in the abstract is found", byId(finish(fpAbstract.prepared, fpAbstract.chapters).checks, "VOICE").issues.some((i) => /First person in the abstract/.test(i.message)));
  const stock = await prepare(fixtureChapters(), pagesWith({ acknowledgement: "I thank Dr. K. Bello for the patient guidance and constructive criticism given on every chapter of this project." }));
  const stockIssues = byId(finish(stock.prepared, stock.chapters).checks, "VOICE").issues.filter((i) => i.chapter == null);
  check("a banned stock phrase in the acknowledgement is named for the COO", stockIssues.length === 1 && /constructive criticism, patient/.test(stockIssues[0].fix ?? ""), JSON.stringify(stockIssues));

  const chapterBased = finish((await prepare(fixtureChapters(), { ...pagesWith({ abstract: OPENER + " " + GOOD_ABSTRACT }), includePrelims: false })).prepared, written.chapters);
  check("D7b: a chapter-based order scans no preliminary pages", !byId(chapterBased.checks, "VOICE").issues.some((i) => i.chapter == null));
}

// ─── The fixture report and a pure run of the gate ───────────────────────────

function inputFor(chapters: FixtureChapter[], over: Partial<AssemblyInput> = {}): AssemblyInput {
  return {
    projectCode: "EC-QA-CHECK",
    title: FIXTURE_TITLE,
    student: { name: "Ada Obi", matric: "190404001" },
    university: "University of Lagos",
    faculty: "Management Sciences",
    department: "Business Administration",
    supervisor: "Dr. K. Bello",
    hod: "Prof. T. Adeyemi",
    submission: new Date("2026-10-15T12:00:00Z"),
    dedication: { type: "God", details: null },
    acknowledgementNote: "Thank Dr. Bello and my parents",
    mode: 2,
    section: "BUSINESS",
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: chapters.map((c) => ({ number: c.number, text: c.text })),
    references: FIXTURE_REFERENCES,
    includePrelims: true,
    ...over,
  };
}

/** Every objective reported in Chapter Four and achieved in Chapter Five (what a good trace looks like). */
const GOOD_TRACE: TraceabilityResult = {
  objectives: FIXTURE_OBJECTIVES.map((_, i) => ({ index: i + 1, reported: true, reportQuote: "x", reportQuoteFound: true, verdict: "ACHIEVED", verdictQuote: "y", verdictQuoteFound: true })),
};
const NO_AI: AiResults = { voice: [], voiceNotes: [], support: { results: [], checked: 0, total: 0 }, traceability: GOOD_TRACE, errors: [] };

async function prepare(chapters = fixtureChapters(), over: Partial<AssemblyInput> = {}): Promise<{ prepared: PreparedReport; chapters: FixtureChapter[] }> {
  const prepared = await prepareReport({ input: inputFor(chapters, over), references: FIXTURE_REFERENCES, knownCommon: knownCommonCitation });
  return { prepared, chapters };
}

function finish(prepared: PreparedReport, chapters: FixtureChapter[], ai: Partial<AiResults> = {}, ctx: { pureScience?: boolean; objectives?: string[]; aim?: string | null } = {}) {
  return finishReport(prepared, { ...NO_AI, ...ai }, {
    aim: ctx.aim ?? null,
    objectives: ctx.objectives ?? FIXTURE_OBJECTIVES,
    pureScience: ctx.pureScience ?? false,
    supervisorToc: false,
    plans: new Map(chapters.map((c) => [c.number, c.plan])),
  });
}

const byId = (checks: CheckResult[], id: string) => checks.find((c) => c.id === id)!;
const statusOf = (checks: CheckResult[], id: string) => byId(checks, id)?.status;
const failed = (checks: CheckResult[]) => checks.filter((c) => c.status === "FAIL").map((c) => c.id);

/** One chapter's text changed by `edit`. */
function withChapter(n: number, edit: (t: string) => string): FixtureChapter[] {
  return fixtureChapters().map((c) => (c.number === n ? { ...c, text: edit(c.text) } : c));
}

/** Layer 1 on hand-edited XML: only that rule should fail. */
function formattingWith(prepared: PreparedReport, edit: (p: DocxParts) => DocxParts): CheckResult[] {
  return runFormattingChecks(edit({ ...prepared.parts, footers: { ...prepared.parts.footers } }), {
    input: prepared.input,
    report: prepared.report,
    profile: "FYP_STANDARD",
    knownCommon: knownCommonCitation,
  });
}
const replaceOnce = (s: string, a: string | RegExp, b: string) => {
  const out = s.replace(a, b);
  if (out === s) throw new Error(`fixture edit did not apply: ${a}`);
  return out;
};

(async () => {
  // ── The clean report ─────────────────────────────────────────────────────
  const { prepared, chapters } = await prepare();
  const clean = finish(prepared, chapters);
  const layerCount = (layer: QualityLayer) => clean.checks.filter((c) => c.layer === layer).length;
  eq(`${QUALITY_TOTAL} checks: 73 formatting, 1 voice, 1 reference, 19 structural`, [clean.checks.length, layerCount("formatting"), layerCount("voice"), layerCount("reference"), layerCount("structural")], [QUALITY_TOTAL, 73, 1, 1, 19]);
  eq("formatting rule list is the 71 of formatting_rules.md plus the two a journal paper adds, in order", FORMATTING_RULES.map((r) => r.id).join(" "), "F1 F2 F3 F4 F5 F6 S1 S2 S3 S4 S5 MG1 MG2 MG3 MG4 AL1 AL2 AL3 AL4 H1 H2 H3 H4 P1 P2 P3 P4 P5 PN1 PN2 PN3 PN4 T1 T2 T3 T4 T5 T6 T7 T8 FG1 FG2 FG3 FG4 FG5 FG6 EQ1 EQ2 EQ3 EQ4 EQ5 TOC1 TOC2 TOC3 TOC4 TOC5 LF1 LF2 LF3 LT1 LT2 LT3 LA1 LA2 LA3 R1 R2 R3 R4 R5 R6 PUB1 PUB2");
  eq("clean fixture: no check fails", failed(clean.checks), []);
  check("clean fixture: full marks, passed", clean.score.qualityScore === QUALITY_TOTAL && clean.score.passed, `${clean.score.qualityScore}, passed ${clean.score.passed}`);
  eq("clean fixture: layer scores", [clean.score.formattingScore, clean.score.structuralScore, clean.score.referenceScore, clean.score.voiceScore], [LAYER_TOTALS.formatting, LAYER_TOTALS.structural, LAYER_TOTALS.reference, LAYER_TOTALS.voice]);
  eq("clean fixture: not-applicable rules", clean.checks.filter((c) => c.status === "NA").map((c) => c.id), ["LA1", "LA2", "LA3", "PUB1", "PUB2", "ST17", "ST18", "ST19"]);
  check("FIX 2: Davis (1989) is a WARN on the reference check, not a failure", statusOf(clean.checks, "REF") === "WARN" && byId(clean.checks, "REF").issues.some((i) => i.level === "WARN" && /Davis \(1989\) is cited but is not among the verified references/.test(i.message)));
  check("FIX 2: Yamane (1967) is a WARN too", byId(clean.checks, "REF").issues.some((i) => i.level === "WARN" && /Yamane \(1967\)/.test(i.message)));
  check("FIX 2: the known citations cost no point", clean.score.referenceScore === 1);
  check("reference summary names the relevance split", /CORE/.test(byId(clean.checks, "REF").summary), byId(clean.checks, "REF").summary);
  check("36 verified references cited (ST12)", prepared.match.cited.length === 36, String(prepared.match.cited.length));
  check("D7b: pages not written -> ST1 WARN naming them", statusOf(clean.checks, "ST1") === "WARN" && byId(clean.checks, "ST1").issues.some((i) => /^Not written: .*ABSTRACT/.test(i.message)), JSON.stringify(byId(clean.checks, "ST1").issues));
  check("D7b: no \"written by the specialist\" wording left in ST1", !byId(clean.checks, "ST1").issues.some((i) => /specialist/i.test(i.message)));
  await checkWrittenPrelims();
  await checkAnnexures(clean.score.qualityScore);
  check("title page carries the degree (FIX 1, via the gate's build)", /BACHELOR OF SCIENCE \(B\.Sc\)/.test(prepared.parts.document));

  // ── Layer 1: one XML change, one failure ─────────────────────────────────
  const l1 = (label: string, id: string, edit: (p: DocxParts) => DocxParts, extra: string[] = []) => {
    const res = formattingWith(prepared, edit);
    const f = res.filter((r) => r.status === "FAIL").map((r) => r.id).sort();
    eq(`L1 ${label}`, f, [id, ...extra].sort());
    return res;
  };
  l1("Arial run fails F1 (CRITICAL)", "F1", (p) => ({ ...p, document: replaceOnce(p.document, "<w:t xml:space=\"preserve\">Mobile money has changed", '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr><w:t xml:space="preserve">Mobile money has changed') }));
  l1("a 14pt run fails F3", "F3", (p) => ({ ...p, document: replaceOnce(p.document, "<w:t xml:space=\"preserve\">Adoption has not been even", '<w:rPr><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">Adoption has not been even') }), ["F2"]);
  l1("red text fails F5", "F5", (p) => ({ ...p, document: replaceOnce(p.document, "<w:t xml:space=\"preserve\">Adoption has not been even", '<w:rPr><w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">Adoption has not been even') }));
  l1("1.5 line spacing by default fails S1", "S1", (p) => ({ ...p, styles: replaceOnce(p.styles, /(<w:docDefaults>[\s\S]*?)w:line="480"/, '$1w:line="360"') }));
  l1("space before Heading 1 fails S2 (and S5)", "S2", (p) => ({ ...p, styles: replaceOnce(p.styles, /(<w:style [^>]*w:styleId="Heading1"[\s\S]*?)w:before="0"/, '$1w:before="240"') }), ["S5"]);
  // A blank line under a heading (founder, 16 Dec 2026): the line that opened each list's field left one.
  check("no list or contents page opens with a blank line", headingsWithBlankLine(prepared.parts.document, (id) => id.startsWith("Heading")).length === 0, JSON.stringify(headingsWithBlankLine(prepared.parts.document, (id) => id.startsWith("Heading"))));
  // WPS Office puts the blank line back on refreshing a list that sits in a content control.
  check("no list sits in a content control", !/<w:sdt>/.test(prepared.parts.document) && /instrText[^>]*>TOC /.test(prepared.parts.document));
  for (const title of ["TABLE OF CONTENTS", "LIST OF TABLES", "ABSTRACT"])
    l1(`a blank line under ${title} fails S3`, "S3", (p) => ({ ...p, document: replaceOnce(p.document, new RegExp(`(<w:pStyle w:val="Heading1"/>(?:(?!</w:p>)[\\s\\S])*?>${title}</w:t></w:r></w:p>)`), "$1<w:p/>") }));
  l1("a blank line under a section heading fails S3", "S3", (p) => ({ ...p, document: replaceOnce(p.document, /(<w:pStyle w:val="Heading2"\/>(?:(?!<\/w:p>)[\s\S])*?<\/w:p>)/, "$1<w:p/>") }));
  l1("a 1.25 inch left margin fails MG3", "MG3", (p) => ({ ...p, document: p.document.replace(/w:left="1440" w:header/g, 'w:left="1800" w:header') }));
  l1("upper Roman in the body fails PN2", "PN2", (p) => ({ ...p, document: replaceOnce(p.document, 'w:start="1" w:fmt="decimal"', 'w:start="1" w:fmt="upperRoman"') }));
  l1("body starting at 5 fails PN3", "PN3", (p) => ({ ...p, document: replaceOnce(p.document, 'w:start="1" w:fmt="decimal"', 'w:start="5" w:fmt="decimal"') }));
  l1("a centred body paragraph fails AL1", "AL1", (p) => ({ ...p, document: replaceOnce(p.document, "<w:p><w:r><w:t xml:space=\"preserve\">Adoption has not been even", '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Adoption has not been even') }));
  l1("a first-line indent fails P1", "P1", (p) => ({ ...p, document: replaceOnce(p.document, "<w:p><w:r><w:t xml:space=\"preserve\">Adoption has not been even", '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr><w:r><w:t xml:space="preserve">Adoption has not been even') }));
  l1("highlighted text fails P5", "P5", (p) => ({ ...p, document: replaceOnce(p.document, "<w:t xml:space=\"preserve\">Adoption has not been even", '<w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">Adoption has not been even') }));
  l1("a shaded table cell fails T4", "T4", (p) => ({ ...p, document: replaceOnce(p.document, '<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="TableText"/>', '<w:shd w:val="clear" w:fill="D9D9D9"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="TableText"/>') }));
  l1("a dotted TOC leader fails TOC5, LF3, LT3", "TOC5", (p) => ({ ...p, styles: replaceOnce(p.styles, '<w:tab w:val="right" w:pos="9026"/>', '<w:tab w:val="right" w:leader="dot" w:pos="9026"/>') }), ["LF3", "LT3"]);
  l1("equation numbered (3.1) fails EQ3 and EQ4", "EQ3", (p) => ({ ...p, document: replaceOnce(p.document, /(<w:jc w:val="right"\/><\/w:pPr><w:r><w:t xml:space="preserve">)3\.1(<\/w:t>)/, "$1(3.1)$2") }), ["EQ4"]);
  l1("a bordered equation table fails EQ2", "EQ2", (p) => ({ ...p, document: replaceOnce(p.document, /(<w:tbl>(?:(?!<\/w:tbl>)[\s\S])*?<w:tblBorders>)<w:top w:val="none"/, '$1<w:top w:val="single"') }));
  l1("an upright et al. fails P4", "P4", (p) => {
    const at = p.document.indexOf(">et al.<");
    const runStart = p.document.lastIndexOf("<w:r>", at);
    const runXml = p.document.slice(runStart, p.document.indexOf("</w:r>", at) + 6);
    return { ...p, document: p.document.replace(runXml, runXml.replace(/<w:i\/>|<w:i w:val="true"\/>/g, "").replace(/<w:iCs\/>|<w:iCs w:val="true"\/>/g, "")) };
  });
  l1("two references swapped fail R2", "R2", (p) => {
    const refs = [...p.document.matchAll(/<w:p><w:pPr><w:pStyle w:val="Reference"\/>[\s\S]*?<\/w:p>/g)].map((m) => m[0]);
    return { ...p, document: p.document.replace(refs[0], "\u0000A").replace(refs[1], refs[0]).replace("\u0000A", refs[1]) };
  });
  l1("a duplicated reference fails R6", "R6", (p) => {
    const ref = /<w:p><w:pPr><w:pStyle w:val="Reference"\/>[\s\S]*?<\/w:p>/.exec(p.document)![0];
    return { ...p, document: p.document.replace(ref, ref + ref) };
  });
  {
    const fccpc = "Federal Competition and Consumer Protection Commission, Digital, Electronic, Online or Non-Traditional Consumer Lending";
    check("R6: two works sharing a long title start are not a duplicate (EC-00034's Regulations and Guidelines)", referenceDuplicateKey(`${fccpc} Regulations 2025.`) !== referenceDuplicateKey(`${fccpc} Guidelines 2025.`));
    check("R6: the same work with another web address or access date is a duplicate", referenceDuplicateKey("Okafor, C. (2021). Mobile money. Retrieved from https://a.example/x, accessed 3 May 2024.") === referenceDuplicateKey("Okafor, C. (2021). Mobile money. https://b.example/y (accessed 9 June 2025)"));
    check("R6: the same DOI is a duplicate however the rest is written", referenceDuplicateKey("A (2020). T. https://doi.org/10.1000/xyz.") === referenceDuplicateKey("A. 2020. Title. 10.1000/XYZ"));
  }
  check("ST13: a note number used twice is one note (EC-00034 Chapter One: notes 1 and 4 reused)", distinctNoteNumbers("Credit is scarce.^1 Apps lend in minutes.^1 Rates are high.^2 Agents call.^{3} Families too.[3] Courts act.^[4]") === 4);
  l1("no List of Tables fails T8, LT1 and LT2", "T8",(p) => ({ ...p, document: p.document.replace(/\\t &quot;Table Caption,1&quot;/, "\\t &quot;Nothing,1&quot;") }), ["LT1", "LT2"]);
  {
    const res = formattingWith(prepared, (p) => ({ ...p, document: replaceOnce(p.document, "<w:t xml:space=\"preserve\">Mobile money has changed", '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr><w:t xml:space="preserve">Mobile money has changed') }));
    const all = finish(prepared, chapters);
    const swapped = all.checks.map((c) => res.find((r) => r.id === c.id) ?? c);
    const s = scoreQuality(swapped);
    check("a CRITICAL failure (F1) blocks the pass even one short of full marks", s.qualityScore === QUALITY_TOTAL - 1 && !s.passed && s.criticalFailures === 1, JSON.stringify({ score: s.qualityScore, passed: s.passed }));
  }

  // ── Layer 1 and 3 from the chapter text ──────────────────────────────────
  {
    const chs = withChapter(2, (t) => t.replace("[H3] 2.2.1 Mobile money adoption", "[H3] 2.2.1 Mobile money adoption\nThe term covers wallets.\n\n[H3] 2.2.1.1 Wallet types"));
    const { prepared: p2 } = await prepare(chs);
    const r = finish(p2, chs);
    check("a 1.1.1.1 heading fails H4", statusOf(r.checks, "H4") === "FAIL");
  }
  {
    const chs = withChapter(3, (t) => t.replace("The design allows the relationships in the hypotheses to be tested.", "The model is written as Sales = β0 + β1Adoption + e for every trader in the sample."));
    const { prepared: p2 } = await prepare(chs);
    check("an equation inside a sentence fails EQ1", statusOf(finish(p2, chs).checks, "EQ1") === "FAIL");
  }
  {
    const chs = withChapter(2, (t) => t.replace("Figure 2.1: Conceptual framework of the study (Researcher, 2026)", "Figure 2.1: Conceptual framework of the study"));
    const { prepared: p2 } = await prepare(chs);
    check("a figure with no source fails FG5", statusOf(finish(p2, chs).checks, "FG5") === "FAIL");
  }
  {
    const chs = withChapter(2, (t) => t.replace("Figure 2.1: Conceptual framework of the study (Researcher, 2026)", "Figure 2.1: Conceptual framework of the study (Okonkwo, 2011)"));
    const { prepared: p2 } = await prepare(chs);
    const r = finish(p2, chs);
    check("a figure citing an unverified source fails FG4", statusOf(r.checks, "FG4") === "FAIL");
  }

  // ── Layer 2a voice ───────────────────────────────────────────────────────
  {
    const chs = withChapter(1, (t) => t.replace("Mobile money has changed how market traders", "In today's rapidly evolving technological landscape, mobile money has changed how market traders"));
    const { prepared: p2 } = await prepare(chs);
    const r = finish(p2, chs);
    const v = byId(r.checks, "VOICE");
    check("an injected \"In today's rapidly evolving\" fails voice", v.status === "FAIL" && v.issues.some((i) => i.level === "FAIL" && i.chapter === 1 && i.paragraph === 1 && /In today's rapidly evolving/.test(i.quote ?? "")), JSON.stringify(v.issues.slice(0, 2)));
    check("…and costs exactly one point", r.score.qualityScore === QUALITY_TOTAL - 1 && r.score.voiceScore === 0);
  }
  const voiceOf = (text: string) => scanVoice(proseParagraphs([{ number: 1, text: `[H2] 1.1 Background\n${text}` }]));
  const hit = (text: string, rule: string, severity = "MAJOR") => voiceOf(text).some((f) => f.rule === rule && f.severity === severity);
  check("scan: every §2.1 opener at a sentence start", BANNED_OPENERS.every((o) => hit(`Traders sell food in the market daily. ${o.phrase} traders sell goods.`, "opener", o.severity)));
  check("scan: an opener is not flagged mid-sentence", !hit("Traders said that in recent times prices rose. Sales rose too.", "opener", "MINOR"));
  check("scan: promotional words", hit("The groundbreaking system raised sales.", "promotional") && hit("It played a pivotal role in sales.", "promotional"));
  check("scan: the \"remains one of the\" claim fails anywhere in a sentence (founder, 2 Dec 2026)", hit("Major depressive disorder remains one of the leading contributors to disability (World Health Organization, 2025).", "promotional") && hit("Unemployment continues to be a major challenge in Lagos.", "promotional") && hit("Corruption remained a major obstacle to reform.", "promotional"));
  check("scan: remains as a linking verb fails too (founder, 3 Dec 2026)", hit("Antidepressant response remains difficult to predict.", "promotional") && hit("It remains unclear whether the policy worked.", "promotional") && hit("Such models remain limited in Africa.", "promotional"));
  check("scan: the noun and the idioms are left alone", !hit("The remains of the colonial fort were surveyed in 2019.", "promotional") && !hit("Whether the reform works remains to be seen in later data.", "promotional") && !hit("What remains is a narrow set of cases.", "promotional"));
  {
    const fx = (t: string) => fixMechanicalVoice(t).text;
    check("fix: remains → is, remain → are, will remain → will be", fx("Depression remains one of the leading causes.") === "Depression is one of the leading causes." && fx("Malaria and typhoid remain a major concern.") === "Malaria and typhoid are a major concern." && fx("Malaria will remain a major concern.") === "Malaria will be a major concern.");
    check("fix: every linking remains is rewritten", fx("Antidepressant response remains difficult to predict, a limitation.") === "Antidepressant response is difficult to predict, a limitation." && fx("Such models remain limited.") === "Such models are limited." && fx("Results may remain unstable.") === "Results may be unstable.");
    check("fix: the noun and the idioms are kept", fx("The remains of the fort were found.") === "The remains of the fort were found." && fx("This remains to be seen.") === "This remains to be seen.");
    check("fix: past tense and negatives are left for the scan", fx("Corruption remained a major obstacle.") === "Corruption remained a major obstacle." && fx("It does not remain a major threat.") === "It does not remain a major threat.");
  }
  check("scan: cutting-edge allowed with a citation", !hit("The cutting-edge scanner raised yield (Okafor, 2020).", "promotional"));
  check("scan: historical and theory terms keep their word", !hit("The Revolutionary United Front operated in Sierra Leone.", "promotional") && !hit("Transformative learning theory explains this.", "promotional"));
  check("scan: Moreover / Furthermore / Additionally openers", hit("Moreover, the traders adopted wallets.", "transition") && hit("Additionally, fees rose.", "transition"));
  check("scan: a Firstly… Secondly run", hit("Firstly, traders adopted. Secondly, fees fell.", "transition"));
  check("scan: meta-commentary", hit("This chapter aims to explain adoption.", "meta") && hit("This section will discuss adoption.", "meta"));
  check("scan: first person, not inside quotes or 'US'", hit("We found that sales rose.", "first_person") && !hit('Traders answered "we use wallets daily" in the survey. The US market differs.', "first_person"));
  // A verbatim quotation is evidence, not EduCraft's prose, and it almost always
  // contains a full stop — so sentence splitting cuts it in two and neither half
  // carries a matched pair of quote marks. The Mode 6 pilot (26 Nov 2026) hit
  // this on the very chapter Mode 6 exists to produce: a Chapter Four quoting
  // nine nurses, every quotation traced word for word to the transcripts, failed
  // the first-person rule nine times on the nurses' own words.
  {
    const nurse =
      'Participant 1 described a sustained separation from her household, stating that "every cough I heard from a patient, I was thinking of my children at home. I started sleeping in the sitting room, away from my husband and the children, for almost two months" (Participant 1, registered nurse, 9 years).';
    check("scan: a quotation spanning a full stop is not the report's own first person", !hit(nurse, "first_person"), voiceOf(nurse).map((f) => f.rule).join(", "));
    check("scan: the report's own first person around a quotation is still caught", hit(`We interviewed her. ${nurse}`, "first_person"));
    check(
      "scan: a quotation left unclosed is still the participant speaking, to the end of the paragraph",
      !hit('She said that "I was afraid. I will not lie to you, my children were on my mind.', "first_person"),
    );
    // The promotional rules are not anchored to a sentence start, so a banned
    // word inside a participant's words used to fire wherever it sat.
    const praise = 'She recalled the period, saying that "the matron was groundbreaking. She played a pivotal role in keeping us alive."';
    check("scan: the other voice rules ignore quoted speech too", !hit(praise, "promotional") && !hit(praise, "first_person"), voiceOf(praise).map((f) => f.rule).join(", "));
    check("scan: the same word in EduCraft's own prose is still caught", hit("The matron's approach was groundbreaking.", "promotional"));
    check("scan: a banned opener outside a quotation is still caught", hit('In today\'s fast-paced world, traders "use wallets", they said.', "opener"));
  }
  check("scan: two section cross-references in a paragraph", voiceOf("Traders sell food.\n\nAs discussed in Section 2.3 and Section 2.4, fees matter.").some((f) => f.rule === "cross_reference"));
  check("scan: vague qualifiers and weak verbs are MINOR", hit("The wallet showed high performance.", "vague", "MINOR") && hit("Traders utilise wallets.", "weak_verb", "MINOR"));
  check("scan: sentences do not break on et al. or initials", splitSentences("Okafor et al. (2020) found this. Dr. K. Bello agreed. Sales rose.").length === 3);
  {
    const paras = proseParagraphs(fixtureChapters().slice(0, 1));
    const v = validateAiVoiceFindings({ findings: [{ paragraph: 1, quote: "have changed", rule: "opener", severity: "MAJOR", fix: "x" }, { paragraph: 1, quote: "has changed how market traders", rule: "hollow", severity: "MINOR", fix: "x" }] }, 1, paras);
    check("AI voice: a quote not in its paragraph is dropped", v.findings.length === 1 && v.dropped === 1);
    const v2 = validateAiVoiceFindings({ findings: JSON.stringify([{ paragraph: 1, quote: "has changed how market traders", rule: "opener", severity: "MAJOR", fix: "x" }]) }, 1, paras);
    check("AI voice: a list sent as a JSON string is read", v2.findings.length === 1);
    const r = finish(prepared, chapters, { voice: [{ ...v.findings[0], rule: "hollow", severity: "MAJOR" }] });
    check("AI voice: a MAJOR judgement (not a banned construction) is a WARN", statusOf(r.checks, "VOICE") === "WARN" && r.score.voiceScore === 1);
    const r2 = finish(prepared, chapters, { voice: [{ ...v.findings[0], rule: "opener", severity: "MAJOR" }] });
    check("AI voice: a reworded banned opener is a WARN (only the free scan fails a chapter, 2 Dec 2026)", statusOf(r2.checks, "VOICE") === "WARN");
    const r3 = finish(prepared, chapters, { voice: [{ ...v.findings[0], rule: "opener", severity: "MAJOR", source: "scan" }] });
    check("voice: the same banned opener found by the free scan fails", statusOf(r3.checks, "VOICE") === "FAIL");
  }
  // anti_ai_rules.md ⇄ the phrase tables
  {
    const md = readFileSync(path.join(process.cwd(), "prompts", "shared", "anti_ai_rules.md"), "utf8").replace(/\r\n/g, "\n");
    const sectionBullets = (heading: string) => {
      const start = md.indexOf(heading);
      const end = md.indexOf("\n## ", start + 5);
      return md.slice(start, end).split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
    };
    const quoted = (b: string) => [...b.matchAll(/"([^"]+)"/g)].map((m) => m[1].replace(/\.\.\.$/, "").trim());
    const openers = sectionBullets("## 2.1").flatMap(quoted);
    check("§2.1 has 12 openers, every one matched", openers.length === 12 && openers.every((o) => BANNED_OPENERS.some((b) => b.pattern.test(o))), openers.filter((o) => !BANNED_OPENERS.some((b) => b.pattern.test(o))).join(" | "));
    const promo = sectionBullets("## 2.2").flatMap(quoted);
    check("§2.2 has 9 words, every one matched", promo.length === 9 && promo.every((w) => PROMOTIONAL.some((p) => p.pattern.test(w))), promo.join(" | "));
    const transitions = sectionBullets("## 2.3").flatMap((b) => quoted(b).flatMap((q) => q.split(/\.\.\.\s*/).map((x) => x.trim()).filter(Boolean)));
    check("§2.3 transitions all in the table", transitions.length >= 9 && transitions.every((t) => TRANSITION_WORDS.includes(t)), transitions.filter((t) => !TRANSITION_WORDS.includes(t)).join(" | "));
    const meta = sectionBullets("## 2.6").flatMap(quoted);
    check("§2.6 has 5 meta phrases, every one matched", meta.length === 5 && meta.every((m) => META_PHRASES.some((p) => p.pattern.test(m))), meta.join(" | "));
  }

  // ── Layer 2b references ──────────────────────────────────────────────────
  {
    const chs = withChapter(2, (t) => t.replace("It suits this study because fees and trust shape perceived usefulness.", "It suits this study because fees and trust shape perceived usefulness (Okonkwo and Bassey, 2019)."));
    const { prepared: p2 } = await prepare(chs);
    const r = finish(p2, chs);
    const ref = byId(r.checks, "REF");
    check("a citation not on the verified list fails the reference check", ref.status === "FAIL" && ref.issues.some((i) => i.level === "FAIL" && /Okonkwo and Bassey, 2019/.test(i.message) && i.chapter === 2), JSON.stringify(ref.issues.filter((i) => i.level === "FAIL")));
  }
  {
    const chs = withChapter(4, (t) => t.replace("Adoption had a mean of 3.62 on the five-point scale.", "Adoption had a mean of 3.62 on the five-point scale (World Bank, 2022)."));
    const five = await prepareReport({ input: inputFor(chs, { mode: 5 }), references: FIXTURE_REFERENCES, knownCommon: knownCommonCitation });
    const two = await prepareReport({ input: inputFor(chs), references: FIXTURE_REFERENCES, knownCommon: knownCommonCitation });
    check("World Bank as a data source is ignored in Mode 5", five.match.unmatched.length === 0);
    check("…but is an unmatched citation in a Mode 2 report", two.match.unmatched.some((u) => u.author === "World Bank"));
    check("(Field Survey, 2026) is never a citation", !prepared.match.uses.some((u) => /field/i.test(u.author)));
  }
  {
    const pair = { index: 1, chapter: 2, paragraph: 3, sentence: "s", ref: { ...FIXTURE_REFERENCES[0], abstract: "a".repeat(100) } };
    const many = Array.from({ length: 10 }, (_, i) => ({ ...pair, index: i + 1, verdict: (i < 2 ? "DOES_NOT_SUPPORT" : "SUPPORTS") as "DOES_NOT_SUPPORT" | "SUPPORTS", reason: "r" }));
    const r = finish(prepared, chapters, { support: { results: many, checked: 10, total: 10 } });
    check("20% of citations not supported fails the reference check", statusOf(r.checks, "REF") === "FAIL");
    const r2 = finish(prepared, chapters, { support: { results: many.map((m, i) => ({ ...m, verdict: i === 0 ? "DOES_NOT_SUPPORT" : "SUPPORTS" })), checked: 10, total: 10 } });
    check("10% not supported is a WARN", statusOf(r2.checks, "REF") === "WARN");
  }

  // ── Layer 3 structure ────────────────────────────────────────────────────
  const st = async (label: string, id: string, chs: FixtureChapter[], opts: { over?: Partial<AssemblyInput>; ctx?: { pureScience?: boolean; objectives?: string[]; aim?: string | null }; ai?: Partial<AiResults> } = {}) => {
    const { prepared: p2 } = await prepare(chs, opts.over);
    const r = finish(p2, chs, opts.ai, opts.ctx);
    check(label, statusOf(r.checks, id) === "FAIL", `${id}: ${statusOf(r.checks, id)} ${JSON.stringify(byId(r.checks, id)?.issues.slice(0, 2))}`);
    return r;
  };
  await st("ST2: a numbering gap (1.5 → 1.7) fails", "ST2", withChapter(1, (t) => t.replace("[H2] 1.6 Significance", "[H2] 1.7 Significance").replace("[H2] 1.7 Scope", "[H2] 1.8 Scope").replace("[H2] 1.8 Operational", "[H2] 1.9 Operational")));
  await st("ST3: no Statement of the Problem fails", "ST3", withChapter(1, (t) => t.replace("[H2] 1.2 Statement of the Problem", "[H2] 1.2 Context of the Traders")));
  {
    // Founder, 15 Dec 2026 (EC-00032): a software Chapter Three is requirements and explained design diagrams.
    const software = { section: "COMPUTER_SCIENCE" as SectionKey, department: "Computer Science", mode: 3 } as Partial<AssemblyInput>;
    const heads = ["Development Methodology", "Analysis of the Existing System", "Analysis of the Proposed System", "Functional Requirements", "Non-Functional Requirements", "System Architecture", "Use Case Diagram", "Activity Diagram", "Class Diagram", "Sequence Diagram", "Data Flow Diagram", "Entity-Relationship Diagram and Database Design", "Choice of Programming Language and Development Tools"];
    const names = ["System architecture", "Use case diagram", "Activity diagram of registration", "Class diagram", "Sequence diagram for login", "Level 1 data flow diagram", "Entity-relationship diagram"];
    const three = (figures: string[], sections = heads) => withChapter(3, () => ["[H1] CHAPTER THREE", "[H1] SYSTEM ANALYSIS AND DESIGN", ...sections.map((h, i) => `[H2] 3.${i + 1} ${h}\n\nThis section sets out the design.`), ...figures.map((f, i) => `[FIGURE PLACEHOLDER: ${f}]\nFigure 3.${i + 1}: ${f}`)].join("\n\n"));
    const st5 = async (chs: FixtureChapter[]) => {
      const { prepared: p3 } = await prepare(chs, software);
      const r = byId(finish(p3, chs).checks, "ST5");
      return `${r?.status} ${(r?.issues ?? []).map((i) => i.message).join(" ")}`;
    };
    const good = await st5(three([...names, "Screenshot of the registration page", "Screenshot of the result page"]));
    check("ST5: a software Chapter Three with its requirements, diagrams and two screenshots passes", good.startsWith("PASS"), good);
    const noUse = await st5(three(names.filter((n) => !/use case/i.test(n))));
    check("ST5: …without its use case diagram it fails", noUse.startsWith("FAIL") && noUse.includes("no use case diagram"), noUse);
    const tour = await st5(three([...names, "Login page", "Model results page with the comparison", "Screenshot of the report page"]));
    check("ST5: …with three screens it fails", tour.startsWith("FAIL") && tour.includes("3 screens"), tour);
    const noNfr = await st5(three(names, heads.filter((h) => h !== "Non-Functional Requirements")));
    check("ST5: …without non-functional requirements it fails", noNfr.includes("Non-Functional Requirements") && !noNfr.includes('"Functional Requirements"'), noNfr);
  }
  await st("ST5: no Population section fails", "ST5", withChapter(3, (t) => t.replace("[H2] 3.2 Population of the Study", "[H2] 3.2 Traders Covered")));
  {
    const nursing = fixtureChapters();
    const r = await st("ST5: a Nursing Chapter Three without ethics fails…", "ST5", nursing, { over: { section: "NURSING" as SectionKey, department: "Nursing" } });
    check("…as CRITICAL, which blocks the pass", !r.score.passed && r.score.criticalFailures >= 1 && r.score.failures.some((f) => f.id === "ST5" && f.severity === "CRITICAL"));
  }
  await st("ST6: no Hypotheses Testing section fails", "ST6", withChapter(4, (t) => t.replace("[H2] 4.6 Hypotheses Testing", "[H2] 4.6 Further Results")));
  await st("ST7: no Recommendations section fails", "ST7", withChapter(5, (t) => t.replace("[H2] 5.4 Recommendations", "[H2] 5.4 Advice to Traders")));
  // Founder, 15 Dec 2026: Chapter Five has four sections at most, and no limitations or further study.
  await st("ST7: a Chapter Five 5.5 Limitations section fails", "ST7", withChapter(5, (t) => `${t}\n\n[H2] 5.5 Limitations of the Study\n\nThe study covered three markets only.`));
  await st("ST7: a Further Study section inside 5.4 fails", "ST7", withChapter(5, (t) => `${t}\n\n[H3] 5.4.1 Suggestions for Further Study\n\nLater studies should follow traders for a year.`));
  check("ST7: the four-section Chapter Five fixture passes", statusOf(finish((await prepare(fixtureChapters())).prepared, fixtureChapters()).checks, "ST7") === "PASS");
  await st("ST8: an objective not stated word for word fails", "ST8", fixtureChapters(), { ctx: { objectives: [...FIXTURE_OBJECTIVES.slice(0, 2), "To measure the cost of cash handling among market traders in Lagos State."] } });
  // The aim (founder, 30 Sept 2026): every report states one; Chapter One must carry it word for word under an aim heading.
  {
    const AIM = "The aim of this study is to examine how mobile money adoption shapes the trade of market traders in Lagos State.";
    const withAim = withChapter(1, (t) => t.replace("[H2] 1.4 Objectives of the Study", `[H2] 1.4 Aim and Objectives of the Study
${AIM}
`));
    await st("ST8: an approved aim missing from Chapter One fails", "ST8", fixtureChapters(), { ctx: { aim: AIM } });
    await st("ST3: with an approved aim, a Chapter One with only \"Objectives of the Study\" fails", "ST3", fixtureChapters(), { ctx: { aim: AIM } });
    const { prepared: pa, chapters: ca } = await prepare(withAim);
    const ra = finish(pa, ca, {}, { aim: AIM });
    check("ST8 and ST3: \"Aim and Objectives of the Study\" with the aim word for word passes both", statusOf(ra.checks, "ST8") === "PASS" && statusOf(ra.checks, "ST3") === "PASS", `${statusOf(ra.checks, "ST8")} ${statusOf(ra.checks, "ST3")} ${JSON.stringify(byId(ra.checks, "ST8")?.issues.slice(0, 1))}`);
    const { prepared: po, chapters: co } = await prepare();
    const ro = finish(po, co, {}, { aim: null });
    check("ST8: a report approved before aims (no aim) is judged on its objectives only", statusOf(ro.checks, "ST8") === "PASS" && statusOf(ro.checks, "ST3") === "PASS");
    const labels = (s: SectionKey) => (requiredSections(s, 1, { mode: 2, pureScience: false, hasHypotheses: true, hasAim: true }) as { label: string }[]).map((r) => r.label);
    check(
      "with an aim, every department's Chapter One needs an aim heading, placed before the objectives",
      (["NURSING", "BUSINESS", "ECONOMICS", "COMPUTER_SCIENCE", "ENGINEERING", "MEDICAL_SCIENCE", "EDUCATION"] as SectionKey[]).every((s) => {
        const l = labels(s);
        return l.filter((x) => x === "Aim of the Study").length === 1 && l.indexOf("Aim of the Study") === l.indexOf("Objectives of the Study") - 1;
      }),
    );
  }
  await st("ST9: an objective not reported fails", "ST9", fixtureChapters(), { ai: { traceability: { objectives: GOOD_TRACE.objectives.map((o, i) => (i === 2 ? { ...o, reported: false } : o)) } } });
  await st("ST9: an objective never judged in Chapter Five fails", "ST9", fixtureChapters(), { ai: { traceability: { objectives: GOOD_TRACE.objectives.map((o, i) => (i === 1 ? { ...o, verdict: "NOT_STATED" as const } : o)) } } });
  {
    const { prepared: p2, chapters: c2 } = await prepare();
    const r = finish(p2, c2, { traceability: null });
    check("ST9: a traceability call that could not run is a WARN, not a failure", statusOf(r.checks, "ST9") === "WARN");
  }
  await st("ST10: a research question never answered fails", "ST10", withChapter(4, (t) => t.replace("Research Question Three asked about the relationship between trust in agents and adoption.", "The third finding concerns agents.").replace("[H3] 4.5.3 Research question three", "[H3] 4.5.3 Agents")));
  await st("ST11: a chapter at half its planned length fails", "ST11", fixtureChapters().map((c) => (c.number === 3 ? { ...c, plan: { ...c.plan, targetWords: c.plan.targetWords * 2 } } : c)));
  {
    const few = FIXTURE_REFERENCES.slice(0, 20);
    const { prepared: p2, chapters: c2 } = await prepare();
    const lean = await prepareReport({ input: { ...p2.input, references: few }, references: few, knownCommon: knownCommonCitation });
    const r = finish(lean, c2);
    check("ST12: 20 verified references cited fails (35 needed)", statusOf(r.checks, "ST12") === "FAIL");
  }
  await st("ST13: Chapter Five citing a new source fails", "ST13", withChapter(5, (t) => t.replace("Wallet providers should publish agent ratings in each market.", `Wallet providers should publish agent ratings in each market ${"(Coker & Akande, 2023)"}.`)).map((c) => (c.number === 2 ? { ...c, text: c.text.replace(/\(Coker & [A-Za-z]+, \d{4}\)/, "") } : c)));
  await st("ST14: a table never referred to fails", "ST14", withChapter(4, (t) => t.replace("Table 4.1 shows that 58% of the respondents were women.", "Most respondents were women.")));
  await st("ST15: an equation with no symbol definitions fails", "ST15", withChapter(3, (t) => t.replace(/where n is the sample size[^\n]*/, "The sample was then drawn from each market register.")));
  await st("ST16: a review placeholder left in fails", "ST16", withChapter(4, (t) => t.replace("Trust in agents had a mean of 3.18.", "Trust in agents had a mean of [DATA NOT PROVIDED — COO TO REVIEW].")));
  // FIX 2 (D9 follow-up): the count placeholders Chapter 3 writes before the client sends the data
  // must also fail ST16 if they reach QA still in place.
  await st(
    "ST16: [N_DISTRIBUTED] and [N_USABLE] left in Chapter Three fail",
    "ST16",
    withChapter(3, (t) => t.replace("All 200 copies were returned and usable.", "All [N_DISTRIBUTED] copies were distributed and [N_USABLE] were usable, giving a response rate of [RESPONSE_RATE].")),
  );
  {
    const chs = withChapter(4, (t) => t.replace("[H2] 4.4 Reliability Test Results", "[FIGURE PLACEHOLDER: bar chart of adoption]\nFigure 4.1: Adoption by market (Researcher, 2026)\n\n[H2] 4.4 Reliability Test Results").replace("Adoption had a mean of 3.62", "Figure 4.1 shows adoption by market. Adoption had a mean of 3.62"));
    const { prepared: p2 } = await prepare(chs);
    check("ST16: a figure placeholder is a WARN (the specialist's task)", statusOf(finish(p2, chs).checks, "ST16") === "WARN");
  }

  // ── Required sections ⇄ the chapter prompt files ─────────────────────────
  {
    const sections: SectionKey[] = ["ENGINEERING", "MEDICAL_SCIENCE", "NURSING", "COMPUTER_SCIENCE", "BUSINESS", "ECONOMICS", "LAW_DOCTRINAL", "LAW_NON_DOCTRINAL", "HUMANITIES", "EDUCATION", "AGRICULTURE"];
    const problems: string[] = [];
    let listed = 0;
    for (const s of sections) {
      for (const n of [1, 2, 3, 4, 5] as ChapterNumber[]) {
        for (const ctx of [{ mode: 3, pureScience: false, hasHypotheses: true }, { mode: 4, pureScience: false, hasHypotheses: true }, { mode: 2, pureScience: false, hasHypotheses: true }]) {
          const req = requiredSections(s, n, ctx);
          if (!req || req === "THEMATIC") continue;
          // NALT rebuild (26 Nov 2026): for the law sections the standard is NALT, not the prompt
          // file, whose own lists differ from it (a sixth chapter, the research questions as a
          // numbered section, no synopsis, an introduction in the conclusion, no contributions
          // section). Those chapters are held to NALT_SECTIONS below instead.
          if (isLawSection(s) && (n === 1 || n === 2 || n === 5)) continue;
          const block = (await extractDepartmentSection(n, s)) ?? "";
          const headings = block.split("\n").filter((l) => new RegExp(`^${n}\\.\\d+(?:\\.\\d+)?\\s`).test(l.trim()));
          // Law non-doctrinal Chapter 1 and the Template B conclusion have no numbered list: nothing to hold them to.
          if (!headings.length) continue;
          for (const r of req) {
            listed++;
            if (!headings.some((h) => r.match.test(h))) problems.push(`${s} ch${n} "${r.label}"`);
          }
        }
      }
    }
    check(`every required section (${listed} checked) matches a heading in its prompt block`, problems.length === 0, [...new Set(problems)].join("; "));

    // The law sections' mandatory chapters are held to NALT instead: every section NALT names for
    // chapters one, two and five must be a required section of that chapter, and nothing else.
    const naltProblems: string[] = [];
    let naltListed = 0;
    for (const s of ["LAW_DOCTRINAL", "LAW_NON_DOCTRINAL"] as const) {
      for (const n of [1, 2, 5] as const) {
        const req = requiredSections(s, n, { mode: s === "LAW_DOCTRINAL" ? 1 : 2, pureScience: false, hasHypotheses: true });
        if (!req || req === "THEMATIC") {
          naltProblems.push(`${s} ch${n} has no required sections`);
          continue;
        }
        for (const wanted of NALT_SECTIONS[s][n]) {
          naltListed++;
          if (!req.some((r) => r.match.test(wanted))) naltProblems.push(`${s} ch${n} does not require "${wanted}"`);
        }
        // Doctrinal Chapter One also requires the research questions, which NALT puts under the
        // problem as the sub-section 1.2.1 rather than numbering it as one of the seven sections.
        // Non-doctrinal numbers them as a section of its own, so it has no extra requirement.
        const extra = n === 1 && s === "LAW_DOCTRINAL" ? 1 : 0;
        if (req.length !== NALT_SECTIONS[s][n].length + extra) naltProblems.push(`${s} ch${n} requires ${req.length} sections, NALT names ${NALT_SECTIONS[s][n].length + extra}`);
        if (extra && !req.some((r) => r.match.test(NALT_RQ_SUBSECTION))) naltProblems.push(`${s} ch1 does not require the research questions sub-section`);
      }
    }
    check(`every NALT section (${naltListed} checked) is required of its law chapter, and no others`, naltProblems.length === 0, [...new Set(naltProblems)].join("; "));
  }

  // ── Scoring ──────────────────────────────────────────────────────────────
  {
    const mk = (fails: number, severity: "MAJOR" | "MINOR" | "CRITICAL" = "MINOR"): CheckResult[] =>
      clean.checks.map((c, i) => (i < fails ? { ...c, severity, status: "FAIL" as const, issues: [{ level: "FAIL" as const, message: "x" }] } : c));
    check(`${PASS_MARK} of ${QUALITY_TOTAL} passes (at most ${MAX_FAILURES} failures)`, scoreQuality(mk(MAX_FAILURES)).passed && scoreQuality(mk(MAX_FAILURES)).qualityScore === PASS_MARK);
    check(`${PASS_MARK - 1} of ${QUALITY_TOTAL} does not`, !scoreQuality(mk(MAX_FAILURES + 1)).passed);
    check(`one CRITICAL failure blocks ${QUALITY_TOTAL - 1} of ${QUALITY_TOTAL}`, !scoreQuality(mk(1, "CRITICAL")).passed);
    check("N/A and WARN count as passed", scoreQuality(clean.checks).qualityScore === QUALITY_TOTAL);
    let threw = false;
    try {
      scoreQuality(clean.checks.slice(1));
    } catch {
      threw = true;
    }
    check("a layer with the wrong number of checks is refused", threw);
    const s = scoreQuality(mk(3, "MAJOR"));
    check("failures come first by severity, with their fix", s.failures.length === 3 && s.failures.every((f) => f.severity === "MAJOR"));
  }

  // ── Recall ───────────────────────────────────────────────────────────────
  {
    const at = new Date("2026-09-28T10:00:00Z");
    const until = recallWindowEnd(at);
    eq("recall window is 30 minutes", (until.getTime() - at.getTime()) / 60_000, RECALL_WINDOW_MINUTES);
    const facts = { status: "SUBMITTED", autoSubmittedAt: at, recallWindowExpiresAt: until, recalledAt: null };
    eq("recall: open inside the window", recallState(facts, new Date(at.getTime() + 29 * 60_000)), "OPEN");
    eq("recall: closed at 30 minutes", recallState(facts, until), "WINDOW_CLOSED");
    eq("recall: closed after", recallState(facts, new Date(at.getTime() + 31 * 60_000)), "WINDOW_CLOSED");
    eq("recall: a reviewer has started", recallState({ ...facts, status: "IN_QA_REVIEW" }, at), "REVIEW_STARTED");
    eq("recall: already recalled", recallState({ ...facts, recalledAt: new Date(at.getTime() + 60_000) }, at), "ALREADY_RECALLED");
    eq("recall: never auto-submitted", recallState({ ...facts, autoSubmittedAt: null, recallWindowExpiresAt: null }, at), "NOT_AUTO_SUBMITTED");
    eq("recall: a later submission after an earlier recall opens again", recallState({ ...facts, recalledAt: new Date(at.getTime() - 60_000) }, at), "OPEN");
    const rule = TRANSITIONS.SUBMITTED?.find((r) => r.to === "IN_PROGRESS");
    check("pipeline: SUBMITTED → IN_PROGRESS exists, never a generic button", Boolean(rule?.external));
    const cand = { status: "SUBMITTED", workerId: "w", workerAccepted: true, downpaymentStatus: "Verified", balanceStatus: "Unpaid", qaStatus: null, projectTitle: "t", serviceId: "s", hasRequirementDetail: true, workerFileCount: 1 } as const;
    check("pipeline: the recall guard refuses a closed window", rule?.guard?.({ ...cand, recallOpen: false }) !== null);
    check("pipeline: …and allows an open one", rule?.guard?.({ ...cand, recallOpen: true }) === null);
  }

  check(
    "auto-submit: the report's storage path is one the private store accepts",
    parseStoredPath(generatedReportPath("cmukdnqwy000211lvish6wobk", "cmukdnr1a000511lvabcd1234"))?.purpose === "deliverable",
  );

  // ── Re-generation: the failures a chapter carries ────────────────────────
  {
    const chs = withChapter(2, (t) => t.replace("It suits this study because fees and trust shape perceived usefulness.", "It suits this study because fees and trust shape perceived usefulness (Okonkwo and Bassey, 2019).").replace("[H2] 2.1 Introduction", "[H2] 2.1 Introduction\nMoreover, the review is long and it covers traders in the market today."));
    const { prepared: p2 } = await prepare(chs);
    const r = finish(p2, chs);
    const lines = failureLinesForChapter(r.score.failures, 2);
    check("re-generation: Chapter 2's failures become lines", lines.length >= 2 && lines.some((l) => l.startsWith("[REF]") && /Okonkwo and Bassey/.test(l)) && lines.some((l) => l.startsWith("[VOICE]") && /Moreover/.test(l)), lines.join(" || "));
    check("re-generation: another chapter's failures are left out", failureLinesForChapter(r.score.failures, 3).length === 0);
    const brief = buildChapterBrief({ chapter: 2, projectTitle: FIXTURE_TITLE, university: "University of Lagos", department: "Business Administration", template: "A", objectives: FIXTURE_OBJECTIVES, researchQuestions: ["What is the effect?"], qualityFailures: lines });
    check("re-generation: the brief ends with the failure block", /QUALITY CHECK FAILURES IN THE PREVIOUS VERSION OF THIS CHAPTER\nThe previous version of Chapter 2 failed these checks\. Write the chapter so that none of them happens again:\n- \[/.test(brief) && brief.trim().endsWith(lines[lines.length - 1]));
    check("re-generation: a brief without failures has no block", !/QUALITY CHECK FAILURES/.test(buildChapterBrief({ chapter: 2, projectTitle: FIXTURE_TITLE, university: "U", department: "D", template: "A", objectives: FIXTURE_OBJECTIVES })));
    eq("re-generation: the first run's research questions are read back from its brief", briefStatements(brief, "Research questions:"), ["What is the effect?"]);
  }

  // ── D11 Fix 1: a Mode 1 report cited in endnotes (MODE_B) ────────────────
  {
    const enInput = (chapters: { number: number; text: string }[], over: Partial<AssemblyInput> = {}): AssemblyInput => ({
      ...inputFor([], {}),
      title: E_TITLE,
      faculty: "Arts",
      department: "Cultural Studies",
      mode: 1,
      section: "HUMANITIES",
      citationPlacement: "MODE_B",
      thematicTitles: E_THEMATIC,
      chapters,
      references: E_REFERENCES,
      ...over,
    });
    const enTrace: TraceabilityResult = { objectives: E_OBJECTIVES.map((_, i) => ({ index: i + 1, reported: true, reportQuote: "x", reportQuoteFound: true, verdict: "ACHIEVED", verdictQuote: "y", verdictQuoteFound: true })) };
    const run = async (chapters: { number: number; text: string }[], over: Partial<AssemblyInput> = {}) => {
      const p = await prepareReport({ input: enInput(chapters, over), references: E_REFERENCES, knownCommon: knownCommonCitation });
      return { p, r: finishReport(p, { ...NO_AI, traceability: enTrace }, { objectives: E_OBJECTIVES, pureScience: false, supervisorToc: false, plans: new Map() }) };
    };
    const base = endnotesChapters();
    const { p: enPrep, r: en } = await run(base);
    eq("endnotes: the clean Mode 1 report fails nothing", failed(en.checks), []);
    check("endnotes: full marks, passed", en.score.qualityScore === QUALITY_TOTAL && en.score.passed, `${en.score.qualityScore}`);
    check("endnotes: ST12 counts the 41 distinct notes", /41 distinct endnotes/.test(byId(en.checks, "ST12").summary ?? ""), byId(en.checks, "ST12").summary);
    eq("endnotes: every note is matched to a verified work (39 cited, 0 unmatched)", [enPrep.match.cited.length, enPrep.match.unmatched.length], [39, 0]);
    check("endnotes: the notes give the support check its pairs", enPrep.match.matched.filter((m) => m.use.raw.startsWith("(note")).length === 45);
    check("endnotes: no false thin-paragraph warning from markers after full stops", !byId(en.checks, "VOICE").issues.some((i) => /one or two sentences/.test(i.message)));
    eq("endnotes: splitSentences ends a sentence at a marker after the full stop", splitSentences("One claim.^1 Two claims.[2] Three.³ Four."), ["One claim.^1", "Two claims.[2]", "Three.³", "Four."]);

    const edit = (n: number, f: (t: string) => string) => base.map((c) => (c.number === n ? { ...c, text: f(c.text) } : c));
    const dangling = await run(edit(1, (t) => replaceOnce(t, "preferring the certainty of notes in the hand.^5", "preferring the certainty of notes in the hand.^5 Cash also settles debts on the spot.^9")));
    eq("endnotes: a Chapter One marker with no note fails only ST13", failed(dangling.r.checks), ["ST13"]);
    check("endnotes: ST13 names the note", byId(dangling.r.checks, "ST13").issues.some((i) => /note 9/.test(i.message)));
    const noBlocks = await run(edit(2, (t) => t.replace(/\n\[ENDNOTES\][\s\S]*?(?=\n\[H2\]|$)/g, "")));
    eq("endnotes: a review with markers but no notes fails ST12 and ST13", failed(noBlocks.r.checks), ["ST12", "ST13"]);
    const invented = await run(edit(4, (t) => replaceOnce(t, /\n2\. [^\n]+/, "\n2. Zzyzx, Q. (2019). An invented study of market trust. *Nowhere Journal*.")));
    eq("endnotes: a note naming a work on no list fails the reference check", failed(invented.r.checks), ["REF"]);
    // Chapter Five cites Chapter Four's first work again; take that work out of Chapter Four and it is new in Chapter Five.
    const fresh = await run(edit(4, (t) => replaceOnce(t, /\n1\. [^\n]+/, "\n1. Zzyzx, Q. (2019). An invented study of market trust. *Nowhere Journal*.")));
    check("endnotes: a work first cited in Chapter Five fails ST13 (no new sources in the conclusion)", byId(fresh.r.checks, "ST13").issues.some((i) => /Chapter Five cites a source the earlier chapters never used/.test(i.message)));
    const modeC = await run(base, { citationPlacement: "MODE_C" });
    check("endnotes: MODE C (page footnotes) keeps its own checks", !/distinct endnotes/.test(byId(modeC.r.checks, "ST12").summary ?? ""));
  }

  // ── Thin paragraphs: a numbered objective or a defined term is not a thin paragraph (EC-00002, 30 Sept 2026) ──
  {
    const para = (index: number, text: string) => ({ chapter: 1, index, section: "1.3 Objectives of the Study", text, firstInSection: index === 1 });
    const thinOf = (texts: string[]) => scanVoice(texts.map((t, i) => para(i + 1, t))).filter((f) => f.rule === "thin");
    eq(
      "thin: numbered objectives, hypotheses and defined terms are not thin paragraphs",
      thinOf([
        "1. To assess the level of cybersecurity awareness among SME owners in Lagos State.",
        "(ii) To identify the prevention strategies SMEs adopt against phishing attacks.",
        "H01: There is no significant relationship between awareness and incident frequency.",
        "Cybersecurity: the practice of protecting systems, networks and data from digital attacks.",
      ]).length,
      0,
    );
    eq("thin: a real one-sentence paragraph is still flagged", thinOf(["The study focused on registered small businesses in the Lagos metropolis during the period."]).length, 1);
  }

  if (failures.length) {
    console.error(`check:quality — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:quality — all ${passed} checks passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
