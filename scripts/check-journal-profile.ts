/**
 * Journal profiles (src/lib/publication/journal-rules.ts and the journal layouts), with no database
 * and no Claude: rules read and refused, quotes checked against the guide, each limit passing and
 * failing, unknown rules blocking, the release gate, the three citation styles, and one paper per
 * layout built by the real builder and judged by the real formatting rules.
 *
 *   npm run check:journal-profile            -- --out <dir> writes the .docx files
 */

import fs from "fs";
import path from "path";
import JSZip from "jszip";
import { Packer } from "docx";
import type { AssemblyInput } from "../src/lib/assembly/assemble";
import { buildPublicationDocument } from "../src/lib/assembly/assemble-publication";
import { finalizeDocx } from "../src/lib/assembly/finalize-docx";
import { formatProfileFor } from "../src/lib/assembly/format-profile";
import { apaCitations, apaReference, ieeeReference, numberCitations, readVenue, vancouverReference } from "../src/lib/assembly/journal-citations";
import { citationsIn } from "../src/lib/assembly/text-rules";
import {
  AI_DECLARATION,
  AI_DECLARATIONS,
  aiDeclarationInPlace,
  GENERAL_MANUSCRIPT,
  JOURNAL_RULES,
  REQUIRED_RULES,
  abstractParts,
  acceptProposals,
  addGuideFile,
  applyVerdicts,
  cleanRuleValue,
  guideFiles,
  isScopusEvidence,
  judgeScopus,
  proposalsForCheck,
  verifyPrompt,
  guidePrompt,
  hasAiDeclaration,
  journalNotes,
  mergeProposals,
  journalSections,
  missingRules,
  paperReleaseProblems,
  paperStatements,
  readPaperJournal,
  readRules,
  ruleConflicts,
  saysSimulated,
  admitsSimulated,
  type JournalRuleKey,
  type JournalRuleValue,
  type JournalRules,
  type PaperJournal,
} from "../src/lib/publication/journal-rules";
import { PAPER_TEXT, checkPaper, limitsFor, paperSectionsFor, validatePaperPlan, type PaperPlan } from "../src/lib/publication/paper-rules";
import { readDocxParts, runFormattingChecks } from "../src/lib/quality/formatting-checks";
import { JOURNAL_STARTERS } from "./data/journal-starters";

let passed = 0;
const failures: string[] = [];
const check = (label: string, ok: boolean, detail: unknown = "") => {
  if (ok) passed++;
  else failures.push(detail ? `${label} — ${JSON.stringify(detail)}` : label);
};
const words = (n: number, seed = "result") => Array.from({ length: n }, (_, i) => `${seed}${"abcdefg"[i % 7]}`).join(" ");
const rulesOf = (v: Partial<Record<JournalRuleKey, JournalRuleValue>>, confirmed = true): JournalRules => Object.fromEntries(Object.entries(v).map(([k, value]) => [k, { value, quote: null, confirmed }]));
const journal = (v: Partial<Record<JournalRuleKey, JournalRuleValue>>): PaperJournal => ({ id: "j1", name: "The Test Journal", rules: rulesOf(v) });

// ── Rules: read, refused, never guessed ──────────────────────────────────────
check("five rules are required", REQUIRED_RULES.join() === "layout,referenceStyle,abstractMaxWords,aiDeclaration,aiPlacement", REQUIRED_RULES);
check("a new journal is missing all five", missingRules({}).length === 5);
check("an unconfirmed rule still counts as missing", missingRules(rulesOf({ layout: "IEEE" }, false)).length === 5);
check("confirming removes it", missingRules(rulesOf({ layout: "IEEE" })).length === 4);
check("a limit is a whole number in range", cleanRuleValue("abstractMaxWords", "250") === 250 && cleanRuleValue("abstractMaxWords", "about 250") === null && cleanRuleValue("abstractMaxWords", 5) === null && cleanRuleValue("abstractMaxWords", "") === null);
check("a choice must be one of the choices", cleanRuleValue("layout", "IEEE") === "IEEE" && cleanRuleValue("layout", "THREE") === null);
check("a list is split and de-duplicated", JSON.stringify(cleanRuleValue("declarations", "Funding, Funding; Ethics approval")) === '["Funding","Ethics approval"]');
check("an unknown key is dropped", Object.keys(readRules({ nonsense: { value: 1 }, layout: { value: "IEEE", confirmed: true } })).join() === "layout");
check("confirmed must be exactly true", readRules({ layout: { value: "IEEE", confirmed: "yes" } }).layout?.confirmed === false);
check("limits that contradict are refused", ruleConflicts(rulesOf({ abstractMinWords: 300, abstractMaxWords: 250 })).length === 1 && ruleConflicts(rulesOf({ abstractMinWords: 150, abstractMaxWords: 250 })).length === 0);

// ── Reading a guide ──────────────────────────────────────────────────────────
const GUIDE = "Instructions.\nThe abstract should not\nexceed 250 words. Submit between three and five keywords.\nAuthors must disclose the use of “generative AI” tools.";
const read = acceptProposals(
  {
    rules: [
      { key: "abstractMaxWords", value: "250", quote: "The abstract should not exceed 250 words." },
      { key: "keywordsMax", value: 5, quote: "between three and five keywords" },
      { key: "aiDeclaration", value: "Disclose generative AI tools.", quote: 'Authors must disclose the use of "generative AI" tools.' },
      { key: "referenceStyle", value: "IEEE", quote: "References follow the IEEE style." },
      { key: "titleMaxWords", value: "20", quote: "" },
      { key: "made_up", value: "x", quote: "Instructions." },
    ],
  },
  GUIDE,
);
check("a rule whose line is in the guide is kept, across a line break", read.rules.abstractMaxWords?.value === 250);
check("curly and straight quotes are the same line", Boolean(read.rules.aiDeclaration));
check("a rule whose line is not in the guide is dropped and named", !read.rules.referenceStyle && read.dropped.includes("References"));
check("a rule with no line is dropped", !read.rules.titleMaxWords);
check("nothing read is ever confirmed", Object.values(read.rules).every((r) => r!.confirmed === false));
check("a reply of the wrong shape gives nothing", Object.keys(acceptProposals("no", GUIDE).rules).length === 0 && Object.keys(acceptProposals({ rules: [null, 4] }, GUIDE).rules).length === 0);
const merged = mergeProposals(rulesOf({ abstractMaxWords: 200 }), read.rules);
check("a newer guide never undoes a confirmation", merged.abstractMaxWords?.value === 200 && merged.abstractMaxWords.confirmed && merged.keywordsMax?.value === 5);
check("the prompt forbids filling a gap, and names every rule", /never fill a gap/.test(guidePrompt()) && JOURNAL_RULES.every((r) => guidePrompt().includes(`- ${r.key}:`)));

