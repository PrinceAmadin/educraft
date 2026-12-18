/**
 * The publication arm's rules: everything about writing a journal paper from a report that does not
 * need a database, a file or Claude. `npm run check:paper` proves it.
 *
 *   PAPER_TEXT       every sentence HQ sends Claude besides the founder's template, for him to read
 *                    in one place (the template itself, `prompts/publication/`, is never edited)
 *   validatePaperPlan the plan Claude records, normalised where it can be and refused in plain
 *                    English where it cannot (the validateDataForm idiom)
 *   paperParts       the plan's five sections grouped into parts that each fit one call
 *   checkPaper       the paper's own checks (section 3.11's PQ rules): the abstract, the keywords,
 *                    the five sections, no report-dependent wording (PQ10), every number traced to
 *                    the report (PQ13), every citation on the reference list
 *
 * A paper carries the client's name into the public scholarly record, so a fabricated number is not
 * a refund matter. PQ13 is real code for that reason, not a sentence in a prompt.
 */

import { EVIDENCE_KINDS, figureRefusal, mustCarry, type PaperInsights } from "./insight-rules";
import type { SectionKey } from "@/lib/generation/department-map";
import { abstractParts, highlightLimits, journalSections, paperLimits, paperStatements, ruleList, saysSimulated, admitsSimulated, type PaperJournal, type PaperLimits } from "./journal-rules";
import { citationsIn, findPlaceholders, referencesForCitation } from "@/lib/assembly/text-rules";

// ─── Sizes ───────────────────────────────────────────────────────────────────

/** The founder's template: "approximately 200-270 words". Outside the hard band the plan goes back. */
export const ABSTRACT_BAND = { min: 200, max: 270, hardMin: 180, hardMax: 300 } as const;
export const KEYWORD_BAND = { min: 5, max: 8 } as const;
/** Five to eight dense pages at 10pt in two columns, figures and equations included. Calibrated on the founder's own published papers (3,200-3,400 words, Dec 2026). */
export const PAPER_WORDS = { min: 2800, target: 4000, max: 6000 } as const;
/** A part is one streamed call; the same ceiling as a chapter part, well inside one slice. */
export const PART_WORD_LIMIT = 2200;
/** The limits a paper is held to: the house's, with its journal's confirmed ones in their place. */
export const limitsFor = (journal: PaperJournal | null = null): PaperLimits => paperLimits(journal, { abstract: ABSTRACT_BAND, keywords: KEYWORD_BAND, words: PAPER_WORDS });
/** A paper with results carries the report's own figures; past this many it reads as a gallery. */
export const MAX_PAPER_FIGURES = 8;
/** A report with at least this many pictures has figures worth carrying, so a plan with none goes back. */
export const FIGURES_EXPECTED_FROM = 3;
/** One picture line, exactly as our Word reader writes it. */
export const IMAGE_MARKER = /^\[IMAGE:\s*[^|\]]+?\s*\|\s*\d{1,5}x\d{1,5}\s*\]$/;

// ─── Section titles per discipline ───────────────────────────────────────────

/**
 * The founder's template is an engineering paper; other disciplines keep its five-part shape with their
 * own titles. A journal that sets its own main headings (a confirmed "sections" rule) replaces them.
 */
export function paperSectionsFor(section: SectionKey | "LAW" | null, journal: PaperJournal | null = null): string[] {
  const own = journalSections(journal);
  if (own) return own;
  switch (section) {
    case "ENGINEERING":
    case "COMPUTER_SCIENCE":
      return ["INTRODUCTION", "THEORETICAL ANALYSIS", "DESIGN METHODOLOGY", "RESULTS AND DISCUSSION", "CONCLUSION"];
    case "LAW_DOCTRINAL":
    case "LAW":
      return ["INTRODUCTION", "CONCEPTUAL AND THEORETICAL FRAMEWORK", "LEGAL FRAMEWORK", "ANALYSIS AND DISCUSSION", "CONCLUSION"];
    case "HUMANITIES":
      return ["INTRODUCTION", "LITERATURE REVIEW", "THEORETICAL FRAMEWORK AND METHOD", "ANALYSIS AND DISCUSSION", "CONCLUSION"];
    default:
      return ["INTRODUCTION", "LITERATURE REVIEW", "METHODOLOGY", "RESULTS AND DISCUSSION", "CONCLUSION"];
  }
}

export function isTechnicalSection(section: SectionKey | "LAW" | null): boolean {
  return section === "ENGINEERING" || section === "COMPUTER_SCIENCE";
}

// ─── What HQ tells Claude, besides the template ──────────────────────────────

const REPLY_WITH_TEXT = "Reply with the text only: no preamble, no closing remarks, no notes to EduCraft, no code fences.";

