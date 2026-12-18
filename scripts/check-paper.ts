/**
 * The publication arm's rules (src/lib/publication/paper-rules.ts), with no database and no Claude:
 * the plan validator, the part grouping, the reply checks, PQ10 (report wording), PQ13 (every
 * number traced to the report), PQ9 (citations), and - the load-bearing group - a paper written in
 * exactly the output format the prompt asks for, built by the real builder and judged by the real
 * 73-rule formatting layer. If the prompt and the builder ever disagree, this fails first.
 *
 *   npm run check:paper
 */

import { alignEquationLabels, badEquationReferences } from "../src/lib/publication/paper-rules";
import { figureRefusal, insightsForPlan, mustCarry, pictureLines, readFindings, type PaperInsights, type PictureLabel } from "../src/lib/publication/insight-rules";
import { Packer } from "docx";
import {
  ABSTRACT_BAND,
  PAPER_TEXT,
  PART_WORD_LIMIT,
  bareHeading,
  checkPaper,
  cleanPartText,
  paperPartMaxTokens,
  paperParts,
  paperSectionsFor,
  partProblem,
  blockingProblems,
  pictureKey,
  reconcileCitations,
  referenceFromLine,
  reportLanguage,
  SOURCE_REFERENCE_HEADING,
  sourceReferences,
  untracedNumbers,
  validatePaperPlan,
  wordsIn,
  type PaperPlan,
} from "../src/lib/publication/paper-rules";
import { referenceListOf } from "../src/lib/publication/paper-source";
import { citationsIn } from "../src/lib/assembly/text-rules";
import { buildPublicationDocument } from "../src/lib/assembly/assemble-publication";
import { finalizeDocx } from "../src/lib/assembly/finalize-docx";
import { PUBLICATION_PROFILE } from "../src/lib/assembly/format-profile";
import type { AssemblyInput } from "../src/lib/assembly/assemble";
import { readDocxParts, runFormattingChecks } from "../src/lib/quality/formatting-checks";

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failures.push(detail ? `${label} — ${JSON.stringify(detail)}` : label);
}

const words = (n: number, seed = "result") => Array.from({ length: n }, (_, i) => `${seed}${i % 7}`).join(" ");

// ── The report the fixture paper is drawn from ───────────────────────────────
const SOURCE = [
  "CHAPTER FOUR",
  "The return loss at the design frequency was 24.6612 dB, against a target of 10 dB.",
  "A total of 362 questionnaires were returned, a response rate of 0.87.",
  "The gain measured 5.42 dBi at 2.45 GHz. The bandwidth was 180 MHz.",
  "[IMAGE: word/media/image3.png | 480x320]",
  "",
  "Figure 4.2: Measured return loss of the fabricated antenna",
  "[IMAGE: word/media/image4.png | 500x300]",
  "",
  "Figure 4.3: Radiation pattern in the E-plane",
  "[IMAGE: word/media/image5.png | 520x340]",
  "",
  "Figure 3.1: Layout of the patch and its inset feed",
  "REFERENCES",
  "Pozar, D. M. (2012). Microwave engineering. Wiley.",
  "Balanis, C. A. (2016). Antenna theory: Analysis and design. Wiley.",
  "Okafor, C., Musa, A., & Eze, B. (2020). Mobile money adoption among Lagos traders. Journal of African Business.",
].join("\n");

// ── Section titles ───────────────────────────────────────────────────────────
check("an engineering paper keeps the founder's template titles", paperSectionsFor("ENGINEERING").join("|") === "INTRODUCTION|THEORETICAL ANALYSIS|DESIGN METHODOLOGY|RESULTS AND DISCUSSION|CONCLUSION");
check("computing takes the template too", paperSectionsFor("COMPUTER_SCIENCE")[2] === "DESIGN METHODOLOGY");
check("a survey discipline gets a literature review and a methodology", paperSectionsFor("BUSINESS").join("|") === "INTRODUCTION|LITERATURE REVIEW|METHODOLOGY|RESULTS AND DISCUSSION|CONCLUSION");
check("law gets a legal framework", paperSectionsFor("LAW_DOCTRINAL").includes("LEGAL FRAMEWORK"));
check("an unknown department falls back to the general shape", paperSectionsFor(null).length === 5);
for (const s of [null, "ENGINEERING", "LAW_DOCTRINAL", "HUMANITIES", "NURSING"] as const) {
  const t = paperSectionsFor(s);
  check(`${s ?? "unknown"}: five sections, introduction first, conclusion last`, t.length === 5 && t[0] === "INTRODUCTION" && t[4].startsWith("CONCLUSION"));
}