// ── Limits ───────────────────────────────────────────────────────────────────
const house = limitsFor(null);
check("with no journal the house limits stand", house.abstract.min === 200 && house.abstract.max === 270 && house.keywords.max === 8 && house.words.max === 6000);
check("the general manuscript keeps them too", JSON.stringify(limitsFor(GENERAL_MANUSCRIPT)) === JSON.stringify(house));
const J = journal({ layout: "SINGLE", referenceStyle: "VANCOUVER", abstractMaxWords: 250, abstractMinWords: 150, aiDeclaration: "Before the references", aiPlacement: "REFERENCES", abstractHeadings: ["Purpose", "Methods", "Results", "Conclusion"], keywordsMin: 3, keywordsMax: 5, titleMaxWords: 12, highlightsMin: 3, highlightsMax: 5, highlightMaxChars: 85, maxWords: 5000, maxPages: 14, declarations: ["Funding", "Competing interests"] });
const L = limitsFor(J);
check("the journal's limits replace them", L.abstract.max === 250 && L.abstract.hardMax === 250 && L.abstract.hardMin === 150 && L.keywords.max === 5 && L.words.max === 5000);
check("an unconfirmed limit is not used", limitsFor({ ...J, rules: rulesOf({ abstractMaxWords: 100 }, false) }).abstract.max === 270);
check("a short limit alone gives a range below it", (() => { const a = limitsFor(journal({ abstractMaxWords: 150 })).abstract; return a.max === 150 && a.min < 150 && a.hardMin < a.min; })());

// ── Simulated data ───────────────────────────────────────────────────────────
for (const t of ["seven of the eight measurements were simulated from group statistics", "a synthetic dataset of 35 records", "The data were simulated.", "35 modelled mice", "values were computer generated", "simulated biomarker measurements"]) check(`says simulated: ${t}`, saysSimulated(t));
for (const t of ["the tail suspension, forced swim and five marker values used as model inputs and outcome components were simulated for each mouse", "no measurable value beyond group membership in this simulated-data setting"]) check(`says simulated (EC-00069): ${t.slice(0, 40)}`, saysSimulated(t));
for (const t of ["the data were collected, and the circuit was simulated in Proteus", "patients attended the clinic. The network was simulated in NS-3"]) check(`does not say simulated across clauses: ${t.slice(0, 40)}`, !saysSimulated(t));
check("a paper may say it in its own words (EC-00069)", admitsSimulated("the five markers were available only as group statistics and were simulated for each mouse") && admitsSimulated("a synthetic cohort") && !admitsSimulated("tuned by simulated annealing on a virtual machine") && !admitsSimulated("data were collected from 35 patients"));
for (const t of ["the circuit was simulated in Proteus", "simulation software", "synthetic rubber was tested", "data were collected from 35 patients", "a simulated annealing search"]) check(`does not: ${t}`, !saysSimulated(t));

// ── The plan and the paper ───────────────────────────────────────────────────
const SOURCE = "The data were simulated for 35 mice. The accuracy was 82.9% against 85.7% for the group rule.\nREFERENCES\nPozar, D. M. (2012). Microwave engineering. Wiley.";
const structured = `Purpose: ${words(40, "aim")} Methods: The data were simulated for 35 mice. ${words(50, "met")} Results: ${words(50, "res")} Conclusion: ${words(30, "con")}`;
const sections = ["INTRODUCTION", "LITERATURE REVIEW", "METHODOLOGY", "RESULTS AND DISCUSSION", "CONCLUSION"];
const REFS = [
  { authors: "Pozar, D. M.", year: 2012, title: "Microwave engineering", venue: "Wiley", doi: null },
  { authors: "Okafor, C.; Musa, A.; Eze, B.", year: 2020, title: "Mobile money adoption among Lagos traders", venue: "Journal of African Business, 7(1), 56-60", doi: "10.1000/xyz" },
];
const raw = { focus: "One question", title: "A short title for the paper", authors: ["Ada Obi"], affiliation: ["Dept", "University"], correspondingEmail: null, abstract: structured, keywords: ["one", "two", "three", "four"], highlights: ["First finding of the study", "Second finding of the study", "Third finding of the study"], sections: sections.map((title) => ({ title, covers: "what it covers", words: 800 })), figures: [], references: REFS, notes: [] };
const planOf = (over: Record<string, unknown> = {}, j: PaperJournal | null = J) => validatePaperPlan({ ...raw, ...over }, { sections, sourceText: SOURCE, journal: j });
const ok = planOf();
check("a plan inside every limit is accepted", ok.problems.length === 0 && ok.soft.length === 0, [...ok.problems, ...ok.soft]);
const faults = (over: Record<string, unknown>) => { const p = planOf(over); return [...p.problems, ...p.soft].join(" "); };
check("a long title is refused, naming the journal", /The Test Journal allows 12/.test(faults({ title: words(13, "t") })));
check("a long abstract is refused", /The abstract is/.test(faults({ abstract: `${structured} ${words(120)}` })));
check("an abstract without its labels is refused", /must carry these labels/.test(faults({ abstract: `The data were simulated for 35 mice. ${words(180)}` })));
check("an abstract silent on simulated data is refused", /must say so plainly/.test(faults({ abstract: structured.replace("The data were simulated for 35 mice.", "") })));
check("a long highlight is refused", /the most is 85/.test(faults({ highlights: ["a", "b", "x".repeat(86)] })));
check("too few highlights is refused", /2 highlights/.test(faults({ highlights: ["a finding", "b finding"] })));
check("with no journal, highlights are not kept and the old limits stand", (() => { const p = planOf({}, null); return (p.plan.highlights ?? []).length === 0 && !/labels|simulated/.test([...p.problems, ...p.soft].join(" ")); })());