export const PAPER_TEXT = {
  /** Appended after the founder's template. Where the two differ, these notes win. */
  corrections: (p: { sections: string[]; technical: boolean; journal?: string | null }) =>
    [
      "HOW EDUCRAFT RUNS THIS TEMPLATE",
      "These notes override the template wherever the two differ.",
      "",
      `1. You write the paper in stages, not in one reply. First you call the record_paper_plan tool with the whole plan: the focus, the title, the authors, the abstract, the keywords, the ${p.sections.length} major sections with their word targets, and the works the paper will cite. Then you are asked for the sections a part at a time. Do not produce a .docx, a download link or any delivery message, and do not describe what you are about to do.`,
      "2. EduCraft builds the Word file itself from your text: the US Letter page, the margins, the two-column layout, the fonts and sizes, the numbering of the major headings (I., II.) and sub-headings (A., B.), the numbering of equations, tables and figures, the three-line tables, the native Word equations, the title block and the reference list. Write none of that layout yourself and never number a heading.",
      `3. The ${p.sections.length} major sections, in this order, with these titles: ${p.sections.join(", ")}. Keep these exact titles; the template's own titles are replaced by these${p.journal ? ` because ${p.journal} sets them` : " for this discipline"}. Never add another major section.`,
      p.technical
        ? "4. Write formal, concise engineering prose in British English."
        : "4. Write formal academic prose suited to the discipline, in British English. Where the template speaks of design calculations, simulations or prototypes, read it as the study's own method, data and analysis: a survey, an experiment, a case study, a legal or textual analysis, whatever the report actually did.",
      "5. Cite author-date only, as the template shows: (Pozar, 2012), (Holma and Toskala, 2010), (Onwuka et al., 2018) for three or more authors, several works as (Friis, 1944; Pozar, 2012), and Pozar (2012) when the author is the subject of the sentence. Write \"and\" between two authors, never \"&\". Every work you cite must be in the plan's reference list, and every entry there must be copied from the report's own reference list: never add a work the report does not list, and never change a title, a year or an author.",
      "6. Figures: carry a figure only when its picture marker, [IMAGE: ... | WxH], appears in the report text below. Copy that marker exactly, on its own line, and put the caption on the next line. When a figure the paper needs has no marker (the report came as a PDF, or the figure was drawn in Word), write a placeholder instead and EduCraft's specialist inserts the picture.",
      "7. Never use report-dependent wording: no chapter numbers, no \"this project\", \"the project report\", \"final year project\", \"previous chapter\" or \"the student\". The paper stands on its own.",
      "8. Every number in the paper must be a number the report states, or a value you derive from the report's own numbers in a calculation you show. Never round a reported value to a different figure than the report gives, and never estimate one.",
      "9. The report's own numbering does not exist in the paper. Never write \"Eq. (3.17)\", \"Table 3.54\", \"Figure 4.2\" or \"Section 3.3\": refer only to the paper's own equations, tables and figures, numbered 1, 2, 3, and to its own sections by name. If the paper needs a result the report puts in a table, give the values in the paper's own table or text.",
    ].join("\n"),

  /** How each part is written, so the parser and the builder can read it. */
  outputFormat: [
    "OUTPUT FORMAT (EduCraft's builder reads this exactly)",
    "[H2] Title — a major section, the exact planned title, without a number.",
    "[H3] Title — a sub-section, in Title Case, without a letter.",
    "Paragraphs as plain text separated by a blank line. *Asterisks* for italics; every *et al.* in italics.",
    "Never use \"remains\" or \"remain\" as a linking verb: not \"remains one of the…\", \"remains a major…\", \"remains difficult…\", \"remains limited…\", \"remains unclear…\", nor \"continues to be a major…\". Reviewers read every one of them as machine-written. Write \"is\" or \"are\", or better, state the fact with its figure and source.",
    "Equations: [EQ] the equation in plain Unicode (n = N / (1 + N e²)) | n [/EQ], numbered 1, 2, 3 through the whole paper. In the text always write Eq. (1), or Eqs. (2) and (3), with the parentheses: never \"Equation 1\" or \"Eq. 1\". Define every symbol in the sentence after it.",
    "Tables: a line \"Table n: Caption\", then a pipe table with a header row and a |---| row, then \"Source: …\" on the next line when the data came from somewhere other than the study itself. Number tables 1, 2, 3 through the paper.",
    "A figure from the report: the [IMAGE: … | WxH] marker copied exactly on its own line, then \"Figure n: Caption (source)\" on the next line.",
    "A figure the report has no picture for: [FIG] [FIGURE PLACEHOLDER: what it shows] | Figure n: Caption (source) [/FIG]",
    "Mark the source of every table and figure: one taken from a published work carries its citation, (Pozar, 2012); one from the study's own work carries exactly one of (Field survey, YEAR) for survey data, (Author's measurement, YEAR) for measured or experimental results, or (Author's computation, YEAR) for calculated or simulated results, with the year the work was done. No other wording: anything else is read as a citation to a work that is not on the reference list.",
    "Never write \"symbol = value\" inside a sentence: say the stability factor K is 0.483, or put the equation on its own [EQ] line. A value derived from the report's own numbers is shown as a calculation on its own [EQ] line before it is used.",
    "Refer to every table and figure in the text before it appears (as Table 2, Fig. 3).",
    "No title, no abstract, no keywords and no reference list in these parts: they come from the plan.",
  ].join("\n"),

  planInstruction: (p: { focus: string | null; previous: { n: number; title: string; focus: string }[]; target: number; limits?: PaperLimits; sections?: number }) =>
    [
      "PLAN THE PAPER",
      p.focus
        ? `The publication focus EduCraft has chosen: ${p.focus}. Plan the paper around it; if the report cannot support it, use the closest focus it does support and say so in "focus".`
        : "No publication focus was given: choose the strongest technically defensible stand-alone focus the report supports, as the template says.",
      ...(p.previous.length
        ? [
            "This client already has these other papers. This paper must take a clearly different focus and a different title from each of them, so that a journal would not treat two of them as duplicate submissions:",
            ...p.previous.map((x) => `- Paper ${x.n}: "${x.title}" (focus: ${x.focus})`),
          ]
        : []),
      `Aim for about ${p.target.toLocaleString("en-GB")} words of body across the ${p.sections ?? 5} major sections (each between 200 and 2,000), an abstract of ${(p.limits ?? limitsFor()).abstract.min}-${(p.limits ?? limitsFor()).abstract.max} words and ${(p.limits ?? limitsFor()).keywords.min}-${(p.limits ?? limitsFor()).keywords.max} keywords.`,
      "List in \"references\" every work the paper will cite, each copied from the report's own reference list: authors as \"Surname, I.; Surname, I.\" (every author the report names; \"et al.\" only where the report itself stops), the year, the full title, and in \"venue\" the journal with its volume, issue and pages as the report gives them (\"Nigerian Journal of Technology, 37(1), 240-248\") or, for a book, \"4th ed. Hoboken: John Wiley and Sons\"; the DOI when the report gives one.",
      `List in "figures" the report's own figures the paper carries: usually 3 to 6 for a paper with results (schematics, block diagrams, simulated or measured responses, charts of the findings), fewer only when the report has none the paper discusses. Each picture in the report is a line [IMAGE: … | WxH] with its caption just below it: copy that marker line exactly, write the caption as the paper will print it, and give the section (1 to ${p.sections ?? 5}, its place in the plan) that shows and discusses it.`,
      "Call record_paper_plan now.",
    ].join("\n"),

  planRefused: (problems: string[]) =>
    ["Your previous plan was refused for these reasons. Call record_paper_plan again with a plan that fixes every one:", ...problems.map((x) => `- ${x}`)].join("\n"),

  partInstruction: (p: {
    part: number;
    parts: number;
    sections: { title: string; words: number; subsections: string[]; covers: string }[];
    figures?: { marker: string; caption: string }[];
    nudge: boolean;
  }) =>
    [
      `WRITE PART ${p.part} OF ${p.parts}`,
      "Write these sections now, complete, in this order:",
      ...p.sections.map(
        (s) => `- ${s.title} (about ${s.words.toLocaleString("en-GB")} words)${s.subsections.length ? `; sub-sections: ${s.subsections.join("; ")}` : ""}. Covers: ${s.covers}`,
      ),
      ...(p.figures?.length
        ? [
            "Carry these figures from the report in these sections, each as its marker line copied exactly, then the caption line on the next line, and discuss each in the text before it appears:",
            ...p.figures.map((f) => `- ${f.marker}  →  ${f.caption}`),
          ]
        : []),
      `Begin your reply with the line [H2] ${p.sections[0].title}. Stop after the last section above.`,
      ...(p.nudge ? ["Your previous reply to this instruction spent its tokens without writing the sections. Begin the text itself at once and keep any deliberation brief."] : []),
      REPLY_WITH_TEXT,
    ].join("\n"),

  /** The project facts the brief opens with. */
  brief: (p: { paper: number; papers: number; discipline: string; university: string | null; clientName: string; clientEmail: string | null; instructions: string | null }) =>
    [
      "PAPER BRIEF",
      `This is paper ${p.paper} of ${p.papers} the client ordered from this report.`,
      `Discipline: ${p.discipline}.`,
      `Take the authors and the affiliation from the report's own title page and declaration, in the order the report gives them. Only if the report names no author, the author is ${p.clientName}${p.university ? `, ${p.university}` : ""}. Use a bracketed placeholder for anything else that is missing.`,
      p.clientEmail ? `Corresponding author email, if the report gives none: ${p.clientEmail}.` : "Use [Corresponding author email] if the report gives none.",
      ...(p.instructions?.trim() ? [`The client's own note: ${p.instructions.trim()}`] : []),
    ].join("\n"),

  sourceHeading: (label: string) => `THE REPORT (the only source for the paper's facts): ${label}`,
} as const;