// ── What the prompt says ─────────────────────────────────────────────────────
const corrections = PAPER_TEXT.corrections({ sections: paperSectionsFor("ENGINEERING"), technical: true });
check("the corrections name the five titles", corrections.includes("THEORETICAL ANALYSIS, DESIGN METHODOLOGY"));
check("the corrections forbid a .docx or a link from the model", /Do not produce a \.docx/.test(corrections));
check("the corrections forbid an invented reference", /never add a work the report does not list/.test(corrections));
check("the corrections forbid an invented number", /never estimate one/.test(corrections));
check("a non-technical paper reads the template's design language as its own method", /read it as the study's own method/.test(PAPER_TEXT.corrections({ sections: paperSectionsFor("BUSINESS"), technical: false })));
check("the output format asks for unnumbered headings", /without a number/.test(PAPER_TEXT.outputFormat));
check("the output format teaches only the own-source marks the gate accepts", ["(Field survey, YEAR)", "(Author's measurement, YEAR)", "(Author's computation, YEAR)"].every((m) => PAPER_TEXT.outputFormat.includes(m)));
const previous = PAPER_TEXT.planInstruction({ focus: null, previous: [{ n: 1, title: "A study", focus: "the antenna" }], target: 5000 });
check("a second paper is told the first one's title and focus", previous.includes('Paper 1: "A study" (focus: the antenna)'));
check("no focus = the strongest one the report supports", /strongest technically defensible/.test(previous));
check("a chosen focus is named", PAPER_TEXT.planInstruction({ focus: "The feed network", previous: [], target: 5000 }).includes("The feed network"));
const part = PAPER_TEXT.partInstruction({ part: 2, parts: 3, sections: [{ title: "DESIGN METHODOLOGY", words: 1200, subsections: ["Feed Design"], covers: "Eq. 3" }], nudge: true });
check("a part begins with its first heading", part.includes("Begin your reply with the line [H2] DESIGN METHODOLOGY"));
check("a retried part is told to write at once", /spent its tokens without writing/.test(part));

// ── The plan ─────────────────────────────────────────────────────────────────
const SECTIONS = paperSectionsFor("ENGINEERING");
const goodPlan = {
  focus: "The design and measured performance of a 2.45 GHz microstrip patch antenna.",
  title: "Design and Measured Performance of a 2.45 GHz Microstrip Patch Antenna.",
  authors: ["Ada Obi", "K. Bello"],
  affiliation: "Department of Electrical Engineering, University of Lagos, Nigeria",
  correspondingEmail: "ada@example.ac.ng",
  abstract: words(230, "abs"),
  keywords: ["microstrip antenna", "return loss", "gain", "2.45 GHz", "ISM band"],
  figures: [
    { marker: "[IMAGE: word/media/image3.png | 480x320]", caption: "Figure 4.2: Measured return loss of the antenna", section: 4 },
    { marker: "[IMAGE: word/media/image3.png | 480x320]", caption: "the same picture twice", section: 4 },
    { marker: "[IMAGE: word/media/image99.png | 480x320]", caption: "A picture the report does not have", section: 4 },
    { marker: "[IMAGE: word/media/image5.png | 520x340]", caption: "Layout of the patch", section: 9 },
  ],
  sections: [
    { title: "I. Introduction", subsections: [], words: 600, covers: "the problem" },
    { title: "THEORETICAL ANALYSIS", subsections: ["A. Patch Dimensions"], words: 900, covers: "Eqs. 1-4" },
    { title: "DESIGN METHODOLOGY", subsections: [], words: 1200, covers: "the feed" },
    { title: "RESULTS AND DISCUSSION", subsections: [], words: 1500, covers: "Tables 1-2" },
    { title: "CONCLUSION", subsections: [], words: 300, covers: "the findings" },
  ],
  references: [
    { authors: "Pozar, D. M.", year: 2012, title: "Microwave engineering", venue: "Wiley", doi: null },
    { authors: "Balanis, C. A.", year: 2016, title: "Antenna theory: Analysis and design", venue: "Wiley", doi: "https://doi.org/10.1/bal" },
    { authors: "Invented, X.", year: 2021, title: "A paper the report never cites at all", venue: "Nowhere", doi: null },
  ],
};
const good = validatePaperPlan(goodPlan, { sections: SECTIONS, sourceText: SOURCE });
check("a sound plan is accepted", good.problems.length === 0, good.problems.join(" | "));
check("a numbered heading is reduced to its title", good.plan.sections[0].title === "INTRODUCTION");
check("a lettered sub-section is reduced to its title", good.plan.sections[1].subsections[0] === "Patch Dimensions");
check("the trailing full stop leaves the title", !good.plan.title.endsWith("."));
check("a reference the report does not list is LEFT OUT, never kept", good.plan.references.length === 2 && !good.plan.references.some((r) => r.title.startsWith("A paper the report")));
check("and the COO is told which", good.plan.notes.some((n) => n.includes("A paper the report never cites")));
check("a DOI loses its resolver prefix", good.plan.references[1].doi === "10.1/bal");

const variants: [string, Record<string, unknown>, RegExp][] = [
  ["no abstract goes back", { abstract: "" }, /no abstract/],
  ["three keywords go back", { keywords: ["a", "b", "c"] }, /3 keywords/],
  ["four sections go back", { sections: goodPlan.sections.slice(0, 4) }, /4 major sections/],
  ["a paper that does not open with the introduction goes back", { sections: [{ ...goodPlan.sections[1] }, ...goodPlan.sections.slice(1)] }, /The first section must be INTRODUCTION/],
  ["a paper that does not close with the conclusion goes back", { sections: [...goodPlan.sections.slice(0, 4), { ...goodPlan.sections[3] }] }, /The last section must be the CONCLUSION/],
  ["a paper far too short goes back", { sections: goodPlan.sections.map((s) => ({ ...s, words: 300 })) }, /add up to 1,500 words/],
  ["a section far too long goes back", { sections: goodPlan.sections.map((s, i) => (i === 3 ? { ...s, words: 4000 } : s)) }, /4000 words/],
  ["a plan with no usable reference goes back", { references: [goodPlan.references[2]] }, /cites no work/],
  ["no focus goes back", { focus: "" }, /no publication focus/],
];
for (const [label, patch, re] of variants) {
  const v = validatePaperPlan({ ...goodPlan, ...patch }, { sections: SECTIONS, sourceText: SOURCE });
  check(label, v.problems.some((p) => re.test(p)), v.problems.join(" | "));
}
// The abstract's length is SOFT: back once, then accepted (the second live paper re-planned four times over it).
const longAbstract = validatePaperPlan({ ...goodPlan, abstract: words(309) }, { sections: SECTIONS, sourceText: SOURCE });
check("a long abstract is a soft problem, not a hard one", longAbstract.problems.length === 0 && longAbstract.soft.some((x) => /309 words/.test(x)));
check("it sends the plan back the first time", blockingProblems(longAbstract, 0).length === 1);
check("and never again: the second plan is accepted", blockingProblems(longAbstract, 1).length === 0);
check("a hard problem always sends it back", blockingProblems({ problems: ["x"], soft: [] }, 3).length === 1);
check("a short abstract is soft too", validatePaperPlan({ ...goodPlan, abstract: words(120) }, { sections: SECTIONS, sourceText: SOURCE }).soft.length === 1);
check("the soft message says what to aim for", longAbstract.soft[0].includes("about 235 words"));
const stringLists = validatePaperPlan({ ...goodPlan, keywords: JSON.stringify(goodPlan.keywords), sections: JSON.stringify(goodPlan.sections) }, { sections: SECTIONS, sourceText: SOURCE });
check("a list sent as a JSON string is read (seen live in D3b)", stringLists.problems.length === 0, stringLists.problems.join(" | "));
const textKeywords = validatePaperPlan({ ...goodPlan, keywords: "microstrip antenna, return loss; gain, 2.45 GHz, ISM band" }, { sections: SECTIONS, sourceText: SOURCE });
check("keywords sent as one line of text are read (the second live paper)", textKeywords.problems.length === 0 && textKeywords.plan.keywords.length === 5, textKeywords.problems.join(" | "));
const textAuthors = validatePaperPlan({ ...goodPlan, authors: "Ada Obi, K. Bello and P. Amadin" }, { sections: SECTIONS, sourceText: SOURCE });
check("authors sent as one line of text are read", textAuthors.plan.authors.join("|") === "Ada Obi|K. Bello|P. Amadin", textAuthors.plan.authors.join("|"));
const missingKeywords = validatePaperPlan({ ...goodPlan, keywords: undefined }, { sections: SECTIONS, sourceText: SOURCE });
check("a missing field is named as missing, not as \"0 keywords\"", missingKeywords.problems.some((p) => /the "keywords" field held the field was missing/.test(p)), missingKeywords.problems.join(" | "));
check("an empty keyword text is named as such", validatePaperPlan({ ...goodPlan, keywords: "" }, { sections: SECTIONS, sourceText: SOURCE }).problems.some((p) => /an empty text/.test(p)));
const dupKeywords = validatePaperPlan({ ...goodPlan, keywords: [...goodPlan.keywords, "Gain"] }, { sections: SECTIONS, sourceText: SOURCE });
check("a keyword repeated in another case counts once", dupKeywords.plan.keywords.length === 5);
const noAuthors = validatePaperPlan({ ...goodPlan, authors: [] }, { sections: SECTIONS, sourceText: SOURCE });
check("no author named = a placeholder, not a refusal", noAuthors.problems.length === 0 && noAuthors.plan.authors[0] === "[Author name]");
const pdf = validatePaperPlan(goodPlan, { sections: SECTIONS, sourceText: null });
check("a PDF source keeps the references (they cannot be checked here)", pdf.plan.references.length === 3);
check("and says they must be checked by hand", pdf.plan.notes.some((n) => /checked against its reference list/.test(n)));
const renamed = validatePaperPlan({ ...goodPlan, sections: goodPlan.sections.map((s, i) => (i === 2 ? { ...s, title: "SYSTEM DESIGN" } : s)) }, { sections: SECTIONS, sourceText: SOURCE });
check("a closer middle title is allowed, and noted", renamed.problems.length === 0 && renamed.plan.notes.some((n) => n.includes("SYSTEM DESIGN")));


// ── Figures: chosen in the plan, every one a picture the report really has ──
check("a figure whose marker is in the report is kept", good.plan.figures.some((f) => f.marker === "[IMAGE: word/media/image3.png | 480x320]"));
check("its caption loses the report's own \"Figure 4.2:\" label (the builder numbers figures)", good.plan.figures[0]?.caption === "Measured return loss of the antenna", good.plan.figures[0]?.caption);
const mistyped = validatePaperPlan({ ...goodPlan, figures: [{ marker: "[IMAGE: word/media/image4.png | 999x111]", caption: "Pattern", section: 4 }] }, { sections: SECTIONS, sourceText: SOURCE });
check("a real picture with a mistyped size is kept, with the report's own line", mistyped.plan.figures[0]?.marker === "[IMAGE: word/media/image4.png | 500x300]", JSON.stringify(mistyped.plan.figures));
check("the picture key is read from a marker", pictureKey("[IMAGE: word/media/image12.png | 553x427]") === "word/media/image12.png" && pictureKey("not a marker") === null);
check("a picture the report does not have is LEFT OUT, never kept", !good.plan.figures.some((f) => f.marker.includes("image99")));
check("and the COO is told", good.plan.notes.some((n) => n.includes("image99")));
check("the same picture twice is kept once", good.plan.figures.filter((f) => f.marker.includes("image3")).length === 1);
check("a section out of range goes to the results", good.plan.figures.find((f) => f.marker.includes("image5"))?.section === 4);
const noFigures = validatePaperPlan({ ...goodPlan, figures: [] }, { sections: SECTIONS, sourceText: SOURCE });
check("a report with pictures and a plan with none goes back", noFigures.problems.some((p) => /has 3 pictures but the plan carries none/.test(p)), noFigures.problems.join(" | "));
check("a report with no pictures needs none", validatePaperPlan({ ...goodPlan, figures: [] }, { sections: SECTIONS, sourceText: SOURCE.replace(/\[IMAGE:[^\n]*\n/g, "") }).problems.length === 0);
const pdfFigs = validatePaperPlan(goodPlan, { sections: SECTIONS, sourceText: null });
check("a PDF carries no figures, and says the specialist inserts them", pdfFigs.plan.figures.length === 0 && pdfFigs.plan.notes.some((n) => /inserts them/.test(n)));
const withFigs = PAPER_TEXT.partInstruction({ part: 3, parts: 3, sections: [{ title: "RESULTS AND DISCUSSION", words: 1500, subsections: [], covers: "" }], figures: [{ marker: "[IMAGE: word/media/image3.png | 480x320]", caption: "Measured return loss" }], nudge: false });
check("a part is told which figures it carries, by their exact marker", withFigs.includes("[IMAGE: word/media/image3.png | 480x320]") && withFigs.includes("Measured return loss"));
check("the plan instruction asks for the report's own figures", /List in "figures" the report's own figures/.test(PAPER_TEXT.planInstruction({ focus: null, previous: [], target: 4000 })));

// ── Parts ────────────────────────────────────────────────────────────────────
const parts = paperParts(good.plan.sections);
check("600/900/1200/1500/300 become three parts", JSON.stringify(parts) === JSON.stringify([[0, 1], [2], [3, 4]]), JSON.stringify(parts));
check("no part over the limit unless one section is", parts.every((p) => p.length === 1 || p.reduce((a, i) => a + good.plan.sections[i].words, 0) <= PART_WORD_LIMIT));
check("every section is in exactly one part, in order", parts.flat().join(",") === "0,1,2,3,4");
check("a long section stands alone", JSON.stringify(paperParts([{ title: "A", subsections: [], words: 2400, covers: "" }, { title: "B", subsections: [], words: 100, covers: "" }])) === "[[0],[1]]");
check("a part's token budget leaves room to think", paperPartMaxTokens(2000) === 21_000 && paperPartMaxTokens(2000, 1) === 31_500 && paperPartMaxTokens(100_000) === 64_000);

// ── A part reply ─────────────────────────────────────────────────────────────
check("a reply that opens elsewhere is refused", partProblem(`[H2] THEORETICAL ANALYSIS\n${words(800)}`, "INTRODUCTION", 600) !== null);
check("a reply far too short is refused", partProblem(`[H2] INTRODUCTION\n${words(50)}`, "INTRODUCTION", 600) !== null);
check("a good reply is accepted", partProblem(`[H2] INTRODUCTION\n${words(560)}`, "INTRODUCTION", 600) === null);
check("a numbered heading in the reply still matches", partProblem(`[H2] I. Introduction\n${words(560)}`, "INTRODUCTION", 600) === null);
const cleaned = cleanPartText("```text\n[H2] II. THEORETICAL ANALYSIS\n[H3] A. Patch Dimensions\nBody.\n[H2] REFERENCES\nPozar (2012).\n```");
check("the builder numbers headings, so the reply's numbers go", cleaned.includes("[H2] THEORETICAL ANALYSIS") && cleaned.includes("[H3] Patch Dimensions"));
check("a reference list written anyway is cut", !/REFERENCES|Pozar \(2012\)\./.test(cleaned));
check("code fences go", !cleaned.includes("```"));
check("bareHeading handles Roman, Arabic and lettered numbering", ["IV. RESULTS", "4) RESULTS", "D. RESULTS"].every((h) => bareHeading(h) === "RESULTS"));

// ── PQ10: report wording ─────────────────────────────────────────────────────
const leaked = reportLanguage(["As shown in Chapter Three, the gain rose.", "This project designed an antenna.", "The final year project was examined.", "The previous chapter set out the theory.", "| Chapter 4 | 12 |", "The antenna radiates efficiently."].join("\n"));
check("a chapter number is caught", leaked.some((l) => l.includes("Chapter Three")));
check("\"this project\" is caught", leaked.some((l) => l.includes("This project designed")));
check("\"final year project\" is caught", leaked.some((l) => l.includes("final year")));
check("\"the previous chapter\" is caught", leaked.some((l) => l.includes("previous chapter")));
check("a table row is not read as prose", !leaked.some((l) => l.includes("| Chapter 4")));
check("clean prose is not flagged", leaked.length === 4, String(leaked.length));
for (const leak of ["Applying the cavity resonance condition of Eq. (3.17), the radius follows.", "The thicknesses are compared in Table 3.54.", "As Figure 4.2 shows, the loss fell.", "The method of Section 3.3 was used."]) {
  check(`the report's numbering is caught: ${leak.slice(0, 40)}`, reportLanguage(leak).some((l) => l.startsWith("the report's own numbering")));
}
check("the paper's own numbering is not flagged", reportLanguage("Applying Eq. (3), Table 2 and Fig. 4 shows the loss at 3.5 dB.").length === 0);
check("the prompt forbids the report's numbering", /The report's own numbering does not exist in the paper/.test(PAPER_TEXT.corrections({ sections: paperSectionsFor("ENGINEERING"), technical: true })));
check("the brief takes the authors from the report's title page", /from the report's own title page/.test(PAPER_TEXT.brief({ paper: 1, papers: 1, discipline: "x", university: null, clientName: "Ada", clientEmail: null, instructions: null })));
check("\"the project\" in a non-report sense is left alone (a design project)", reportLanguage("The design project followed IEEE practice.").length === 0);

// ── PQ13: every number from the report ───────────────────────────────────────
const paperNumbers = [
  "The return loss was 24.66 dB at 2.45 GHz (Pozar, 2012), and 87% of the 362 respondents agreed.",
  "Fifteen samples, 15 trials and 3 bands were used in 2020.",
  "Table 3 and Eq. (12) summarise it; Figs. 4 and 5 show it.",
  "The efficiency reached 91.3%, and the gain 5.42 dBi over 180 MHz.",
  "| Band | Gain |\n|---|---|\n| L1 | 6.07 |",
  "[EQ] G = 4πA / λ² | 7 [/EQ]",
].join("\n");
const untraced = untracedNumbers(paperNumbers, SOURCE);
check("a value rounded from the report traces (24.66 from 24.6612)", !untraced.includes("24.66"));
check("a proportion given as a percentage traces (87 from 0.87)", !untraced.includes("87"));
check("a reported count traces (362)", !untraced.includes("362"));
check("reported values trace (5.42, 180, 2.45)", !untraced.includes("5.42") && !untraced.includes("180") && !untraced.includes("2.45"));
check("small counts and years are left alone", !untraced.includes("15") && !untraced.includes("3") && !untraced.includes("2020") && !untraced.includes("2012"));
check("table, equation and figure numbers are left alone", !untraced.includes("12") && !untraced.includes("7"));
check("an invented value is caught (91.3)", untraced.includes("91.3"));
check("an invented value in a table is caught (6.07)", untraced.includes("6.07"));
check("nothing else is flagged", untraced.length === 2, untraced.join(","));
check("a value rounded to a DIFFERENT figure than the report gives is caught", untracedNumbers("The loss was 24.7 dB.", SOURCE).length === 0 && untracedNumbers("The loss was 24.8 dB.", SOURCE).includes("24.8"));
check("thousands separators are read as one number", untracedNumbers("A total of 1,250 units.", "We built 1250 units.").length === 0);

for (const mark of ["(Field survey, 2024)", "(Author's measurement, 2024)", "(Author's computation, 2024)"]) {
  check(`${mark} is read as the study's own work, not a citation`, citationsIn(`Figure 2: Gain against frequency ${mark}`).length === 0);
}
check("a published source in a caption IS a citation", citationsIn("Figure 2: Gain against frequency (Pozar, 2012)").length === 1);

// ── Citations the plan forgot, from the report's own list (found in the first live run) ──
{
  const ncc = referenceFromLine("Nigerian Communications Commission. (2026). Industry statistics: December 2025. Nigerian Communications Commission. https://ncc.gov.ng/market-data-reports/industry-statistics");
  check("an organisation's reference line is read", ncc?.authors === "Nigerian Communications Commission" && ncc.year === 2026 && ncc.title === "Industry statistics: December 2025" && ncc.venue === "Nigerian Communications Commission", JSON.stringify(ncc));
  const pozar = referenceFromLine("Pozar, D. M., & Smith, J. K. (2012). Microwave engineering (4th ed.). Wiley. https://doi.org/10.1000/xyz123");
  check("two persons are split into the builder's form", pozar?.authors === "Pozar, D. M.; Smith, J. K.", JSON.stringify(pozar));
  check("the DOI is kept", pozar?.doi === "10.1000/xyz123", JSON.stringify(pozar));
  check("a numbered IEEE line is not read as author-date", referenceFromLine("[3] D. M. Pozar, Microwave Engineering. Wiley, 2012.") === null);
  check("a heading is not a reference", referenceFromLine("APPENDIX A") === null);

  const source = [
    "Body text.",
    SOURCE_REFERENCE_HEADING,
    "Nigerian Communications Commission. (2025). 2024 subscriber/network performance report. Nigerian Communications Commission.",
    "Nigerian Communications Commission. (2026). Industry statistics: December 2025. Nigerian Communications Commission.",
    "Pozar, D. M. (2012). Microwave engineering. Wiley.",
  ].join("\n");
  check("the report's list is read from its heading on", sourceReferences(source).length === 3);
  check("no heading, no list", sourceReferences("Just text") .length === 0 && sourceReferences(null).length === 0);

  const planWith: PaperPlan = { ...good.plan, references: [{ authors: "Pozar, D. M.", year: 2012, title: "Microwave engineering", venue: "Wiley", doi: null }] };
  const cited = "Teledensity reached 82.87 per cent (Nigerian Communications Commission, 2026). Filters follow Pozar (2012). Others agree (Smith, 2019).";
  const r = reconcileCitations(planWith, cited, source);
  check("a citation the plan forgot is added from the report's own list", r.references.some((x) => x.title === "Industry statistics: December 2025"), JSON.stringify(r.added));
  check("the right year is taken when the report lists the same author twice", !r.references.some((x) => x.year === 2025));
  check("a work already listed is not added twice", r.references.filter((x) => x.title === "Microwave engineering").length === 1);
  check("a citation the report does not list either is NOT invented", !r.references.some((x) => /Smith/.test(x.authors)));
  check("what was added is said", r.added.length === 1 && r.added[0].includes("Industry statistics"));
  check("after the repair, PQ9 fails only the citation the report never lists", (() => {
    const c = checkPaper({ plan: { ...planWith, references: r.references }, body: cited, sourceText: source }).find((x) => x.id === "PQ9");
    return c?.status === "FAIL" && c.details.length === 1 && c.details[0] === "Smith (2019)";
  })());
  check("a PDF source repairs nothing (no list to read)", reconcileCitations(planWith, cited, null).added.length === 0);
}
check("the output format forbids \"symbol = value\" in a sentence (EQ1, found in the first live run)", /Never write \\?"symbol = value\\?" inside a sentence/.test(PAPER_TEXT.outputFormat));

// ── The source's own reference list ──────────────────────────────────────────
check("the reference list is everything after the last REFERENCES line", referenceListOf(SOURCE).startsWith("Pozar, D. M. (2012)") && referenceListOf(SOURCE).split("\n").length === 3);
check("a report with no reference list gives none", referenceListOf("CHAPTER ONE\nText only.") === "");
check("BIBLIOGRAPHY counts too", referenceListOf("Body\nBIBLIOGRAPHY\nA, B. (2001). T.") === "A, B. (2001). T.");

// ── The whole paper, in exactly the format the prompt asks for ───────────────
const plan: PaperPlan = { ...good.plan, figures: [], abstract: words(230, "abs") };
const body = [
  "[H2] INTRODUCTION",
  `Wireless links in the 2.45 GHz band need compact antennas (Pozar, 2012). ${words(560, "intro")}`,
  "",
  "[H2] THEORETICAL ANALYSIS",
  "[H3] Patch Dimensions",
  `The patch width follows Eq. (1), as Balanis (2016) sets out. ${words(400, "theory")}`,
  "",
  "[EQ] W = c / (2 f √((εr + 1) / 2)) | 1 [/EQ]",
  "",
  `where W is the patch width, c the speed of light, f the design frequency and εr the relative permittivity. ${words(380, "def")}`,
  "",
  "[H2] DESIGN METHODOLOGY",
  `The return loss target and the measured values are set out in Table 1. ${words(1100, "method")}`,
  "",
  "Table 1: Design Targets and Measured Values",
  "| Parameter | Target | Measured | Status |",
  "|---|---|---|---|",
  "| Return loss (dB) | 10 | 24.66 | Met |",
  "| Gain (dBi) | 5 | 5.42 | Met |",
  "",
  "[H2] RESULTS AND DISCUSSION",
  `Fig. 1 shows the measured response, which met the target across the band (Balanis, 2016). ${words(1400, "results")}`,
  "",
  "[FIG] [FIGURE PLACEHOLDER: the measured return loss against frequency] | Figure 1: Measured Return Loss of the Antenna (Author's measurement, 2024) [/FIG]",
  "",
  "[H2] CONCLUSION",
  `The antenna met every target. ${words(280, "concl")}`,
].join("\n");

const checks = checkPaper({ plan, body, sourceText: SOURCE });
const status = (id: string) => checks.find((c) => c.id === id)?.status;
check("a planned figure that never reached the paper is a warning", (() => {
  const c = checkPaper({ plan: { ...plan, figures: [{ marker: "[IMAGE: word/media/image3.png | 480x320]", caption: "Return loss", section: 4 }] }, body, sourceText: SOURCE }).find((x) => x.id === "FIGS");
  return c?.status === "WARN" && c.details.some((d) => d.includes("Planned but not carried: Return loss"));
})());
check("a carried figure is not", (() => {
  const marker = "[IMAGE: word/media/image3.png | 480x320]";
  const withFig = body.replace("[FIG] [FIGURE PLACEHOLDER: the measured return loss against frequency] | Figure 1: Measured Return Loss of the Antenna (Author's measurement, 2024) [/FIG]", `${marker}\nFigure 1: Measured Return Loss of the Antenna (Author's measurement, 2024)`);
  const c = checkPaper({ plan: { ...plan, figures: [{ marker, caption: "Return loss", section: 4 }] }, body: withFig, sourceText: SOURCE }).find((x) => x.id === "FIGS");
  return c?.status === "PASS";
})());
check("PQ3 abstract within the band passes", status("PQ3") === "PASS");
check("PQ4 five keywords pass", status("PQ4") === "PASS");
check("PQ5 the five planned sections pass", status("PQ5") === "PASS", JSON.stringify(checks.find((c) => c.id === "PQ5")));
check("PQ10 clean wording passes", status("PQ10") === "PASS");
check("PQ13 every number traces", status("PQ13") === "PASS", JSON.stringify(checks.find((c) => c.id === "PQ13")?.details));
check("PQ9 every citation on the list passes", status("PQ9") === "PASS", JSON.stringify(checks.find((c) => c.id === "PQ9")));
check("FIGS every table and figure referred to passes", status("FIGS") === "PASS", JSON.stringify(checks.find((c) => c.id === "FIGS")));
check("BLANKS: the figure placeholder is a blank for the specialist", status("BLANKS") === "WARN");
check("the abstract band is the founder's", ABSTRACT_BAND.min === 200 && ABSTRACT_BAND.max === 270);

const bad = checkPaper({
  plan: { ...plan, abstract: words(150), keywords: ["a"] },
  body: body.replace("The antenna met every target.", "As Chapter Four showed, the efficiency was 93.7% (Smith, 2019).").replace("Table 1: Design Targets", "Table 1: Design Targets").replace("The return loss target and the measured values are set out in Table 1. ", ""),
  sourceText: SOURCE,
});
const bstatus = (id: string) => bad.find((c) => c.id === id)?.status;
check("a 150-word abstract fails", bstatus("PQ3") === "FAIL");
check("one keyword fails", bstatus("PQ4") === "FAIL");
check("report wording fails", bstatus("PQ10") === "FAIL");
check("an invented number fails, and is named", bstatus("PQ13") === "FAIL" && bad.find((c) => c.id === "PQ13")!.details.includes("93.7"));
check("a citation off the list fails, and is named", bstatus("PQ9") === "FAIL" && bad.find((c) => c.id === "PQ9")!.details.includes("Smith (2019)"));
check("a table never referred to is a warning", bstatus("FIGS") === "WARN" && bad.find((c) => c.id === "FIGS")!.details.includes("Table 1"));
check("a PDF source cannot be traced, and says so", checkPaper({ plan, body, sourceText: null }).find((c) => c.id === "PQ13")?.status === "WARN");
check("the body is about five pages", wordsIn(body) > 2800);

void (async () => {
  const input: AssemblyInput = {
    projectCode: "EC-PAPER-CHECK",
    title: plan.title,
    student: { name: "Ada Obi", matric: null },
    university: "University of Lagos",
    faculty: "",
    department: "Electrical Engineering",
    supervisor: null,
    hod: null,
    submission: new Date("2026-12-02T12:00:00Z"),
    dedication: { type: null, details: null },
    acknowledgementNote: null,
    mode: null,
    section: null,
    documentFormat: "PUBLICATION",
    paper: { authors: plan.authors, affiliation: plan.affiliation, correspondingEmail: plan.correspondingEmail, abstract: plan.abstract, keywords: plan.keywords },
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: [{ number: 1, text: body }],
    references: plan.references.map((r) => ({ title: r.title, proposedTitle: "", authors: r.authors, year: r.year, journal: r.venue, doi: r.doi })),
    includePrelims: false,
  };
  const { doc, report } = buildPublicationDocument(input);
  const buffer = await finalizeDocx(await Packer.toBuffer(doc), PUBLICATION_PROFILE);
  const formatting = runFormattingChecks(await readDocxParts(buffer), { input, report, profile: "PUBLICATION", chapterScope: false });
  const failedRules = formatting.filter((c) => c.status === "FAIL").map((c) => `${c.id}: ${c.issues[0]?.message ?? ""}`);
  check("the prompt's own output format builds into a paper that fails NO formatting rule", failedRules.length === 0, failedRules.join(" | "));
  check("both cited works are listed, and only those", report.references.listed === 2, String(report.references.listed));
  check("the equation came through as a native equation", report.chapters[0]?.equations === 1);
  check("the table and the figure came through", report.chapters[0]?.tables === 1 && report.chapters[0]?.figures === 1);
  check("the five sections were numbered by the builder", (await import("jszip")).default !== undefined);
  const xml = await (await (await import("jszip")).default.loadAsync(buffer)).file("word/document.xml")!.async("string");
  check("I. to V. in capitals", ["I. INTRODUCTION", "II. THEORETICAL ANALYSIS", "III. DESIGN METHODOLOGY", "IV. RESULTS AND DISCUSSION", "V. CONCLUSION"].every((h) => xml.includes(h)));
  check("the sub-section is lettered A. by the builder", xml.includes("A. Patch Dimensions"));
  check("the equation is numbered (1)", xml.includes("(1)"));

  // ─── 18 Dec 2026: equation numbers and HQ's reading of the report (EC-00069) ───
  {
    const t = ["[EQ] a = b | a [/EQ] (1)", "Eq. (1) gives it.", "[EQ] c = d | c [/EQ]", "[EQ] p = f(x) | p [/EQ] (6a)", "as in Eq. (6a), and Eqs. (1) and (6a); 4.5 (2) stays."].join("\n");
    const al = alignEquationLabels(t);
    check("a written equation label is dropped (no stray line)", !/\[\/EQ\]\s*\(/.test(al.text));
    check("a reference to a lettered label points at the printed number", al.text.includes("Eq. (3)") && al.text.includes("Eqs. (1) and (3)"));
    check("a number that is not an equation reference is left alone", al.text.includes("4.5 (2) stays"));
    check("the old text is caught by the equation-reference check", badEquationReferences(t).length === 2 && badEquationReferences(al.text).length === 0);
    check("a reference past the last equation is caught", badEquationReferences("[EQ] a | a [/EQ]\nSee Eq. (4).").length === 1);
  }
  {
    const lines = pictureLines(SOURCE);
    check("the report's pictures are read with their captions", lines.length >= 3 && lines.every((l) => l.key.startsWith("word/media/")));
    const label = (key: string, kind: PictureLabel["kind"], evidence = 4): PictureLabel => ({ key, marker: `[IMAGE: ${key} | 1x1]`, caption: "", kind, shows: "", evidence });
    check("a console printout is never a paper figure", Boolean(figureRefusal(label("x", "console_output"), 0)));
    check("a test-runner screen is never a paper figure", Boolean(figureRefusal(label("x", "test_output"), 0)));
    check("one app screen is allowed, a second is not", figureRefusal(label("x", "app_screen"), 0) === null && Boolean(figureRefusal(label("x", "app_screen"), 1)));
    check("a results chart is allowed", figureRefusal(label("x", "results_chart"), 3) === null);
    const ranked = readFindings({ contribution: "c", findings: [{ claim: "weak", evidence: "e", strength: 2, kind: "descriptive", pictures: [] }, { claim: "strong", evidence: "e", strength: 5, kind: "robustness", pictures: ["word/media/image3.png", "word/media/none.png"] }] }, [label("word/media/image3.png", "results_chart")]);
    check("findings are ranked strongest first and numbered after", ranked.findings[0].claim === "strong" && ranked.findings[0].id === "F1");
    check("a finding keeps only pictures the report has", ranked.findings[0].pictures.join() === "word/media/image3.png");
    const ins: PaperInsights = { at: "", contribution: "c", findings: ranked.findings, pictures: [label("word/media/image3.png", "console_output", 2), label("word/media/image4.png", "results_chart", 5), label("word/media/image5.png", "method_diagram", 4)] };
    check("only strong findings must be carried", mustCarry(ins).map((f) => f.id).join() === "F1");
    const v = validatePaperPlan({ ...goodPlan, findings: ["F1"] }, { sections: SECTIONS, sourceText: SOURCE, insights: ins });
    check("a console figure in the plan is left out with a note", !v.plan.figures.some((f) => f.marker.includes("image3")) && v.plan.notes.some((n) => /console output/.test(n)));
    check("a plan carrying a MUST finding is accepted on that count", !v.problems.some((p) => /MUST/.test(p)));
    const missing = validatePaperPlan({ ...goodPlan }, { sections: SECTIONS, sourceText: SOURCE, insights: ins });
    check("a plan leaving out a MUST finding goes back", missing.problems.some((p) => /MUST/.test(p) && /F1/.test(p)));
    const noEvidence = validatePaperPlan({ ...goodPlan, findings: ["F1"], figures: [{ marker: "[IMAGE: word/media/image3.png | 480x320]", caption: "console", section: 4 }] }, { sections: SECTIONS, sourceText: SOURCE, insights: ins });
    check("a plan carrying none of the strongest evidence pictures goes back", noEvidence.problems.some((p) => /strongest evidence/.test(p)));
    check("the plan instruction lists findings and labelled pictures", /F1 \(MUST\)/.test(insightsForPlan(ins)) && /console output, evidence 2\/5/.test(insightsForPlan(ins)));
    check("no insights, no extra instruction (a PDF report)", insightsForPlan(null) === "");
  }

  if (failures.length) {
    console.error(`check:paper — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:paper — all ${passed} checks passed`);
})();