const body = [
  "[H2] INTRODUCTION",
  `Microwave links need compact antennas (Pozar, 2012). Okafor et al. (2020) report the same (Okafor et al., 2020; Pozar, 2012). ${words(700, "intro")}`,
  "",
  "[H2] LITERATURE REVIEW",
  "[H3] Earlier Work",
  words(700, "review"),
  "",
  "[H2] METHODOLOGY",
  `The data were simulated for 35 mice, as Eq. (1) sets out. The values are in Table 1. ${words(700, "method")}`,
  "",
  "[EQ] W = c / (2 f √((εr + 1) / 2)) | 1 [/EQ]",
  "",
  "Table 1: Accuracy of Each Rule",
  "| Rule | Accuracy (%) | Source |",
  "|---|---|---|",
  "| Model | 82.9 | (Okafor et al., 2020) |",
  "| Group | 85.7 | (Pozar, 2012) |",
  "",
  "[H2] RESULTS AND DISCUSSION",
  words(700, "results"),
  "",
  "[H2] CONCLUSION",
  words(300, "concl"),
].join("\n");
const judged = (over: Partial<PaperPlan> = {}, text = body, j: PaperJournal | null = J) => { const list = checkPaper({ plan: { ...ok.plan, ...over }, body: text, sourceText: SOURCE, journal: j }); return (id: string) => list.find((c) => c.id === id)?.status; };
const good = judged();
for (const id of ["PQ3", "PQ4", "JT", "JA", "JH", "SIM", "PQ12"]) check(`${id} passes`, good(id) === "PASS", good(id));
check("the page limit is left to a person", good("JP") === "WARN");
check("a statement still to fill in is a blank", good("BLANKS") === "WARN");
check("each limit fails when broken", judged({ title: words(13, "t") })("JT") === "FAIL" && judged({ highlights: [] })("JH") === "FAIL" && judged({ abstract: words(300) })("PQ3") === "FAIL" && judged({ keywords: ["a", "b", "c", "d", "e", "f"] })("PQ4") === "FAIL");
// A limit in characters (Periodica Polytechnica's Word template, 18 Dec: "no longer than 1500 characters").
const JC = journal({ ...Object.fromEntries(Object.entries(J.rules).filter(([k]) => !k.startsWith("abstractM")).map(([k, r]) => [k, r!.value])), abstractMaxChars: 1500 });
const LC = limitsFor(JC);
check("characters alone give a word aim under them", LC.abstract.maxChars === 1500 && LC.abstract.max === 200 && LC.abstract.min < 200);
check("characters stand in for the words in the rules a paper needs", !missingRules(JC.rules).includes("Abstract, most words"));
check("an abstract over the characters fails, under them passes", judged({ abstract: `${"characters ".repeat(150)}`.trim() }, body, JC)("PQ3") === "FAIL" && judged({ abstract: words(170) }, body, JC)("PQ3") === "PASS", [judged({ abstract: words(170) }, body, JC)("PQ3"), words(170).length]);
check("the notes give the limit in characters", /never more than 1,500 characters/.test(journalNotes(JC, LC, false) ?? ""));
check("a quoted limit in characters is read as one", acceptProposals({ rules: [{ key: "abstractMaxChars", value: "1500", quote: "The abstract should be concise and no longer than 1500 characters." }] }, "The abstract should be concise and no longer than 1500 characters.").rules.abstractMaxChars?.value === 1500);
check("the prompt keeps characters as characters", /Never turn characters into words/.test(guidePrompt()));
check("a paper silent on simulated data fails", judged({}, body.replace("The data were simulated for 35 mice, as", "As"))("SIM") === "FAIL");
check("too many words fails for a journal with a limit", judged({}, `${body}\n\n${words(3000)}`)("PQ12") === "FAIL");
check("an older paper gets none of the new checks", (() => { const o = judged({}, body, null); return !o("SIM") && !o("JT") && !o("JA") && !o("JH") && !o("JP"); })());