// ─── The plan ────────────────────────────────────────────────────────────────

export const PAPER_PLAN_TOOL = {
  name: "record_paper_plan",
  description: "Record the plan of the journal paper: focus, title block, abstract, keywords, the major sections and the works it cites.",
  input_schema: {
    type: "object",
    properties: {
      focus: { type: "string", description: "The publication focus, in one or two sentences." },
      title: { type: "string" },
      authors: { type: "array", items: { type: "string" }, description: "As the paper lists them, e.g. \"Ada Obi\"." },
      affiliation: { type: "string" },
      correspondingEmail: { type: ["string", "null"] },
      abstract: { type: "string" },
      keywords: { type: "array", items: { type: "string" } },
      highlights: { type: "array", items: { type: "string" }, description: "Only when the paper's own rules ask for highlights; otherwise an empty list." },
      sections: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            subsections: { type: "array", items: { type: "string" } },
            words: { type: "integer" },
            covers: { type: "string", description: "What the section covers and which of the report's equations, tables and figures it carries." },
          },
          required: ["title", "subsections", "words", "covers"],
        },
      },
      figures: {
        type: "array",
        items: {
          type: "object",
          properties: {
            marker: { type: "string", description: "The report's picture line, copied exactly: [IMAGE: word/media/image12.png | 553x427]" },
            caption: { type: "string", description: "The caption as the paper prints it, without the \"Figure n:\" label." },
            section: { type: "integer", description: "The section that shows and discusses it: its place in the plan, from 1." },
          },
          required: ["marker", "caption", "section"],
        },
      },
      findings: { type: "array", items: { type: "string" }, description: "The ids (F1, F2…) of HQ's ranked findings this paper carries, every MUST among them." },
      references: {
        type: "array",
        items: {
          type: "object",
          properties: {
            authors: { type: "string", description: "\"Surname, I.; Surname, I.\"" },
            year: { type: ["integer", "null"] },
            title: { type: "string" },
            venue: { type: ["string", "null"], description: "The journal, or the publisher of a book." },
            doi: { type: ["string", "null"] },
          },
          required: ["authors", "year", "title", "venue", "doi"],
        },
      },
    },
    required: ["focus", "title", "authors", "affiliation", "correspondingEmail", "abstract", "keywords", "sections", "figures", "references"],
  },
} as const;

export interface PaperSectionPlan {
  title: string;
  subsections: string[];
  words: number;
  covers: string;
}

export interface PaperFigure {
  /** The report's own picture line, exactly: the builder reads the picture back from the report by it. */
  marker: string;
  caption: string;
  /** The section's place in the plan, from 1. */
  section: number;
}

export interface PaperReference {
  authors: string;
  year: number | null;
  title: string;
  venue: string | null;
  doi: string | null;
}

export interface PaperPlan {
  focus: string;
  title: string;
  authors: string[];
  affiliation: string;
  correspondingEmail: string | null;
  abstract: string;
  keywords: string[];
  /** Only for a journal that asks for them; sent as a separate file. Absent on a paper planned before 15 Dec 2026. */
  highlights?: string[];
  sections: PaperSectionPlan[];
  figures: PaperFigure[];
  /** HQ's ranked findings the paper carries (ids F1…), from PaperRun.insights; absent before 18 Dec 2026. */
  findings?: string[];
  references: PaperReference[];
  /** What the validator changed or left out, for the COO (never sent back to Claude). */
  notes: string[];
}

export function wordsIn(text: string): number {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) ?? []).length;
}

/**
 * The model sometimes sends a list as a JSON string (seen in D3b), and sometimes as one line of
 * text, "a, b, c" (the second live paper, 2 Dec 2026: its plan was refused three times for "0
 * keywords" it had in fact sent). Every list goes through here; `split` reads plain text as a list.
 */
export function listOf(raw: unknown, split?: RegExp): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (t.startsWith("[")) {
      try {
        const parsed = JSON.parse(t);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // not JSON: read as text below
      }
    }
    return split && t ? t.split(split).map((x) => x.trim()).filter(Boolean) : [];
  }
  return [];
}

/** Keywords on one line: separated by semicolons, commas or new lines. */
const KEYWORD_SPLIT = /\s*[;,\n]\s*/;
/** Authors on one line: separated by semicolons, commas, new lines or a final "and". */
const AUTHOR_SPLIT = /\s*(?:[;,\n]|\band\b|&)\s*/;

/** What arrived for a field, in words, for a refusal that has to make sense to the model. */
function received(raw: unknown): string {
  if (raw === undefined || raw === null) return "the field was missing";
  if (Array.isArray(raw)) return `a list of ${raw.length}`;
  if (typeof raw === "string") return raw.trim() ? "text that could not be read as a list" : "an empty text";
  return `a ${typeof raw}`;
}

const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const nullableStr = (v: unknown): string | null => (str(v) ? str(v) : null);

/** Lower case, letters and digits only, single spaces: how a reference title is found in the report. */
export function normaliseForMatch(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A heading as the model may write it ("II. Theoretical analysis") reduced to the planned title's form. */
export function bareHeading(s: string): string {
  return str(s)
    .replace(/^(?:[IVX]+|\d+|[A-Z])[.)]\s+/, "")
    .replace(/[*_]/g, "")
    .trim();
}

/** "word/media/image12.png" from "[IMAGE: word/media/image12.png | 553x427]" (or a loosely typed one). */
export function pictureKey(marker: string): string | null {
  const m = /^\[?\s*IMAGE:\s*([^|\]]+?)\s*(?:\||\])/i.exec(marker.trim());
  return m ? m[1].trim() : null;
}

/**
 * Which problems send a plan back: always the hard ones; the soft ones only on the first refusal,
 * so a plan is never re-bought over a fault the specialist fixes in Word.
 */
export function blockingProblems(check: Pick<PlanCheck, "problems" | "soft">, refusalsSoFar: number): string[] {
  return [...check.problems, ...(refusalsSoFar === 0 ? check.soft : [])];
}

/** A reference is accepted only when its title is in the report: the first 60 characters, normalised. */
export function titleInSource(title: string, normalisedSource: string): boolean {
  const needle = normaliseForMatch(title).slice(0, 60).trim();
  return needle.length >= 12 && normalisedSource.includes(needle);
}

export interface PlanCheck {
  plan: PaperPlan;
  /** Why the plan goes back to Claude. Empty = accepted. */
  problems: string[];
  /**
   * Faults the specialist can put right in a minute in Word (an abstract a little long or short).
   * The plan goes back for them ONCE; after that it is accepted and PQ3 flags them. The second live
   * paper (2 Dec 2026) spent four whole re-plans, about ₦620, on a 309-word abstract.
   */
  soft: string[];
}

/**
 * The plan as recorded, normalised and checked. `sourceText` is the report as Claude read it, or
 * null when it came as a PDF (its reference list cannot be checked here, so the references are kept
 * and the COO is told).
 */