// ── A journal's own main sections (NIJOTECH, 18 Dec 2026) ───────────────────
const NIJO_LIST = ["Title", "Authors' names, affiliations and contact details", "Abstract", "Keywords (placed immediately under the Abstract)", "Introduction", "Methodology", "Results and Discussion", "Conclusion", "References"];
const FOUR = ["INTRODUCTION", "METHODOLOGY", "RESULTS AND DISCUSSION", "CONCLUSION"];
const JS: PaperJournal = { ...J, rules: { ...J.rules, ...rulesOf({ sections: NIJO_LIST, sectionNotes: "No separate literature review section; the objectives at the end of the Introduction." }) } };
check("the guide's list keeps only the body sections, in capitals", JSON.stringify(journalSections(JS)) === JSON.stringify(FOUR), journalSections(JS));
check("an unconfirmed list is not used", journalSections({ ...J, rules: { ...J.rules, ...rulesOf({ sections: NIJO_LIST }, false) } }) === null);
check("two sections, or one that does not open with the introduction, is not used", journalSections(journal({ sections: ["Introduction", "Conclusion"] })) === null && journalSections(journal({ sections: ["Methods", "Results", "Discussion", "Conclusion"] })) === null);
check("a journal's sections replace the discipline's", paperSectionsFor("ENGINEERING", JS).join("|") === FOUR.join("|") && paperSectionsFor("ENGINEERING", J).length === 5);
const planFour = (titles: string[]) => validatePaperPlan({ ...raw, sections: titles.map((title) => ({ title, covers: "what it covers", words: 1000 })) }, { sections: FOUR, sourceText: SOURCE, journal: JS });
check("a plan in the journal's four sections is accepted", planFour(FOUR).problems.length === 0, planFour(FOUR).problems);
check("a fifth section is refused", /needs exactly 4/.test(planFour([...FOUR.slice(0, 3), "DISCUSSION", "CONCLUSION"]).problems.join(" ")));
check("a renamed section is refused, naming the journal", /must be titled "METHODOLOGY", as The Test Journal sets it/.test(planFour(["INTRODUCTION", "DESIGN METHODOLOGY", "RESULTS AND DISCUSSION", "CONCLUSION"]).problems.join(" ")));
const corr = PAPER_TEXT.corrections({ sections: FOUR, technical: true, journal: JS.name });
check("Claude is told the four titles and why", /The 4 major sections, in this order, with these titles: INTRODUCTION, METHODOLOGY, RESULTS AND DISCUSSION, CONCLUSION/.test(corr) && /because The Test Journal sets them/.test(corr) && /Never add another major section/.test(corr));
check("the plan instruction counts the journal's sections", /across the 4 major sections/.test(PAPER_TEXT.planInstruction({ focus: null, previous: [], target: 4000, limits: L, sections: 4 })));
check("the notes carry what the guide says about the sections", /No separate literature review section/.test(journalNotes(JS, L, false) ?? ""));
const four = planFour(FOUR).plan;
const bodyFour = body.replace("[H2] LITERATURE REVIEW\n", "");
const pq5 = (b: string) => checkPaper({ plan: four, body: b, sourceText: SOURCE, journal: JS }).find((c) => c.id === "PQ5");
check("PQ5 passes a paper in the journal's four sections", pq5(bodyFour)?.status === "PASS", pq5(bodyFour));
check("PQ5 fails one that kept a fifth", pq5(body)?.status === "FAIL");
check("the reader knows the two new rules", JOURNAL_RULES.some((r) => r.key === "sections") && /- sections:/.test(guidePrompt()) && /- sectionNotes:/.test(guidePrompt()));

// ── What Claude is told ──────────────────────────────────────────────────────
const notes = journalNotes(J, L, true) ?? "";
check("the notes carry the limits, the labels and the simulated-data rule", /150 to 250 words/.test(notes) && /Purpose: Methods: Results: Conclusion:/.test(notes) && /Never call simulated data collected/.test(notes) && /at most 85 characters/.test(notes));
check("the notes forbid a stronger claim than the report's", /Never make a claim stronger/.test(notes) && /a simpler rule beats/.test(notes));
check("a general manuscript still gets the honesty rules", /If any of the data/.test(journalNotes(GENERAL_MANUSCRIPT, house, false) ?? "") && !/The paper is for/.test(journalNotes(GENERAL_MANUSCRIPT, house, false) ?? ""));
check("the plan instruction uses the journal's limits", /150-250 words and 3-5 keywords/.test(PAPER_TEXT.planInstruction({ focus: null, previous: [], target: 4000, limits: L })));

// ── Release ──────────────────────────────────────────────────────────────────
const approval = { author: "Ada Obi", how: "WhatsApp", at: "2027-01-10T10:00:00Z", recordedById: "u", recordedBy: "COO" };
const file = `${structured} The data were simulated. ${AI_DECLARATION.heading}: ${AI_DECLARATION.text}`;
const base = { paper: 1, journal: J, approval, sourceSimulated: true, fileText: file };
check("a complete paper is released", paperReleaseProblems(base).length === 0, paperReleaseProblems(base));
check("no approval stops it", /not approved paper 1/.test(paperReleaseProblems({ ...base, approval: null }).join()));
check("a removed AI declaration stops it", /AI tool was used is missing/.test(paperReleaseProblems({ ...base, fileText: "The data were simulated." }).join()));
check("a removed simulated-data statement stops it", /data were simulated/.test(paperReleaseProblems({ ...base, fileText: `${AI_DECLARATION.heading} ${AI_DECLARATION.text}` }).join()));
check("unconfirmed rules stop it", /rules to confirm/.test(paperReleaseProblems({ ...base, journal: { ...J, rules: {} } }).join()));
check("a PDF cannot be checked, so it stops", /Word file/.test(paperReleaseProblems({ ...base, fileText: null }).join()));
check("a general manuscript needs the approval and the declaration, not journal rules", paperReleaseProblems({ ...base, journal: GENERAL_MANUSCRIPT }).length === 0 && paperReleaseProblems({ ...base, journal: GENERAL_MANUSCRIPT, approval: null }).length === 1);
check("a paper from before this is untouched (EC-00035)", paperReleaseProblems({ ...base, journal: null, approval: null, fileText: null }).length === 0);
check("the declaration is recognised", hasAiDeclaration(`${AI_DECLARATION.heading} ${AI_DECLARATION.text}`) && !hasAiDeclaration("We studied artificial intelligence in medicine."));
check("a frozen journal reads back the same", JSON.stringify(readPaperJournal(JSON.parse(JSON.stringify(J)))?.rules) === JSON.stringify(readRules(J.rules)) && Object.keys(readRules(J.rules)).length === Object.keys(J.rules).length && readPaperJournal(null) === null);
check("statements: what the journal asks for, then the AI declaration", paperStatements(J).map((s) => s.heading).join("|") === `Funding|Competing interests|${AI_DECLARATION.heading}` && paperStatements(null).length === 0);
const LONG = "x".repeat(40) + " words that make a full paragraph under a heading, so it is read as a section and not a table cell.";
const M = AI_DECLARATIONS.METHODS.text;
check("in the Methods: accepted there, refused after the results, whatever the numbering", aiDeclarationInPlace(`III. DESIGN METHODOLOGY\n${LONG}\n${M}\nIV. RESULTS AND DISCUSSION\n${LONG}`, "METHODS") && !aiDeclarationInPlace(`3. Materials and methods\n${LONG}\n4. Results\n${LONG}\n${M}\nReferences`, "METHODS"));
check("a table cell reading Results does not end the Methods", aiDeclarationInPlace(`3. Methodology\n${LONG}\nResults\n12\n14\n${M}\n4. Results\n${LONG}`, "METHODS"));
check("a paper with no Methods section may carry it anywhere", aiDeclarationInPlace(`1. Introduction\n${LONG}\n${M}`, "METHODS"));
check("acknowledgments: under the heading or run in", aiDeclarationInPlace(`ACKNOWLEDGMENTS\n${M}`, "ACKNOWLEDGMENTS") && aiDeclarationInPlace(`Acknowledgment: ${M}`, "ACKNOWLEDGMENTS") && !aiDeclarationInPlace(`Funding: none\n${LONG}\n${LONG}\n${M}`, "ACKNOWLEDGMENTS"));
check("in the wrong place stops the release and says where", /wrong place.*in the acknowledgments/.test(paperReleaseProblems({ ...base, journal: { ...J, rules: { ...J.rules, ...rulesOf({ aiPlacement: "ACKNOWLEDGMENTS" }) } } }).join()));
check("Claude is told not to write the statement itself", /do not write one/.test(notes));
check("the structured abstract splits into its parts", abstractParts(structured, ["Purpose", "Methods", "Results", "Conclusion"])?.length === 4 && abstractParts("Results: x Purpose: y", ["Purpose", "Results"]) === null);