export function validatePaperPlan(raw: unknown, ctx: { sections: string[]; sourceText: string | null; journal?: PaperJournal | null; insights?: PaperInsights | null }): PlanCheck {
  const limits = limitsFor(ctx.journal);
  const A = limits.abstract;
  const K = limits.keywords;
  const W = limits.words;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  const notes: string[] = [];

  const focus = str(r.focus);
  const title = str(r.title).replace(/\.$/, "");
  if (!focus) problems.push("The plan has no publication focus.");
  if (title.length < 8 || title.length > 250) problems.push("The title must be between 8 and 250 characters.");

  if (limits.titleMaxWords && title.split(" ").length > limits.titleMaxWords) problems.push(`The title is ${title.split(" ").length} words; ${ctx.journal!.name} allows ${limits.titleMaxWords}.`);

  let authors = listOf(r.authors, AUTHOR_SPLIT).map(str).filter(Boolean);
  if (!authors.length) {
    authors = ["[Author name]"];
    notes.push("The plan named no author, so the title block carries a placeholder.");
  }
  const affiliation = str(r.affiliation) || "[Department, Institution, Country]";
  const correspondingEmail = nullableStr(r.correspondingEmail);

  const soft: string[] = [];
  const abstract = str(r.abstract);
  const abstractWords = wordsIn(abstract);
  if (!abstract) problems.push("The plan has no abstract.");
  else if (abstractWords < A.hardMin || abstractWords > A.hardMax) {
    soft.push(`The abstract is ${abstractWords} words; it must be about ${A.min}-${A.max}. Rewrite it to about ${Math.round((A.min + A.max) / 2)} words.`);
  } else if (A.maxChars && abstract.length > A.maxChars) {
    soft.push(`The abstract is ${abstract.length} characters with spaces; ${ctx.journal!.name} allows ${A.maxChars}. Shorten it to about ${Math.round(A.maxChars * 0.9)} characters.`);
  }
  const labels = ruleList(ctx.journal ?? null, "abstractHeadings");
  if (abstract && labels.length && !abstractParts(abstract, labels)) soft.push(`The abstract must carry these labels in this order, each followed by a colon and its text: ${labels.join(", ")}.`);
  if (abstract && ctx.journal && ctx.sourceText && saysSimulated(ctx.sourceText) && !admitsSimulated(abstract)) problems.push("The report says its data were simulated; the abstract must say so plainly.");

  const highlights = listOf(r.highlights, /\n+/).map((h) => str(h).replace(/^[-•*\d.)\s]+(?=\p{L})/u, "")).filter(Boolean);
  const hl = highlightLimits(ctx.journal ?? null);
  if (hl) {
    if (highlights.length < hl.min || highlights.length > hl.max) soft.push(`The plan has ${highlights.length} highlights; ${ctx.journal!.name} asks for ${hl.min}-${hl.max}.`);
    for (const h of highlights) if (h.length > hl.chars) soft.push(`This highlight is ${h.length} characters; the most is ${hl.chars}: "${h}"`);
  }

  const seen = new Set<string>();
  const keywords = listOf(r.keywords, KEYWORD_SPLIT)
    .map((k) => str(k).replace(/[.;]+$/, ""))
    .filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
  if (keywords.length < K.min || keywords.length > K.max) {
    problems.push(
      keywords.length
        ? `The plan has ${keywords.length} keywords; it needs ${K.min}-${K.max}.`
        : `No keywords could be read (the "keywords" field held ${received(r.keywords)}). Send ${K.min}-${K.max} keywords as a list of strings.`,
    );
  }

  const sections: PaperSectionPlan[] = listOf(r.sections).map((s) => {
    const x = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
    return {
      title: bareHeading(str(x.title)).toUpperCase(),
      subsections: listOf(x.subsections).map((t) => bareHeading(str(t))).filter(Boolean),
      words: Math.round(Number(x.words) || 0),
      covers: str(x.covers),
    };
  });
  const n = ctx.sections.length;
  const setByJournal = !!journalSections(ctx.journal ?? null);
  if (sections.length !== n) {
    problems.push(
      sections.length
        ? `The plan has ${sections.length} major sections; it needs exactly ${n}: ${ctx.sections.join(", ")}.`
        : `No sections could be read (the "sections" field held ${received(r.sections)}). Send the ${n} sections as a list of objects: ${ctx.sections.join(", ")}.`,
    );
  } else {
    // The founder's shape: the first is the introduction and the last the conclusion. The middle ones
    // may take a closer title, but the planned titles were given, so a different one is a note; a
    // journal's own headings are its rule, so there a different one sends the plan back.
    if (!/^INTRODUCTION\b/.test(sections[0].title)) problems.push("The first section must be INTRODUCTION.");
    if (!/^CONCLUSION/.test(sections[n - 1].title)) problems.push("The last section must be the CONCLUSION.");
    for (let i = 0; i < n; i++) {
      if (sections[i].title === ctx.sections[i]) continue;
      if (setByJournal) problems.push(`Section ${i + 1} must be titled "${ctx.sections[i]}", as ${ctx.journal!.name} sets it, not "${sections[i].title}".`);
      else notes.push(`Section ${i + 1} is titled "${sections[i].title}" rather than "${ctx.sections[i]}".`);
    }
  }
  for (const s of sections) {
    if (s.words < 150 || s.words > 2500) problems.push(`${s.title || "A section"} is planned at ${s.words} words; each section needs 150 to 2,500.`);
  }
  const total = sections.reduce((a, s) => a + s.words, 0);
  if (sections.length === n && (total < W.min || total > W.max)) {
    problems.push(`The sections add up to ${total.toLocaleString("en-GB")} words; ${ctx.journal?.id ? ctx.journal.name : "a paper of five to eight pages"} needs ${W.min.toLocaleString("en-GB")} to ${W.max.toLocaleString("en-GB")}.`);
  }

  // Every figure must be one of the report's own pictures, found by its exact marker line. One that is
  // not is left out, never kept: a figure cannot be invented any more than a number can.
  // The report's own picture lines, by their key ("word/media/image12.png"): a figure whose key is in
  // the report takes the report's exact line, so a mistyped size cannot lose a real figure.
  const byKey = new Map<string, string>();
  if (ctx.sourceText) {
    for (const line of ctx.sourceText.split(/\r?\n/)) {
      const t = line.trim();
      const k = pictureKey(t);
      if (k && IMAGE_MARKER.test(t) && !byKey.has(k)) byKey.set(k, t);
    }
  }
  const sourceLines = ctx.sourceText ? byKey : null;
  const pictures = byKey.size;
  const figures: PaperFigure[] = [];
  // HQ looked at every picture (insights): a printout or a test screen never goes in, one app screen at most.
  const labelOf = new Map((ctx.insights?.pictures ?? []).map((p) => [p.key, p]));
  let appScreens = 0;
  for (const f of listOf(r.figures)) {
    const x = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    const given = str(x.marker);
    const section = Math.round(Number(x.section));
    if (!sourceLines) continue;
    const key = pictureKey(given);
    const marker = key ? byKey.get(key) : undefined;
    if (!marker) {
      notes.push(`A figure was left out because its picture is not in the report: ${given || "(no marker)"}.`);
      continue;
    }
    if (figures.some((g) => g.marker === marker)) continue;
    const label = key ? labelOf.get(key) : undefined;
    const refusal = figureRefusal(label, appScreens);
    if (refusal) {
      notes.push(`A figure was left out because ${refusal}: ${label?.caption || marker}.`);
      continue;
    }
    if (label?.kind === "app_screen") appScreens++;
    if (figures.length >= MAX_PAPER_FIGURES) {
      notes.push(`Only the first ${MAX_PAPER_FIGURES} figures were kept.`);
      break;
    }
    figures.push({ marker, caption: str(x.caption).replace(/^(?:Fig(?:ure)?\.?\s*\d+(?:\.\d+)*[.:]?\s*)/i, "") || "[Caption]", section: section >= 1 && section <= n ? section : Math.max(1, n - 1) });
  }
  if (!sourceLines && listOf(r.figures).length) notes.push("The report came as a PDF, so its figures cannot be carried: the specialist inserts them.");
  if (sourceLines && pictures >= FIGURES_EXPECTED_FROM && !figures.length) {
    problems.push(`The report has ${pictures} pictures but the plan carries none of its figures. Choose the ones the paper shows and discusses (usually 3 to 6), copying each [IMAGE: …] line exactly.`);
  }

  // The strongest evidence must be in the paper: a plan that carries none of the report's strong charts or
  // diagrams goes back, and so does one that leaves out a finding HQ's reading marked MUST.
  const strong = (ctx.insights?.pictures ?? []).filter((p) => EVIDENCE_KINDS.has(p.kind) && p.evidence >= 4);
  if (strong.length >= 2 && !figures.some((g) => EVIDENCE_KINDS.has(labelOf.get(pictureKey(g.marker) ?? "")?.kind ?? "other"))) {
    problems.push(`The plan carries none of the report's strongest evidence pictures. Carry the results charts and diagrams the findings rest on, for example: ${strong.slice(0, 4).map((p) => p.marker).join(" ; ")}.`);
  }
  const carried = listOf(r.findings).map((x) => str(x).toUpperCase()).filter(Boolean);
  const missingFindings = mustCarry(ctx.insights ?? null).filter((f) => !carried.includes(f.id));
  if (missingFindings.length) problems.push(`The plan leaves out finding(s) HQ's reading marked MUST: ${missingFindings.map((f) => `${f.id} (${f.claim.slice(0, 120)})`).join("; ")}. Carry each and list its id in "findings".`);

  // Every reference must come from the report. One that does not is left out, never kept.
  const normalisedSource = ctx.sourceText ? normaliseForMatch(ctx.sourceText) : null;
  const references: PaperReference[] = [];
  const titles = new Set<string>();
  for (const ref of listOf(r.references)) {
    const x = (ref && typeof ref === "object" ? ref : {}) as Record<string, unknown>;
    const t = str(x.title).replace(/\.$/, "");
    if (!t) continue;
    const key = normaliseForMatch(t);
    if (titles.has(key)) continue;
    if (normalisedSource && !titleInSource(t, normalisedSource)) {
      notes.push(`Left out of the reference list because the report does not list it: "${t}".`);
      continue;
    }
    titles.add(key);
    const year = Number(x.year);
    references.push({
      authors: str(x.authors) || "[Author]",
      year: Number.isInteger(year) && year > 1500 && year < 2100 ? year : null,
      title: t,
      venue: nullableStr(x.venue),
      doi: nullableStr(x.doi)?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") ?? null,
    });
  }
  if (!references.length) problems.push("The plan cites no work from the report's reference list; a journal paper needs its references.");
  if (!normalisedSource) notes.push("The report came as a PDF, so the references could not be checked against its reference list here: check them by hand.");

  return {
    plan: { focus, title, authors, affiliation, correspondingEmail, abstract, keywords, highlights: hl ? highlights : [], sections, figures, ...(carried.length ? { findings: carried } : {}), references, notes },
    problems,
    soft,
  };
}

/** The sections grouped into parts that each fit one call: consecutive, at most PART_WORD_LIMIT words unless one section is longer. */
export function paperParts(sections: readonly PaperSectionPlan[]): number[][] {
  const parts: number[][] = [];
  let current: number[] = [];
  let words = 0;
  sections.forEach((s, i) => {
    if (current.length && words + s.words > PART_WORD_LIMIT) {
      parts.push(current);
      current = [];
      words = 0;
    }
    current.push(i);
    words += s.words;
  });
  if (current.length) parts.push(current);
  return parts;
}

/** Output tokens for a part: room to think, then the words (the chapter rule, with the same ceiling). */
export function paperPartMaxTokens(words: number, retry = 0): number {
  return Math.min(64_000, Math.round((16_000 + Math.ceil(words * 2.5)) * (1 + 0.5 * retry)));
}