// ── Citation styles ──────────────────────────────────────────────────────────
const refs = REFS.map((r) => ({ title: r.title, proposedTitle: "", authors: r.authors, year: r.year, journal: r.venue, doi: r.doi }));
const n = numberCitations(refs);
check("numbered in the order they appear", n.cite("First (Okafor et al., 2020), then (Pozar, 2012).") === "First [1], then [2].");
check("several in one bracket", n.cite("Both (Pozar, 2012; Okafor et al., 2020).") === "Both [2], [1].");
check("a name in the sentence keeps its name", n.cite("Okafor et al. (2020) and Pozar (2012) agree.") === "Okafor et al. [1] and Pozar [2] agree.", n.cite("Okafor et al. (2020) and Pozar (2012) agree."));
check("a page is kept", n.cite("As said (Pozar, 2012, p. 14).") === "As said [2, p. 14].", n.cite("As said (Pozar, 2012, p. 14)."));
check("a work not on the list is left as written", n.cite("See (Smith, 2019).") === "See (Smith, 2019).");
check("one unknown in a group leaves the whole group", n.cite("See (Pozar, 2012; Smith, 2019).") === "See (Pozar, 2012; Smith, 2019).");
check("a bracket that is no citation is untouched", n.cite("The survey (in 2020) and Eq. (1) stand.") === "The survey (in 2020) and Eq. (1) stand.");
check("an ambiguous citation is never guessed", (() => { const two = numberCitations([refs[0], { ...refs[0], title: "Another book" }]); return two.cite("See (Pozar, 2012).") === "See (Pozar, 2012)." && two.order().length === 0; })());
check("the order holds each work once", n.order().length === 2 && n.order()[0].year === 2020);
check("APA joins two names with & inside brackets only", apaCitations("As (Musa and Eze, 2020) and Musa & Eze (2020) say.") === "As (Musa & Eze, 2020) and Musa and Eze (2020) say.", apaCitations("As (Musa and Eze, 2020) and Musa & Eze (2020) say."));
const line = (s: { text: string }[]) => s.map((x) => x.text).join("");
check("IEEE entry", line(ieeeReference(refs[1])) === 'C. Okafor, A. Musa, and B. Eze, "Mobile money adoption among Lagos traders," Journal of African Business, vol. 7, no. 1, pp. 56-60, 2020, doi: 10.1000/xyz.', line(ieeeReference(refs[1])));
check("numbered entry", line(vancouverReference(refs[1])) === "Okafor C, Musa A, Eze B. Mobile money adoption among Lagos traders. Journal of African Business. 2020;7(1):56-60. https://doi.org/10.1000/xyz", line(vancouverReference(refs[1])));
check("APA entry", line(apaReference(refs[1])) === "Okafor, C., Musa, A., & Eze, B. (2020). Mobile money adoption among Lagos traders. Journal of African Business, 7(1), 56-60. https://doi.org/10.1000/xyz", line(apaReference(refs[1])));
check("a venue that cannot be read is kept as written", readVenue("Proceedings of a Conference, pp. 3-9")?.rest === ", pp. 3-9" && readVenue(null) === null);

// ── Starters ─────────────────────────────────────────────────────────────────
check("no starter rule is confirmed for anyone", JOURNAL_STARTERS.every((j) => missingRules(rulesOf(j.rules, false)).length === 5));
check("every starter value fits its rule", JOURNAL_STARTERS.every((j) => Object.entries(j.rules).every(([k, v]) => cleanRuleValue(k, v) !== null)), JOURNAL_STARTERS.filter((j) => Object.entries(j.rules).some(([k, v]) => cleanRuleValue(k, v) === null)).map((j) => j.name));