/** A part is accepted only if it starts with its first section and is at least a third of its words. */
export function partProblem(text: string, firstTitle: string, words: number): string | null {
  const first = /^\s*\[H2\]\s*(.+)$/m.exec(text);
  if (!first || bareHeading(first[1]).toUpperCase() !== firstTitle) return `The reply does not begin with the section ${firstTitle}.`;
  const got = wordsIn(text.replace(/\[[^\]]*\]/g, " "));
  if (got < words / 3) return `The reply is ${got} words, far short of the ${words} planned.`;
  return null;
}

/** Strips anything a part should not carry: a fence, a stray title or reference list, numbering on headings. */
/**
 * Equation numbers (EC-00069, 17 Dec 2026): the builder numbers equations 1, 2, 3 itself, but the writer
 * sometimes adds its own label after an equation ("[/EQ] (6a)"). That label was printed as a stray line and
 * the text cited it ("Eq. (6a)") while the equation was printed as (7). Here each written label is dropped
 * and every reference to it points at the number the builder prints. Pure; run before building and checking.
 */
export function alignEquationLabels(text: string): { text: string; renumbered: { from: string; to: number }[] } {
  const map = new Map<string, number>();
  let n = 0;
  const stripped = text.replace(/(\[\/EQ\])[ \t]*\(([0-9]+[a-z]?|[A-Za-z]?[0-9.]+[a-z]?)\)[ \t]*$/gm, (_m, close: string, label: string) => {
    return `${close}\u0000${label}`;
  });
  // Number the equations in order, and remember the label each one carried.
  const out = stripped.split("\n").map((line) => {
    if (!/\[EQ\]/.test(line)) return line;
    n += 1;
    const m = /\u0000(.+)$/.exec(line);
    if (m && !map.has(m[1])) map.set(m[1], n);
    return line.replace(/\u0000.*$/, "");
  });
  const renumbered = [...map].filter(([from, to]) => from !== String(to)).map(([from, to]) => ({ from, to }));
  let body = out.join("\n");
  if (renumbered.length) {
    const re = new RegExp(`(\\bEqs?\\.?\\s*\\(|\\band\\s*\\(|\\bto\\s*\\(|,\\s*\\()(${renumbered.map((r) => r.from.replace(/[.]/g, "\\.")).join("|")})\\)`, "g");
    body = body.replace(re, (_m, lead: string, label: string) => `${lead}${map.get(label)})`);
  }
  return { text: body, renumbered };
}

/** References to an equation the paper does not have ("Eq. (9)" in a paper with 7), or a lettered label. */
export function badEquationReferences(text: string): string[] {
  const count = (text.match(/\[EQ\]/g) ?? []).length;
  const bad: string[] = [];
  for (const m of text.matchAll(/\bEqs?\.\s*\(([^)]+)\)(?:\s*(?:and|to|,)\s*\(([^)]+)\))?/g)) {
    for (const label of [m[1], m[2]].filter(Boolean) as string[]) {
      const n = Number(label);
      if (!Number.isInteger(n) || n < 1 || n > count) bad.push(m[0]);
    }
  }
  return [...new Set(bad)];
}

export function cleanPartText(text: string): string {
  let out = text.replace(/^```[a-z]*\s*$/gim, "").trim();
  // A reference list written despite the instruction: the builder writes the real one.
  out = out.replace(/\n\[H2\]\s*REFERENCES[\s\S]*$/i, "").trim();
  out = out.replace(/^\[H([23])\]\s*(.+)$/gm, (_m, level: string, t: string) => `[H${level}] ${bareHeading(t)}`);
  return out;
}

// ─── Citations the plan forgot, taken from the report's own reference list ──

/** The heading the source loader puts before the report's own reference list (paper-source.ts). */
export const SOURCE_REFERENCE_HEADING = "REFERENCE LIST (as the report gives it)";

/** "Pozar, D. M., & Smith, J." to "Pozar, D. M.; Smith, J.", the form the builder and the matcher read. */
function authorsFromLine(raw: string): string {
  return raw
    .replace(/\s*,?\s*&\s*/g, ", ")
    .split(/(?<=\.)\s*,\s+(?=\p{Lu})/u)
    .map((a) => a.trim().replace(/,$/, ""))
    .filter(Boolean)
    .join("; ");
}

/**
 * One line of an author-date reference list, read into a reference: "Authors. (Year). Title. Venue."
 * Null for a line that is not in that shape (a numbered IEEE list, a heading, a stray line).
 */
export function referenceFromLine(line: string): PaperReference | null {
  const m = /^(.+?)\s*\((\d{4})[a-z]?(?:,[^)]*)?\)\.?\s+(.+)$/.exec(line.trim());
  if (!m) return null;
  const [, rawAuthors, year, rest] = m;
  // A person's last initial keeps its full stop ("Smith, J. K."); an organisation's name does not.
  const authors = /(?:^|[\s.])\p{Lu}\.$/u.test(rawAuthors) ? rawAuthors : rawAuthors.replace(/\.$/, "");
  const segments = rest.split(/\.\s+(?=[\p{Lu}[(]|https?:)/u);
  const title = segments[0]?.replace(/\.$/, "").trim() ?? "";
  if (title.length < 4) return null;
  const venue = segments.slice(1).find((s) => !/^https?:/i.test(s.trim()))?.replace(/\.$/, "").trim() || null;
  const doi = /\b(10\.\d{4,9}\/[^\s]+?)\.?(?:\s|$)/.exec(rest)?.[1] ?? null;
  return { authors: authorsFromLine(authors), year: Number(year), title, venue, doi };
}

/** The report's own reference list, read line by line (empty when the report has none, or is a PDF). */
export function sourceReferences(sourceText: string | null): PaperReference[] {
  if (!sourceText) return [];
  const at = sourceText.lastIndexOf(SOURCE_REFERENCE_HEADING);
  if (at < 0) return [];
  return sourceText
    .slice(at + SOURCE_REFERENCE_HEADING.length)
    .split(/\r?\n/)
    .map(referenceFromLine)
    .filter((r): r is PaperReference => r !== null);
}

/**
 * Every citation in the paper that matches no work on the plan's list is looked up in the report's
 * own reference list; when exactly one entry there matches it, that entry joins the list. Nothing is
 * generated: a citation the report does not list either stays unmatched, and PQ9 fails it.
 */
export function reconcileCitations(plan: PaperPlan, body: string, sourceText: string | null): { references: PaperReference[]; added: string[] } {
  const references = [...plan.references];
  const added: string[] = [];
  const pool = sourceReferences(sourceText);
  if (!pool.length) return { references, added };
  const seen = new Set<string>();
  for (const c of citationsIn(`${plan.abstract}\n${body}`)) {
    const key = `${c.author}|${c.year}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (referencesForCitation(references, c).length) continue;
    const candidates = referencesForCitation(pool, c);
    if (candidates.length !== 1) continue;
    const ref = candidates[0];
    if (references.some((r) => normaliseForMatch(r.title) === normaliseForMatch(ref.title))) continue;
    references.push(ref);
    added.push(`${c.author} (${c.year}): "${ref.title}"`);
  }
  return { references, added };
}

// ─── The paper's own checks ──────────────────────────────────────────────────

export type PaperCheckStatus = "PASS" | "WARN" | "FAIL";

export interface PaperCheck {
  id: string;
  title: string;
  status: PaperCheckStatus;
  /** One line for the card. */
  summary: string;
  /** Quotes or values behind a WARN or FAIL. */
  details: string[];
}

/** PQ10: what makes a paper read as an extracted chapter. */
const REPORT_LANGUAGE: { re: RegExp; label: string }[] = [
  { re: /\bchapters?\s+(?:one|two|three|four|five|six|[1-6])\b/i, label: "a chapter number" },
  { re: /\b(?:previous|preceding|next|following|this|that|present)\s+chapter\b/i, label: "a reference to a chapter" },
  { re: /\bfinal[- ]year\s+(?:project|report|student)\b/i, label: "\"final year\"" },
  { re: /\b(?:this|the|our|present)\s+project\s+report\b/i, label: "\"project report\"" },
  { re: /\bthis\s+project\b/i, label: "\"this project\"" },
  { re: /\bthe\s+(?:student|researcher'?s?\s+supervisor)\b/i, label: "the student or the supervisor" },
  // "Eq. (3.17)", "Table 3.54", "Figure 4.2", "Section 3.3": the report's numbering, which the paper does not
  // have (the second live paper cited a dozen of them, 2 Dec 2026).
  { re: /\b(?:Eqs?\.|Equations?|Tables?|Figs?\.|Figures?|Sections?|Appendix)\s*\(?\d+\.\d+/i, label: "the report's own numbering" },
];

function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .filter((l) => !/^\s*(?:\[|\|)/.test(l))
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z])/));
}

export function reportLanguage(text: string): string[] {
  const out: string[] = [];
  for (const s of sentencesOf(text)) {
    for (const { re, label } of REPORT_LANGUAGE) {
      if (re.test(s)) {
        out.push(`${label}: "${s.trim().slice(0, 160)}"`);
        break;
      }
    }
  }
  return out;
}

const NUMBER = /(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.])\d+(?:\.\d+)?(?![\w.]?\d)/g;

function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, ""));
}

function decimals(s: string): number {
  const i = s.indexOf(".");
  return i < 0 ? 0 : s.length - i - 1;
}

/** Every rounding of every number the report states, so 24.66 traces to a reported 24.6612, and 87 to 0.87. */
export function traceableNumbers(source: string): Set<string> {
  const out = new Set<string>();
  for (const raw of numbersIn(source)) {
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    for (const v of [n, n * 100, n / 100]) {
      for (let d = 0; d <= 4; d++) out.add(v.toFixed(d));
    }
  }
  return out;
}

/** The paper's prose and tables without what is numbered by the builder or by convention. */
function checkableText(paper: string): string {
  return paper
    .replace(/^\[IMAGE:[^\]]*\]\s*$/gm, " ")
    .replace(/\|\s*\d+\s*\[\/EQ\]/g, " ")
    .replace(/\b(?:Tables?|Figures?|Figs?\.|Eqs?\.|Equations?)\s*\(?\d+\)?(?:\s*(?:and|,|-|–|to)\s*\(?\d+\)?)*/gi, " ")
    .replace(/\[H[23]\][^\n]*/g, " ");
}

/**
 * PQ13: the numbers in the paper that the report never states, to be checked by a person. Small
 * counts (up to 20) and years are left alone: they are as often prose as data.
 */
export function untracedNumbers(paper: string, source: string): string[] {
  const traceable = traceableNumbers(source);
  const out = new Set<string>();
  for (const raw of numbersIn(checkableText(paper))) {
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    if (!raw.includes(".") && n <= 20) continue;
    if (!raw.includes(".") && n >= 1900 && n <= 2100) continue;
    if (!traceable.has(n.toFixed(decimals(raw)))) out.add(raw);
  }
  return [...out];
}

export interface PaperCheckInput {
  plan: PaperPlan;
  /** The five sections' text as written. */
  body: string;
  /** The report as read, or null for a PDF. */
  sourceText: string | null;
  /** The journal frozen on the paper; null on one started before journals were added. */
  journal?: PaperJournal | null;
}

const check = (id: string, title: string, status: PaperCheckStatus, summary: string, details: string[] = []): PaperCheck => ({ id, title, status, summary, details });