// ── One paper per layout, built and judged ───────────────────────────────────
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;

// ─── HQ's checker (18 Dec 2026): Opus 5.5 confirms the rules; only what it cannot prove is left ───
{
  const guide = "Abstracts must not exceed 250 words. References follow the IEEE style. Manuscripts may be up to 20 pages. Keywords: three to five. Use of AI tools must be declared in the Acknowledgements.";
  const start: JournalRules = {
    abstractMaxWords: { value: 300, quote: "Abstracts must not exceed 250 words.", confirmed: false },
    referenceStyle: { value: "IEEE", quote: "References follow the IEEE style.", confirmed: false },
    maxPages: { value: 14, quote: null, confirmed: true },
    keywordsMax: { value: 5, quote: "Keywords: three to five.", confirmed: false },
    keywordsMin: { value: 3, quote: "Keywords: three to five.", confirmed: false },
    titleMaxWords: { value: 20, quote: "a line that is not there at all", confirmed: false },
  };
  const out = applyVerdicts(start, {
    verdicts: [
      { key: "abstractMaxWords", verdict: "CORRECT", value: "250", quote: "Abstracts must not exceed 250 words.", reason: "The guide says 250, not 300." },
      { key: "referenceStyle", verdict: "CONFIRM", value: "IEEE", quote: "References follow the IEEE style.", reason: "Stated." },
      { key: "maxPages", verdict: "CORRECT", value: "20", quote: "Manuscripts may be up to 20 pages.", reason: "20 pages." },
      { key: "keywordsMax", verdict: "CONFIRM", value: "5", quote: "Keywords: three to six.", reason: "invented quote" },
      { key: "keywordsMin", verdict: "CONFLICT", value: "", quote: "", reason: "Page 1 says three, page 4 says four." },
      { key: "titleMaxWords", verdict: "NOT_STATED", value: "", quote: "", reason: "" },
      { key: "aiPlacement", verdict: "CORRECT", value: "ACKNOWLEDGMENTS", quote: "Use of AI tools must be declared in the Acknowledgements.", reason: "Missed by the reader." },
      { key: "referenceStyle", verdict: "CORRECT", value: "APA", quote: "References follow the IEEE style.", reason: "a second verdict for the same rule is ignored" },
      { key: "notARule", verdict: "CONFIRM", value: "1", quote: "x", reason: "" },
    ],
  }, guide);
  check("checker: a wrong value is corrected from the guide and confirmed by HQ", out.rules.abstractMaxWords?.value === 250 && out.rules.abstractMaxWords.confirmed && out.rules.abstractMaxWords.by === "HQ" && out.corrected.includes("Abstract, most words"));
  check("checker: a value it can prove is confirmed by HQ", out.rules.referenceStyle?.value === "IEEE" && out.rules.referenceStyle.confirmed && out.rules.referenceStyle.by === "HQ");
  check("checker: a second verdict for one rule is ignored", out.rules.referenceStyle?.value === "IEEE");
  check("checker: a rule a person confirmed is never changed", out.rules.maxPages?.value === 14 && out.rules.maxPages.by === undefined);
  check("checker: an invented quote is not stored; the same value stands on the reader's real line", out.rules.keywordsMax?.confirmed === true && out.rules.keywordsMax.quote === "Keywords: three to five.");
  check("checker: a conflict in the guide goes to a person with the reason", !out.rules.keywordsMin?.confirmed && /page 4/.test(out.rules.keywordsMin?.check ?? "") && out.forPerson.some((p) => /page 4/.test(p.reason)));
  check("checker: a rule the guide does not state is withdrawn", !out.rules.titleMaxWords);
  check("checker: a rule the reader missed is added when its line is in the guide", out.rules.aiPlacement?.value === "ACKNOWLEDGMENTS" && out.rules.aiPlacement.by === "HQ" && out.confirmed.includes("Where the AI statement goes"));
  check("checker: an unknown key is ignored", !("notARule" in out.rules));
  check("checker: what it applies still reads back", Object.entries(out.rules).every(([k, r]) => JSON.stringify(readRules(JSON.parse(JSON.stringify(out.rules)))[k as JournalRuleKey]) === JSON.stringify(r)));

  // The reader's line is in the guide but the checker says the guide is silent: a person decides.
  const split = applyVerdicts({ keywordsMax: { value: 5, quote: "Keywords: three to five.", confirmed: false } }, { verdicts: [{ key: "keywordsMax", verdict: "NOT_STATED", value: "", quote: "", reason: "" }] }, guide);
  check("checker: when the two readers disagree, a person decides", split.rules.keywordsMax?.value === 5 && !split.rules.keywordsMax.confirmed && split.forPerson.length === 1);
  // A typed rule (no quote) is a person's word.
  const typed = applyVerdicts({ fees: { value: "None", quote: null, confirmed: false } }, { verdicts: [{ key: "fees", verdict: "NOT_STATED", value: "", quote: "", reason: "" }] }, guide);
  check("checker: a typed rule the guide is silent on is kept", typed.rules.fees?.value === "None");
  check("checker: a typed rule still open is listed for a person", typed.forPerson.some((p) => p.label === "Fees" && /Typed by a person/.test(p.reason)));
  const typedFixed = applyVerdicts({ abstractMaxWords: { value: 300, quote: null, confirmed: false } }, { verdicts: [{ key: "abstractMaxWords", verdict: "CORRECT", value: "250", quote: "Abstracts must not exceed 250 words.", reason: "250." }] }, guide);
  check("checker: a typed rule never confirmed is corrected from the guide", typedFixed.rules.abstractMaxWords?.value === 250 && typedFixed.rules.abstractMaxWords.by === "HQ");
  const typedOk = applyVerdicts({ referenceStyle: { value: "IEEE", quote: null, confirmed: false } }, { verdicts: [{ key: "referenceStyle", verdict: "CONFIRM", value: "IEEE", quote: "References follow the IEEE style.", reason: "" }] }, guide);
  check("checker: a typed rule the guide states is confirmed with its line", typedOk.rules.referenceStyle?.confirmed === true && typedOk.rules.referenceStyle.quote === "References follow the IEEE style.");
  const typedSure = applyVerdicts({ referenceStyle: { value: "IEEE", quote: null, confirmed: true } }, { verdicts: [{ key: "referenceStyle", verdict: "CORRECT", value: "APA", quote: "References follow the IEEE style.", reason: "" }] }, guide);
  check("checker: a typed rule a person confirmed is never changed", typedSure.rules.referenceStyle?.value === "IEEE" && typedSure.rules.referenceStyle.by === undefined);
  // HQ never confirms two limits that contradict each other.
  const bad = applyVerdicts({}, { verdicts: [
    { key: "keywordsMin", verdict: "CORRECT", value: "6", quote: "Keywords: three to five.", reason: "" },
    { key: "keywordsMax", verdict: "CORRECT", value: "5", quote: "Keywords: three to five.", reason: "" },
  ] }, guide);
  check("checker: contradicting limits go back to a person", !bad.rules.keywordsMin?.confirmed && !bad.rules.keywordsMax?.confirmed && bad.forPerson.length === 2);
  check("checker: nothing at all from a broken reply", Object.keys(applyVerdicts(start, "nonsense", guide).rules).length === Object.keys(start).length);
  check("checker: the prompt forbids filling a rule from memory", /Never fill it from what you know/.test(verifyPrompt()) && verifyPrompt().includes("abstractMaxChars"));
  check("checker: it is told which rules a person confirmed", proposalsForCheck(start).includes("maxPages: 14 | typed by a person | CONFIRMED BY A PERSON"));
}

// ─── Every guide file is kept, so a rule from an earlier file can still be checked ───
{
  const one = addGuideFile(null, null, "Policies.pdf", "Policy text");
  const two = addGuideFile(one, "Policies.pdf", "Submissions.pdf", "Submission text");
  const again = addGuideFile(two, "Submissions.pdf", "Policies.pdf", "Newer policy text");
  check("guide files: each file is kept", guideFiles(two).map((f) => f.name).join("|") === "Policies.pdf|Submissions.pdf");
  check("guide files: a file of the same name is replaced, newest last", guideFiles(again).map((f) => `${f.name}:${f.text}`).join("|") === "Submissions.pdf:Submission text|Policies.pdf:Newer policy text");
  check("guide files: text stored before 18 Dec is one file", guideFiles("old guide text", "Old.pdf")[0]?.name === "Old.pdf" && guideFiles("old guide text", "Old.pdf").length === 1);
  const big = addGuideFile(addGuideFile(null, null, "a.pdf", "x".repeat(150_000)), "a.pdf", "b.pdf", "y".repeat(150_000));
  check("guide files: past the limit the oldest goes first", guideFiles(big).map((f) => f.name).join("|") === "b.pdf");
}

// ─── Scopus, looked up by HQ ───
{
  const today = new Date("2026-12-18T12:00:00Z");
  const sj = "https://www.scimagojr.com/journalsearch.php?q=21100";
  check("scopus: SCImago, Scopus and Elsevier pages are evidence", isScopusEvidence(sj) && isScopusEvidence("https://www.scopus.com/sourceid/21100") && isScopusEvidence("https://www.elsevier.com/products/scopus/content"));
  check("scopus: the journal's own site is not evidence", !isScopusEvidence("https://www.nijotech.com/index.php/nijotech/about") && !isScopusEvidence("https://scopus.com.fake-index.org/x"));
  const listed = judgeScopus({ status: "LISTED", evidenceUrl: sj, evidence: "Coverage 2015-2025.", issn: "0331-8443", coverageTo: "2025" }, [sj], today);
  check("scopus: listed with a SCImago page the search returned", listed.status === "LISTED" && listed.issn === "0331-8443" && listed.coverageTo === 2025);
  check("scopus: a page the search never returned proves nothing", judgeScopus({ status: "LISTED", evidenceUrl: sj, evidence: "", issn: "", coverageTo: "" }, [], today).status === "UNSURE");
  check("scopus: the journal's own claim proves nothing", judgeScopus({ status: "LISTED", evidenceUrl: "https://www.nijotech.com/x", evidence: "Indexed in Scopus", issn: "", coverageTo: "" }, ["https://www.nijotech.com/x"], today).status === "UNSURE");
  check("scopus: coverage that stopped years ago is not listed today", judgeScopus({ status: "LISTED", evidenceUrl: sj, evidence: "Coverage 2010-2019.", issn: "", coverageTo: "2019" }, [sj], today).status === "UNSURE");
  check("scopus: a discontinued notice on a Scopus page is not listed", judgeScopus({ status: "NOT_LISTED", evidenceUrl: sj, evidence: "Discontinued in Scopus as of 2021.", issn: "", coverageTo: "2021" }, [sj], today).status === "NOT_LISTED");
  check("scopus: nothing recorded is unsure", judgeScopus(null, [], today).status === "UNSURE");
}