export function checkPaper({ plan, body, sourceText, journal = null }: PaperCheckInput): PaperCheck[] {
  const out: PaperCheck[] = [];
  const limits = limitsFor(journal);
  const A = limits.abstract;
  const K = limits.keywords;
  const W = limits.words;
  const asks = journal?.id ? journal.name : "the template";

  const abstractWords = wordsIn(plan.abstract);
  const abstractChars = plan.abstract.trim().length;
  out.push(
    A.maxChars && abstractChars > A.maxChars
      ? check("PQ3", "Abstract length", "FAIL", `${abstractChars.toLocaleString("en-GB")} characters with spaces; ${asks} allows ${A.maxChars.toLocaleString("en-GB")}.`)
      : abstractWords >= A.min && abstractWords <= A.max
        ? check("PQ3", "Abstract length", "PASS", A.maxChars ? `${abstractWords} words, ${abstractChars.toLocaleString("en-GB")} characters.` : `${abstractWords} words.`)
        : check("PQ3", "Abstract length", abstractWords >= A.hardMin && abstractWords <= A.hardMax ? "WARN" : "FAIL", `${abstractWords} words; ${asks} asks for ${journal?.id ? "" : "about "}${A.min}-${A.max}.`),
  );

  out.push(
    plan.keywords.length >= K.min && plan.keywords.length <= K.max
      ? check("PQ4", "Keywords", "PASS", `${plan.keywords.length} keywords.`)
      : check("PQ4", "Keywords", "FAIL", `${plan.keywords.length} keywords; ${asks} asks for ${K.min}-${K.max}.`),
  );

  if (limits.titleMaxWords) {
    const n = plan.title.split(/\s+/).filter(Boolean).length;
    out.push(check("JT", "Title length", n <= limits.titleMaxWords ? "PASS" : "FAIL", `${n} words; ${asks} allows ${limits.titleMaxWords}.`));
  }
  const labels = ruleList(journal, "abstractHeadings");
  if (labels.length) {
    out.push(
      abstractParts(plan.abstract, labels)
        ? check("JA", "Structured abstract", "PASS", labels.join(" · "))
        : check("JA", "Structured abstract", "FAIL", `${asks} wants these labels in this order: ${labels.join(", ")}.`),
    );
  }
  const hl = highlightLimits(journal);
  if (hl) {
    const list = plan.highlights ?? [];
    const long = list.filter((h) => h.length > hl.chars).map((h) => `${h.length} characters: ${h}`);
    const ok = list.length >= hl.min && list.length <= hl.max && !long.length;
    out.push(check("JH", "Highlights", ok ? "PASS" : "FAIL", `${list.length} highlight(s); ${asks} asks for ${hl.min}-${hl.max}, each at most ${hl.chars} characters. Send them as a separate file.`, long));
  }
  const pages = journal?.rules.maxPages?.confirmed ? journal.rules.maxPages.value : null;
  if (pages) out.push(check("JP", "Page limit", "WARN", `${asks} allows ${pages} pages. Open the paper in Word and count them.`));
  if (journal && sourceText === null) out.push(check("SIM", "Simulated data stated", "WARN", "The report is a PDF, so this could not be checked. If any of its data were simulated, the abstract and the method must say so."));
  if (journal && sourceText && saysSimulated(sourceText)) {
    const missing = [admitsSimulated(plan.abstract) ? "" : "The abstract does not say it.", admitsSimulated(body) ? "" : "The method does not say it."].filter(Boolean);
    out.push(check("SIM", "Simulated data stated", missing.length ? "FAIL" : "PASS", missing.length ? "The report's data were simulated, and the paper must say so plainly." : "The abstract and the text say the data were simulated.", missing));
  }

  const headings = [...body.matchAll(/^\[H2\]\s*(.+)$/gm)].map((m) => bareHeading(m[1]).toUpperCase());
  const planned = plan.sections.map((s) => s.title);
  const missing = planned.filter((t) => !headings.includes(t));
  out.push(
    headings.length === planned.length && !missing.length
      ? check("PQ5", "Major sections", "PASS", headings.join(" · "))
      : check("PQ5", "Major sections", "FAIL", `The paper has ${headings.length} major sections; its plan has ${planned.length}.`, missing.map((t) => `Missing: ${t}`)),
  );

  const words = wordsIn(body.replace(/\[[^\]]*\]/g, " "));
  out.push(
    words >= W.min && words <= W.max
      ? check("PQ12", "Length", "PASS", `${words.toLocaleString("en-GB")} words of body${journal?.id ? "" : " (about five to eight pages)"}.`)
      : check("PQ12", "Length", words > W.max && journal?.rules.maxWords?.confirmed ? "FAIL" : "WARN", `${words.toLocaleString("en-GB")} words of body; ${journal?.id ? asks : "five to eight pages"} is about ${W.min.toLocaleString("en-GB")}-${W.max.toLocaleString("en-GB")}.`),
  );

  const language = reportLanguage(`${plan.title}\n${plan.abstract}\n${body}`);
  out.push(
    language.length
      ? check("PQ10", "No report-dependent wording", "FAIL", `${language.length} place(s) still read as a report.`, language.slice(0, 12))
      : check("PQ10", "No report-dependent wording", "PASS", "Nothing refers to chapters, the project or the report."),
  );

  if (sourceText) {
    const untraced = untracedNumbers(`${plan.abstract}\n${body}`, sourceText);
    out.push(
      untraced.length
        ? check("PQ13", "Every number from the report", "FAIL", `${untraced.length} number(s) are not in the report. Check each against it before release: a derived value must show its calculation, anything else must go.`, untraced.slice(0, 25))
        : check("PQ13", "Every number from the report", "PASS", "Every number in the paper is one the report states."),
    );
  } else {
    out.push(check("PQ13", "Every number from the report", "WARN", "The report came as a PDF, so its numbers could not be traced here. Check the paper's figures against it by hand."));
  }

  const refs = plan.references.map((r) => ({ ...r }));
  const citations = citationsIn(`${plan.abstract}\n${body}`);
  const unmatched = [...new Set(citations.filter((c) => !referencesForCitation(refs, c).length).map((c) => `${c.author} (${c.year})`))];
  out.push(
    unmatched.length
      ? check("PQ9", "Every citation on the reference list", "FAIL", `${unmatched.length} citation(s) match no work on the reference list.`, unmatched)
      : check("PQ9", "Every citation on the reference list", "PASS", `${citations.length} citation(s), all on the reference list.`),
  );

  const captioned = (kind: "Table" | "Figure") => [...body.matchAll(new RegExp(`^${kind} (\\d+):`, "gm"))].map((m) => m[1]);
  const unreferred: string[] = [];
  for (const n of captioned("Table")) if (!new RegExp(`\\bTables? (?:\\d+(?:, | and ))*${n}\\b(?!:)`).test(body.replace(new RegExp(`^Table ${n}:.*$`, "m"), ""))) unreferred.push(`Table ${n}`);
  for (const n of captioned("Figure")) if (!new RegExp(`\\b(?:Fig\\.|Figs\\.|Figures?) (?:\\d+(?:, | and ))*${n}\\b(?!:)`).test(body.replace(new RegExp(`^Figure ${n}:.*$`, "m"), ""))) unreferred.push(`Figure ${n}`);
  for (const f of plan.figures ?? []) {
    if (!body.split(/\r?\n/).some((l) => l.trim() === f.marker)) unreferred.push(`Planned but not carried: ${f.caption}`);
  }
  out.push(
    unreferred.length
      ? check("FIGS", "Every table and figure discussed", "WARN", `${unreferred.length} figure or table problem(s).`, unreferred)
      : check("FIGS", "Every table and figure discussed", "PASS", "Every table and figure is referred to in the text."),
  );

  const eqBad = badEquationReferences(alignEquationLabels(body).text);
  out.push(
    eqBad.length
      ? check("EQREF", "Equation references", "FAIL", `${eqBad.length} reference(s) to an equation the paper does not number that way.`, eqBad.slice(0, 12))
      : check("EQREF", "Equation references", "PASS", "Every equation reference matches a printed number."),
  );
  const blanks = [...new Set([...findPlaceholders(`${plan.authors.join(" ")} ${plan.affiliation} ${plan.correspondingEmail ?? ""}\n${body}`), ...paperStatements(journal).map((x) => x.text).filter((t) => t.startsWith("["))])];
  out.push(
    blanks.length
      ? check("BLANKS", "Nothing left to fill", "WARN", `${blanks.length} blank(s) for the specialist to fill before release.`, blanks)
      : check("BLANKS", "Nothing left to fill", "PASS", "No placeholder is left."),
  );

  return out;
}

export function checksSummary(checks: readonly PaperCheck[]): { failed: number; warned: number; passed: number } {
  return {
    failed: checks.filter((c) => c.status === "FAIL").length,
    warned: checks.filter((c) => c.status === "WARN").length,
    passed: checks.filter((c) => c.status === "PASS").length,
  };
}