void (async () => {
  for (const [name, j] of [
    ["general", GENERAL_MANUSCRIPT],
    ["single-numbered", J],
    ["single-apa", journal({ ...Object.fromEntries(Object.entries(J.rules).map(([k, r]) => [k, r!.value])), referenceStyle: "APA_7TH" })],
    ["single-methods", journal({ ...Object.fromEntries(Object.entries(J.rules).map(([k, r]) => [k, r!.value])), aiPlacement: "METHODS" })],
    ["ieee", journal({ layout: "IEEE", referenceStyle: "IEEE", abstractMaxWords: 250, aiDeclaration: "In the acknowledgements", aiPlacement: "ACKNOWLEDGMENTS" })],
    // AJERD (18 Dec 2026): two columns, but 1. INTRODUCTION; numbered references.
    ["two-col-arabic", journal({ layout: "IEEE", headingNumbers: "ARABIC", referenceStyle: "VANCOUVER", abstractMaxWords: 300, aiDeclaration: "Disclose AI use", aiPlacement: "ACKNOWLEDGMENTS" })],
    ["single-roman", journal({ ...Object.fromEntries(Object.entries(J.rules).map(([k, r]) => [k, r!.value])), headingNumbers: "ROMAN" })],
  ] as const) {
    const numbers = (j.rules.headingNumbers?.value as "ARABIC" | "ROMAN" | undefined) ?? null;
    const style = (j.rules.referenceStyle?.value as "APA_7TH" | "IEEE" | "VANCOUVER" | undefined) ?? null;
    const layout = (j.rules.layout?.value as "SINGLE" | "IEEE" | undefined) ?? null;
    const input: AssemblyInput = {
      projectCode: "EC-JOURNAL-CHECK", title: ok.plan.title, student: { name: "Ada Obi", matric: null }, university: "University of Lagos", faculty: "", department: "Computer Science", supervisor: null, hod: null,
      submission: new Date("2026-12-15T12:00:00Z"), dedication: { type: null, details: null }, acknowledgementNote: null, mode: null, section: null, documentFormat: "PUBLICATION",
      paper: { authors: ok.plan.authors, affiliation: ok.plan.affiliation, correspondingEmail: null, abstract: structured, keywords: ok.plan.keywords, layout, headingNumbers: numbers, references: style, abstractParts: abstractParts(structured, (j.rules.abstractHeadings?.value as string[]) ?? []), statements: paperStatements(j) },
      referencingStyle: "APA_7TH", citationPlacement: "NOT_APPLICABLE", thematicTitles: { chapter3: null, chapter4: null }, chapters: [{ number: 1, text: body }], references: refs, includePrelims: false,
    };
    const profile = formatProfileFor(input);
    const { doc, report } = buildPublicationDocument(input);
    const buffer = await finalizeDocx(await Packer.toBuffer(doc), profile);
    if (out) fs.writeFileSync(path.join(out, `paper-${name}.docx`), buffer);
    const result = runFormattingChecks(await readDocxParts(buffer), { input, report, profile: profile.id, chapterScope: false });
    const failed = result.filter((c) => c.status === "FAIL").map((c) => `${c.id}: ${c.issues[0]?.message ?? ""}`);
    check(`${name}: fails no formatting rule`, failed.length === 0, failed);
    const xml = await (await JSZip.loadAsync(buffer)).file("word/document.xml")!.async("string");
    const text = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;|\u2019/g, "'");
    const columns = /<w:cols[^>]*w:num="2"/.test(xml);
    check(`${name}: columns`, columns === (layout !== "SINGLE"));
    const place = (j.rules.aiPlacement?.value as keyof typeof AI_DECLARATIONS | undefined) ?? "REFERENCES";
    const said = AI_DECLARATIONS[place];
    const at = text.indexOf(`${said.heading}: ${said.text}`);
    check(`${name}: the AI statement is printed once, before the references`, at > 0 && text.split("full responsibility").length === 2 && at < text.toUpperCase().lastIndexOf("REFERENCES"));
    check(`${name}: the release check finds it in its place`, hasAiDeclaration(text) && aiDeclarationInPlace(text, place));
    if (place === "METHODS") check(`${name}: it closes the Methods section`, at > text.search(/\n\d\. .*method/i) && at < text.search(/\n\d\. Results/i) && !aiDeclarationInPlace(text, "ACKNOWLEDGMENTS"), text.slice(at - 200, at + 400));
    else check(`${name}: not where the Methods want it`, !aiDeclarationInPlace(text, "METHODS"));
    check(`${name}: both works are listed`, report.references.listed === 2, report.references.listed);
    const arabic = numbers === "ARABIC" || (!numbers && layout === "SINGLE");
    if (layout === "SINGLE" && arabic) check(`${name}: numbered headings in sentence case`, text.includes("1. Introduction") && text.includes("2.1 Earlier work"), text.slice(0, 900));
    if (layout === "IEEE" && !arabic) check(`${name}: Roman headings in capitals`, text.includes("I. INTRODUCTION"));
    if (numbers === "ARABIC") check(`${name}: the journal's Arabic numbers over the layout's Roman`, /\n1\. INTRODUCTION/i.test(text) && text.includes("2.1 ") && !/\nI\. INTRODUCTION/i.test(text), text.slice(0, 900));
    if (numbers === "ROMAN") check(`${name}: the journal's Roman numbers over the layout's Arabic`, /\nI\. INTRODUCTION/i.test(text) && /\nA\. /.test(text) && !/\n1\. Introduction/.test(text), text.slice(0, 900));
    if (style === "IEEE" || style === "VANCOUVER") {
      check(`${name}: no author-year citation is left`, citationsIn(text.slice(0, text.toUpperCase().lastIndexOf("REFERENCES"))).length === 0, citationsIn(text.slice(0, text.toUpperCase().lastIndexOf("REFERENCES"))));
      check(`${name}: numbered through the text and the table`, text.includes("antennas [1].") && text.includes("Okafor et al. [2] report the same [2], [1]."));
      check(`${name}: listed in the order cited`, text.indexOf("Microwave engineering") < text.lastIndexOf("Mobile money adoption"));
    } else check(`${name}: author and year stay`, text.includes("2012)"));
    if (j === J) check("a structured abstract keeps its labels", text.includes("Purpose: ") && text.includes("Conclusion: "));
  }
  if (failures.length) {
    console.error(`check:journal-profile — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:journal-profile — all ${passed} checks passed`);
})();
