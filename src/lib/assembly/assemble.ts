/**
 * Phase D7: document assembly. A report project's finished chapters, its
 * preliminary pages (from the intake, plus the acknowledgement, abstract and
 * list of abbreviations the D10 agent writes, placeholders until it has) and
 * the works it cites, as one Word file that follows the 71 rules in
 * prompts/shared/formatting_rules.md. Built on demand; the quality gate stores
 * the copy it sends to QA.
 *
 * Layout (PN1-PN4): three sections.
 *   1. Cover: no page number shown.
 *   2. Preliminary pages: lower-case Roman from i; the title page counts as i
 *      but shows nothing (titlePage), the declaration shows ii.
 *   3. Chapters and References: Arabic from 1, starting at Chapter One.
 * Each section has its own footer (never linked to the one before), the page
 * number centred. The Table of Contents and the Lists of Tables and Figures
 * are Word fields that Word fills when it updates fields on opening.
 */

import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  ImportedXmlComponent,
  NumberFormat,
  Packer,
  PageNumber,
  FootnoteReferenceRun,
  Paragraph,
  SectionType,
  StyleLevel,
  Table,
  TableBorders,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  Tab,
  TabStopType,
  TextRun,
  VerticalAlignTable,
  WidthType,
  type ISectionOptions,
  type ParagraphChild,
} from "docx";
import { db } from "@/lib/db";
import { downloadName } from "@/lib/files/policy";
import { readSubmittedContact } from "@/lib/submitted-contact";
import { expectedChapters, orderedChapters } from "@/lib/deliverables";
import { isChapterService } from "@/lib/chapter-pricing";
import { isReportTemplate } from "@/lib/generation/generation-state";
import { workNoun, type DegreeLevel } from "@/lib/degree-level";
import { chapterTitle } from "@/lib/generation/progress-events";
import { joinNames, readSupervisors } from "@/lib/supervisors";
import { CERTIFICATE_AWARDS, degreeName, getDegreeFromDepartment, lookupDepartment, resolveSection, type SectionKey } from "@/lib/generation/department-map";
import { STYLE_LABEL, effectivePlacement } from "@/lib/generation/referencing";
import { getApprovedModeSettings } from "@/lib/services/research-mode";
import { formattedReferences, type DocReference, type ReferencingStyle as ListStyle } from "@/lib/research-references-doc";
import { loadChapterTexts, type ChapterTextSource } from "@/lib/services/chapter-texts";
import { parseChapter, type Block } from "./parse-chapter";
import { analyseChapterNotes, collectEndnotes, resolveNotes, type CollectedEndnotes } from "./endnotes";
import { collectFootnotes, type CollectedFootnotes } from "./footnotes";
import { followsNalt, headingProfileFor, NALT_BIBLIOGRAPHY_PARTS, NALT_BIBLIOGRAPHY_TITLE, NALT_TEXT, type HeadingProfile } from "@/lib/law/nalt";
import { isShortForm, primaryGroupOf, primarySourcesFrom, type PrimaryGroup } from "./bibliography";
import { CHAPTER_STAMP, type ImageType } from "./read-chapter-docx";
import { AssemblyError } from "./errors";
import { finalizeDocx } from "./finalize-docx";
import { parseEquation, type MathNode } from "./equation-omml";
import {
  chapterWord,
  citedReferences,
  findPlaceholders,
  fixSentenceDashes,
  inlineSegments,
  italiciseEtAl,
  properNounsFrom,
  referencesForNote,
  renumberEquationRefs,
  sentenceCase,
  titleCase,
  upperH1,
  type Seg,
} from "./text-rules";
import { BLACK, FONT, PAGE, SINGLE, SIZE, STYLE, TEXT_WIDTH, reportStyles } from "./styles";
import { questionnaireAnnexureBlocks } from "@/lib/questionnaire/build-docx";
import { APPENDIX_STYLE, KIND_TITLES, LIST_OF_APPENDICES, appendixHeading, letterAppendices, pictureLabel, type AppendixBlock, type AppendixDoc, type LetteredAppendix } from "@/lib/appendices/rules";
import type { QuestionnaireContent } from "@/lib/questionnaire/types";
import type { SecondaryEvidence } from "@/lib/generation/secondary-evidence";
import {
  FYP_PROFILE,
  columnWidth,
  equationCellWidth,
  equationNumberCellWidth,
  formatProfileFor,
  type FormatProfile,
  type FormatProfileId,
} from "./format-profile";

// ─── Input and report ────────────────────────────────────────────────────────

/**
 * Which format a document is built to. The id of a `FormatProfile`, so the three are declared in
 * one place (`format-profile.ts`) and a report's `profile` field keeps the two values it has
 * always carried.
 */
export type AssemblyProfile = FormatProfileId;

export interface AssemblyInput {
  projectCode: string;
  title: string;
  student: { name: string; matric: string | null };
  university: string;
  faculty: string;
  department: string;
  supervisor: string | null;
  /** Each has their own signature line on the certification page (founder, 15 Dec 2026). */
  coSupervisors?: string[];
  hod: string | null;
  /** The month and year printed on the cover and title page. */
  submission: Date;
  /**
   * Undergraduate project, master's dissertation or PhD thesis. Decides the award on the title page
   * and the word the document calls itself; absent means undergraduate, so every report written
   * before postgraduate work existed assembles byte for byte as it did.
   */
  degreeLevel?: DegreeLevel;
  dedication: { type: string | null; details: string | null };
  acknowledgementNote: string | null;
  mode: number | null;
  section: SectionKey | null;
  /**
   * A report or a journal paper. The section decides between the two REPORT formats, as it always
   * has; this is a second axis, because a publication exists in every department and so cannot be
   * derived from the section. Absent means a report, so every existing caller is unchanged.
   */
  documentFormat?: "REPORT" | "PUBLICATION" | "ENT" | null;
  /**
   * A journal paper's front matter, which no report has: the authors as the paper lists them (a
   * paper is rarely one person), the institution under them, the corresponding author's address,
   * the abstract and the keywords. Required when `documentFormat` is PUBLICATION and ignored
   * otherwise, so every existing caller is unchanged.
   */
  paper?: {
    authors: string[];
    affiliation: string;
    correspondingEmail?: string | null;
    abstract: string;
    keywords: string[];
    /** The journal's layout (journal-rules.ts); null or absent = the general manuscript. */
    layout?: "SINGLE" | "IEEE" | null;
    /** The journal's heading numbers over its layout's; null = the layout's own. */
    headingNumbers?: "ARABIC" | "ROMAN" | null;
    /** The journal's reference style; null or absent = the accepted papers' own form. */
    references?: "APA_7TH" | "VANCOUVER" | "IEEE" | null;
    /** A structured abstract, part by part. */
    abstractParts?: { label: string; text: string }[] | null;
    /** The AI-use declaration and the statements the journal asks for: before the references, or closing the Methods section. */
    statements?: { heading: string; text: string; place?: "METHODS" }[];
  } | null;
  /** The approved style key (ReferencingStyleKey), e.g. "APA_7TH", "NALT". */
  referencingStyle: string;
  citationPlacement: string | null;
  thematicTitles: { chapter3: string | null; chapter4: string | null };
  /** Modes 2 and 6: "also use secondary evidence" (a socio-legal Law survey is checked with its own layout). */
  secondaryEvidence?: SecondaryEvidence;
  /** Finished chapters, in order: the COO-approved uploads read back, or (a working copy) the AI text. */
  chapters: { number: number; text: string }[];
  /** Pictures the approved chapters use, by the key in their [IMAGE: key | WxH] lines. */
  media?: Map<string, { data: Uint8Array; type: ImageType }>;
  /**
   * Chapter review: the approved version each chapter was built from, when every chapter is
   * approved (a complete document records it, so a newer approval makes it stale). Null for a
   * working copy that still uses AI text, or a report written by hand.
   */
  builtFrom?: Record<string, string> | null;
  /** Where the chapter text came from: every chapter approved, or a working copy. */
  source?: "approved" | "working-copy" | "ai";
  references: DocReference[];
  /**
   * Mode 2 (9 Dec 2026): the questionnaire HQ wrote, as the supervisor approved it. It is printed after
   * the references as Annexure 1 (informed consent) and Annexure 2 (the questionnaire). Absent or null
   * adds nothing, so every other report assembles byte for byte as before.
   */
  annexures?: QuestionnaireContent | null;
  /**
   * The appendix writer (10 Dec 2026): the files carried from verified data pauses and the appendices
   * HQ wrote from the approved chapters (src/lib/appendices). With the questionnaire above they are
   * lettered APPENDIX A, B… after the references and listed in a LIST OF APPENDICES. Absent or empty
   * adds nothing, so every report without appendices assembles as before.
   */
  appendices?: AppendixDoc[] | null;
  /** Full reports get the preliminary pages; a chapter-based order is just its chapters. */
  includePrelims: boolean;
  /**
   * The founder uploaded the report's preliminary pages (own-pages.ts): HQ writes none of its own and
   * the uploaded pages are put in front of the built report. The report is still a full report.
   */
  ownFront?: boolean;
  /**
   * D10: the Claude-written preliminary sections, written before the quality
   * gate scores the report (D7b) and editable by hand. When present, the placeholders for Ack, Abstract and the
   * List of Abbreviations are replaced with the stored content. When null or
   * omitted the assembler keeps the founder's placeholder strings, as before
   * D10 (the fixture inputs in scripts/check-* do not carry it).
   */
  preliminary?: {
    acknowledgement: string;
    abstract: string;
    abbreviations: { token: string; expansion: string }[];
    needsReview: boolean;
  } | null;
}

export interface ChapterReport {
  number: number;
  title: string;
  equations: number;
  tables: number;
  figures: number;
  placeholders: string[];
  warnings: string[];
}

export interface AssemblyReport {
  profile: AssemblyProfile;
  chapters: ChapterReport[];
  prelimPlaceholders: string[];
  etAl: number;
  dashesFixed: number;
  headingsRecased: number;
  equationsAsText: number;
  references: { style: string; listedAs: string; listed: number; leftOut: number; unmatchedCitations: string[] };
  /** MODE_C: the footnotes set at the foot of their pages, and what could not be matched up. */
  footnotes?: { built: number; dangling: number; unused: number; repeated: number };
  notes: string[];
}

export { AssemblyError } from "./errors";

// ─── Wording (for the founder's review) ──────────────────────────────────────

/**
 * "the degree of Bachelor of Science (B.Sc)", or "the Registered Nurse (RN) certificate"
 * for a school of nursing. `upper` capitalises everything but the abbreviation.
 */
function awardPhrase(degree: string, upper = false): string {
  const name = upper ? degreeName(degree).toUpperCase() : degreeName(degree);
  if (CERTIFICATE_AWARDS.has(degree)) return upper ? `THE ${name} (${degree}) CERTIFICATE` : `the ${name} (${degree}) certificate`;
  return upper ? `THE DEGREE OF ${name} (${degree})` : `the degree of ${name} (${degree})`;
}

/**
 * Every sentence the assembly writes itself, laid out as the founder's template
 * (prompts/preliminary-pages/PRELIMINARY PAGE TEMPLATE.docx). Placeholders are in
 * [SQUARE BRACKETS] for the specialist.
 */
export const PRELIM_TEXT = {
  /** Title page, in bold capitals under the student's name; `degree` is getDegreeFromDepartment's abbreviation (its case is kept). */
  submission: (dept: string, faculty: string, university: string, degree: string, level: DegreeLevel = "UNDERGRADUATE") =>
    `${`A ${workNoun(level)} submitted to the Department of ${dept}, Faculty of ${faculty}, ${university}, in partial fulfilment of the requirements for the award of`.toUpperCase()} ${awardPhrase(degree, true)}`,
  by: "BY",
  supervisedBy: (name: string) => `SUPERVISED BY: ${name.toUpperCase()}`,
  coSupervisedBy: (name: string) => `CO-SUPERVISOR: ${name.toUpperCase()}`,
  declaration: (title: string, dept: string, faculty: string, university: string, supervisor: string, level: DegreeLevel = "UNDERGRADUATE") =>
    `I hereby declare that this ${workNoun(level)} titled, "${title}", submitted to the Department of ${dept}, Faculty of ${faculty}, ${university}, is an original work carried out by me under the supervision of ${supervisor}. The work has not been submitted wholly or in part for the award of any degree in this or any other institution.`,
  certification: (title: string, student: string, matric: string, dept: string, faculty: string, university: string, degree: string, level: DegreeLevel = "UNDERGRADUATE", joint = false) =>
    `This is to certify that this ${workNoun(level)} titled, "${title}", was carried out by ${student} (${matric}), of the Department of ${dept}, Faculty of ${faculty}, ${university}, under ${joint ? "our" : "my"} supervision, and has been found suitable for the award of ${awardPhrase(degree)}.`,
  /** `level` only changes the noun: "This project is dedicated…" becomes "This dissertation is dedicated…". */
  dedication: (level: DegreeLevel = "UNDERGRADUATE"): Record<string, string> => ({
    God: `This ${workNoun(level)} is dedicated to the Almighty God, the source of my wisdom, strength and understanding.`,
    Family: `This ${workNoun(level)} is dedicated to my family, whose support, encouragement and sacrifices made this achievement possible.`,
    Both: `This ${workNoun(level)} is dedicated to the Almighty God, for His grace and mercy, and to my family, whose support and sacrifices made this achievement possible.`,
  }),
  dedicatedTo: (who: string, level: DegreeLevel = "UNDERGRADUATE") => `This ${workNoun(level)} is dedicated to ${who}.`,
  dedicationPlaceholder: "[DEDICATION TO BE SUPPLIED]",
  acknowledgementPlaceholder: "[ACKNOWLEDGEMENT TO BE SUPPLIED]",
  acknowledgementFromOrder: (note: string) => `[FROM THE ORDER: ${note}]`,
  abstractPlaceholder: "[ABSTRACT TO BE SUPPLIED]",
  abbreviationsPlaceholder: "[LIST OF ABBREVIATIONS TO BE SUPPLIED]",
  /** D10: shown when the scanner found no candidate initialisms. */
  noAbbreviations: "This report contains no abbreviations that require expansion.",
  supervisorPlaceholder: "[SUPERVISOR TO BE SUPPLIED]",
  hodPlaceholder: "[HEAD OF DEPARTMENT TO BE SUPPLIED]",
  matricPlaceholder: "[MATRIC NUMBER TO BE SUPPLIED]",
  /** A signature line and, beside it, a date line (the template's layout). */
  signatureLine: "____________________________",
  date: "Date",
  projectSupervisor: "Project Supervisor",
  coSupervisor: "Co-Supervisor",
  headOfDepartment: "Head of Department",
  externalExaminer: "External Examiner",
} as const;

const PAGE_TITLES = {
  declaration: "DECLARATION",
  certification: "CERTIFICATION",
  dedication: "DEDICATION",
  acknowledgement: "ACKNOWLEDGEMENT",
  abstract: "ABSTRACT",
  contents: "TABLE OF CONTENTS",
  tables: "LIST OF TABLES",
  figures: "LIST OF FIGURES",
  abbreviations: "LIST OF ABBREVIATIONS",
  /** NALT's law preliminaries. */
  cases: "LIST OF CASES",
  statutes: "LIST OF STATUTES, TREATIES AND INTERNATIONAL INSTRUMENTS",
  references: "REFERENCES",
  endnotes: "Endnotes",
  /** MODE_B: the one list of notes for the whole report, just before the References. */
  documentEndnotes: "ENDNOTES",
} as const;

// ─── Loading ─────────────────────────────────────────────────────────────────

/** A chapter-based order (the chapters picked, or FYP-CH4): just its chapters, no preliminary pages. */
export function isChapterBasedOrder(serviceCode: string, additionalData: unknown): boolean {
  return (isChapterService(serviceCode) && orderedChapters(additionalData).length > 0) || serviceCode === "FYP-CH4";
}

/**
 * Everything a report needs, read once. 404 for a project that is not a written report; 409 while
 * a chapter is unfinished, or (source "approved") not yet approved by the COO.
 *
 *   approved   every chapter must be a COO-approved upload: the complete report, what QA and the
 *              specialist receive
 *   canonical  the approved upload where there is one, the AI text where not: the founder's and
 *              the COO's working copy, and what the quality gate scores
 *   ai         the AI text only (reports written before chapter review, and the check scripts)
 */
export async function loadAssemblyInput(
  projectDbId: string,
  opts: {
    source?: ChapterTextSource;
    only?: number[];
    /** The chapter gate: this one chapter's text (and pictures) instead of any stored text. */
    chapterText?: { number: number; text: string; media?: AssemblyInput["media"] };
  } = {},
): Promise<AssemblyInput> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      matricNumber: true,
      supervisorName: true,
      otherSupervisors: true,
      hodName: true,
      dedicationType: true,
      dedicationDetails: true,
      acknowledgmentDetails: true,
      additionalData: true,
      chapterCount: true,
      degreeLevel: true,
      expectedDeliveryAt: true,
      clientDeadline: true,
      service: { select: { serviceCode: true, intakeFormTemplate: true } },
      client: { select: { fullName: true, faculty: true, department: true, university: { select: { name: true } } } },
    },
  });
  if (!project || !isReportTemplate(project.service.intakeFormTemplate)) {
    throw new AssemblyError("This project is not a written report.", 404, "NOT_A_REPORT");
  }

  const chapterBased = isChapterBasedOrder(project.service.serviceCode, project.additionalData);
  const all = expectedChapters({ serviceCode: project.service.serviceCode, additionalData: project.additionalData, chapterCount: project.chapterCount });
  // `only`: one chapter on its own (the AI draft the specialist reviews).
  const expected = opts.only ? all.filter((n) => opts.only!.includes(n)) : all;

  const given = opts.chapterText;
  const [texts, references, settings, preliminaryRow, annexures, ownFront, appendices] = await Promise.all([
    given
      ? Promise.resolve({ chapters: [{ number: given.number, text: given.text }], media: given.media ?? new Map(), builtFrom: null, source: "working-copy" as const })
      : loadChapterTexts(project.id, expected, opts.source ?? "canonical"),
    db.reference.findMany({
      where: { projectId: project.id, status: "KEPT" },
      select: { title: true, proposedTitle: true, authors: true, year: true, journal: true, doi: true },
    }),
    getApprovedModeSettings(project.id).catch(() => null),
    // D10: the Claude-written prelim sections (fills the three placeholders when present).
    db.preliminaryPages.findUnique({
      where: { projectId: project.id },
      select: { acknowledgement: true, abstract: true, abbreviations: true, needsReview: true },
    }),
    // The whole report only (never one chapter on its own): the approved questionnaire as its annexures.
    given || opts.only ? Promise.resolve(null) : import("@/lib/services/questionnaire").then((m) => m.questionnaireForAnnexures(project.id)),
    // The whole report only: the founder's own preliminary pages replace the ones HQ writes.
    given || opts.only ? Promise.resolve(false) : import("@/lib/services/own-pages").then((m) => m.hasOwnPreliminaryPages(project.id)),
    // The whole report only: the appendices (none when the founder uploaded his own supplementary pages).
    given || opts.only || chapterBased ? Promise.resolve(null) : import("@/lib/services/report-appendices").then((m) => m.appendicesForAssembly(project.id)),
  ]);
  // Diagrams HQ drew itself ([IMAGE: diagram/<id>.png | …] lines in the AI text): chapter-figures.ts.
  const drawn = await import("@/lib/services/chapter-figures").then((m) => m.loadDiagramMedia(texts.chapters.map((c) => c.text)));
  const media: NonNullable<AssemblyInput["media"]> = new Map([...(texts.media ?? new Map()), ...drawn]);
  const contact = readSubmittedContact(project.additionalData);
  const university =
    contact?.universityId && contact.universityId.length > 0
      ? ((await db.university.findUnique({ where: { id: contact.universityId }, select: { name: true } }))?.name ?? project.client.university?.name ?? "")
      : (project.client.university?.name ?? "");

  let section: SectionKey | null = null;
  if (settings) {
    const entry = lookupDepartment(settings.department);
    try {
      section = entry ? resolveSection(entry, settings.mode, settings.sectionOverride) : settings.sectionOverride;
    } catch {
      section = settings.sectionOverride;
    }
  }

  const dedication = (project.dedicationDetails ?? null) as { type?: string | null; details?: string | null } | null;
  const acknowledgement = (project.acknowledgmentDetails ?? null) as { details?: string | null } | null;
  const supervisors = readSupervisors(project.supervisorName, project.otherSupervisors);
  return {
    projectCode: project.projectId,
    title: project.projectTitle?.trim() || project.projectId,
    student: { name: contact?.fullName || project.client.fullName, matric: project.matricNumber },
    university,
    faculty: contact?.faculty || project.client.faculty || "",
    department: settings?.department || contact?.department || project.client.department || "",
    supervisor: supervisors.main,
    ...(supervisors.co.length ? { coSupervisors: supervisors.co } : {}),
    hod: project.hodName,
    submission: project.expectedDeliveryAt ?? project.clientDeadline ?? new Date(),
    degreeLevel: project.degreeLevel,
    dedication: { type: project.dedicationType ?? dedication?.type ?? null, details: dedication?.details ?? null },
    acknowledgementNote: acknowledgement?.details ?? null,
    mode: settings?.mode ?? null,
    section,
    referencingStyle: settings?.referencingStyle ?? "APA_7TH",
    citationPlacement: effectivePlacement(settings?.referencingStyle, settings?.mode, section, settings?.citationPlacement),
    thematicTitles: settings?.thematicTitles ?? { chapter3: null, chapter4: null },
    secondaryEvidence: settings?.secondaryEvidence ?? "NONE",
    chapters: texts.chapters.map((c) => ({ number: c.number, text: c.text })),
    media,
    builtFrom: texts.builtFrom,
    source: texts.source,
    references,
    ...(annexures && appendices?.ownBack !== true ? { annexures } : {}),
    ...(appendices?.list.length ? { appendices: appendices.list } : {}),
    includePrelims: !chapterBased && !ownFront,
    ...(ownFront ? { ownFront: true } : {}),
    preliminary: preliminaryRow
      ? {
          acknowledgement: preliminaryRow.acknowledgement,
          abstract: preliminaryRow.abstract,
          abbreviations: Array.isArray(preliminaryRow.abbreviations)
            ? (preliminaryRow.abbreviations as unknown as { token: string; expansion: string }[])
            : [],
          needsReview: preliminaryRow.needsReview,
        }
      : null,
  };
}

/**
 * Every appendix the report carries, lettered in reading order: the approved Mode 2 questionnaire (its
 * consent page and the instrument, founder 10 Dec 2026: lettered like the rest), the files carried from
 * the data pauses and the appendices HQ wrote. Empty when there are none.
 */
export function reportAppendices(input: Pick<AssemblyInput, "annexures" | "appendices">): LetteredAppendix[] {
  const instrument: AppendixDoc[] = input.annexures
    ? [
        { key: "QUESTIONNAIRE_CONSENT", kind: "QUESTIONNAIRE_CONSENT", title: KIND_TITLES.QUESTIONNAIRE_CONSENT, blocks: [], instrument: "consent" },
        { key: "QUESTIONNAIRE", kind: "QUESTIONNAIRE", title: KIND_TITLES.QUESTIONNAIRE, blocks: [], instrument: "questionnaire" },
      ]
    : [];
  return letterAppendices([...instrument, ...(input.appendices ?? [])]);
}

/**
 * The appendices after the references, each from a new page under "APPENDIX A: TITLE" in the Appendix
 * Heading style (based on Heading 1, so the Table of Contents reads it, and the List of Appendices is
 * a TOC field over it). Their tables and code are laid out single spaced; the quality check's body-text
 * and table rules do not judge them (formatting-checks.ts reads everything under an APPENDIX heading as
 * appendix content).
 */
function appendixPages(list: LetteredAppendix[], annexures: QuestionnaireContent | null | undefined, ctx: Ctx): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  const instrument = annexures ? questionnaireAnnexureBlocks(annexures, { report: true }) : null;
  for (const a of list) {
    out.push(new Paragraph({ style: APPENDIX_STYLE.id, pageBreakBefore: true, children: [plain(appendixHeading(a.letter, a.title), { bold: true })] }));
    if (a.instrument) {
      if (instrument) out.push(...(a.instrument === "consent" ? instrument.consent : instrument.questionnaire));
      continue;
    }
    let tables = 0;
    let pictures = 0;
    for (const b of a.blocks) out.push(...appendixBlock(b, a.letter, () => ++tables, () => ++pictures, ctx));
  }
  return out;
}

const CODE_BOX = { style: BorderStyle.SINGLE, size: 4, color: BLACK } as const;

function appendixBlock(b: AppendixBlock, letter: string, nextTable: () => number, nextPicture: () => number, ctx: Ctx): (Paragraph | Table)[] {
  switch (b.t) {
    case "p":
      return [new Paragraph({ children: [plain(b.text)] })];
    case "sub":
      return [new Paragraph({ alignment: AlignmentType.LEFT, keepNext: true, children: [plain(b.text, { bold: true })] })];
    case "item":
      return [new Paragraph({ alignment: AlignmentType.LEFT, indent: { left: 360, hanging: 360 }, children: [plain(`${b.marker} ${b.text}`)] })];
    case "table": {
      const n = nextTable();
      const width = Math.max(1, b.header.length, ...b.rows.map((r) => r.length));
      const colWidths = columnWidths([b.header, ...b.rows], width, ctx.format.textWidth);
      const pad = (r: string[]) => [...r, ...Array(Math.max(0, width - r.length)).fill("")];
      const cell = (text: string, col: number, header: boolean) =>
        new TableCell({
          width: { size: colWidths[col], type: WidthType.DXA },
          margins: { left: 80, right: 80, top: 0, bottom: 0 },
          borders: header ? { top: RULE, bottom: RULE, left: NONE_BORDER, right: NONE_BORDER } : { left: NONE_BORDER, right: NONE_BORDER },
          children: [new Paragraph({ style: STYLE.tableText.id, alignment: col > 0 && (header || isNumeric(text)) ? AlignmentType.CENTER : AlignmentType.LEFT, children: [plain(text, header ? { bold: true } : {})] })],
        });
      const table = new Table({
        width: { size: colWidths.reduce((x, w) => x + w, 0), type: WidthType.DXA },
        columnWidths: colWidths,
        alignment: AlignmentType.CENTER,
        borders: { top: RULE, bottom: RULE, left: NONE_BORDER, right: NONE_BORDER, insideHorizontal: NONE_BORDER, insideVertical: NONE_BORDER },
        rows: [
          new TableRow({ tableHeader: true, cantSplit: true, children: pad(b.header).map((t, c) => cell(t, c, true)) }),
          ...b.rows.map((r) => new TableRow({ cantSplit: true, children: pad(r).map((t, c) => cell(t, c, false)) })),
        ],
      });
      const caption = `Table ${letter}.${n}${b.caption ? `: ${b.caption}` : ""}`;
      return [new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [plain(caption, { bold: true })] }), table];
    }
    case "code": {
      // One row per line inside a ruled box: single spaced, Times New Roman at the body size (F1/F3 hold
      // the whole document to one font and size), free to run across pages between lines.
      const out: (Paragraph | Table)[] = [];
      if (b.fileName) out.push(new Paragraph({ alignment: AlignmentType.LEFT, keepNext: true, children: [plain(b.fileName, { bold: true })] }));
      const lines = b.lines.length ? b.lines : [""];
      out.push(
        new Table({
          width: { size: ctx.format.textWidth, type: WidthType.DXA },
          columnWidths: [ctx.format.textWidth],
          borders: { top: CODE_BOX, bottom: CODE_BOX, left: CODE_BOX, right: CODE_BOX, insideHorizontal: NONE_BORDER, insideVertical: NONE_BORDER },
          rows: lines.map(
            (line) =>
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: ctx.format.textWidth, type: WidthType.DXA },
                    margins: { left: 120, right: 120, top: 0, bottom: 0 },
                    children: [new Paragraph({ style: STYLE.tableText.id, alignment: AlignmentType.LEFT, children: [plain(line)] })],
                  }),
                ],
              }),
          ),
        }),
        new Paragraph({ children: [] }),
      );
      return out;
    }
    case "image": {
      const n = nextPicture();
      return [
        new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [new ImageRun({ type: b.type, data: b.data, transformation: { width: b.width, height: b.height } })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [plain(`${pictureLabel(ctx.mode)} ${letter}.${n}: ${b.caption}`, { bold: true })] }),
      ];
    }
  }
}

// ─── Small builders ──────────────────────────────────────────────────────────

export interface Ctx {
  profile: AssemblyProfile;
  /** The figures that format is built to: page, margins, sizes, spacing, columns, equation numbers. */
  format: FormatProfile;
  report: AssemblyReport;
  properNouns: Set<string>;
  mode: number | null;
  thematic: AssemblyInput["thematicTitles"];
  /** The approved citation placement (MODE_A gathers a chapter's note blocks into one list at its end). */
  placement: string | null;
  /** Pictures from approved chapters. */
  media: AssemblyInput["media"];
  /** MODE_C: note markers become real Word footnotes rather than plain superscripts. */
  footnotes: boolean;
  /** AL2-AL4: the house heading case, or NALT's (H2 upper case, H3 Title Case). */
  headings: HeadingProfile;
  /** NALT: a BIBLIOGRAPHY split into primary and secondary sources, not a References list. */
  nalt: boolean;
  /** The report's footnotes, for the primary sources the bibliography reads back out of them. */
  footnoteTexts?: readonly { text: string }[];
}

/** The heading as its level wants it: NALT keeps a numbered section heading in upper case. */
export function casedHeading(text: string, level: 2 | 3, ctx: Ctx): string {
  const want = level === 2 ? ctx.headings.h2 : ctx.headings.h3;
  if (want === "upper") return upperH1(text);
  if (want === "title") return titleCase(text);
  return sentenceCase(text, ctx.properNouns);
}

function textRun(seg: Seg, extra: { bold?: boolean } = {}): TextRun {
  return new TextRun({
    text: seg.text,
    ...(seg.italics ? { italics: true } : {}),
    ...(seg.sub ? { subScript: true } : {}),
    ...(seg.sup ? { superScript: true } : {}),
    ...extra,
  });
}

/**
 * MODE_C: a note marker becomes a real Word footnote reference, so the note sits
 * at the foot of its own page. Every other placement keeps it a plain superscript.
 */
function segRun(seg: Seg, ctx: Ctx, extra: { bold?: boolean } = {}): ParagraphChild {
  if (ctx.footnotes && seg.note !== undefined) return new FootnoteReferenceRun(seg.note);
  return textRun(seg, extra);
}

/** Runs for a piece of generated text: *italics*, et al. italic, P2 dashes (prose only). */
export function runsFor(text: string, ctx: Ctx, opts: { inTable?: boolean; prose?: boolean; bold?: boolean } = {}): ParagraphChild[] {
  let t = text;
  if (opts.prose) {
    const fixed = fixSentenceDashes(t);
    ctx.report.dashesFixed += fixed.fixed;
    t = fixed.text;
  }
  const segs = inlineSegments(t, { inTable: opts.inTable });
  ctx.report.etAl += segs.filter((s) => s.italics && s.text === "et al.").length;
  return segs.map((s) => segRun(s, ctx, opts.bold ? { bold: true } : {}));
}

export function plain(text: string, extra: { bold?: boolean; italics?: boolean; allCaps?: boolean } = {}): TextRun {
  return new TextRun({ text, ...extra });
}

export function centred(children: ParagraphChild[], extra: { pageBreakBefore?: boolean } = {}): Paragraph {
  return new Paragraph({ style: STYLE.prelimText.id, alignment: AlignmentType.CENTER, children, ...extra });
}

export const blank = () => new Paragraph({ children: [] });

function pageNumberFooter(): Footer {
  return new Footer({
    children: [
      new Paragraph({
        style: STYLE.pageNumber.id,
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: SIZE, color: BLACK })], // a report only: a paper carries no page numbers
      }),
    ],
  });
}

const emptyFooter = () => new Footer({ children: [new Paragraph({ style: STYLE.pageNumber.id, children: [] })] });

const NONE_BORDER = { style: BorderStyle.NONE, size: 0, color: "auto" } as const;
const RULE = { style: BorderStyle.SINGLE, size: 4, color: BLACK } as const; // 0.5pt
const NO_CELL_BORDERS = { top: NONE_BORDER, bottom: NONE_BORDER, left: NONE_BORDER, right: NONE_BORDER };

/** H1 page title in the preliminary pages (each on a new page, except where noted). */
function pageTitle(text: string, pageBreakBefore = true): Paragraph {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore, children: [plain(text, { bold: true })] });
}

// ─── Equations (EQ1-EQ5) ─────────────────────────────────────────────────────

// The equation table's two columns were module constants computed from TEXT_WIDTH at load, which
// is why they could not vary by format. `equationCellWidth` returns the identical integers for the
// FYP format, and for a journal paper measures the COLUMN the equation sits in, not the page.

/** One OMML element; `attrs` become its XML attributes. */
function el(name: string, children: (ImportedXmlComponent | string)[] = [], attrs?: Record<string, string>): ImportedXmlComponent {
  const c = new ImportedXmlComponent(name, attrs);
  for (const ch of children) c.push(ch);
  return c;
}

/** A math run as normal text in the document's own font and size (founder's call), letters italic. */
function mathRun(text: string, italic: boolean, p: FormatProfile): ImportedXmlComponent {
  const rPr = el("w:rPr", [
    el("w:rFonts", [], { "w:ascii": p.font, "w:hAnsi": p.font, "w:cs": p.font, "w:eastAsia": p.font }),
    ...(italic ? [el("w:i"), el("w:iCs")] : []),
    el("w:color", [], { "w:val": BLACK }),
    el("w:sz", [], { "w:val": String(p.size) }),
    el("w:szCs", [], { "w:val": String(p.size) }),
  ]);
  return el("m:r", [el("m:rPr", [el("m:nor")]), rPr, el("m:t", [text], { "xml:space": "preserve" })]);
}

function mathNodes(nodes: MathNode[], p: FormatProfile): ImportedXmlComponent[] {
  return nodes.map((n): ImportedXmlComponent => {
    switch (n.t) {
      case "run":
        return mathRun(n.text, n.italic, p);
      case "frac":
        return el("m:f", [el("m:num", mathNodes(n.num, p)), el("m:den", mathNodes(n.den, p))]);
      case "sub":
        return el("m:sSub", [el("m:e", mathNodes(n.base, p)), el("m:sub", mathNodes(n.sub, p))]);
      case "sup":
        return el("m:sSup", [el("m:e", mathNodes(n.base, p)), el("m:sup", mathNodes(n.sup, p))]);
      case "subsup":
        return el("m:sSubSup", [el("m:e", mathNodes(n.base, p)), el("m:sub", mathNodes(n.sub, p)), el("m:sup", mathNodes(n.sup, p))]);
      case "rad":
        return el("m:rad", [el("m:radPr", [el("m:degHide", [], { "m:val": "1" })]), el("m:deg"), el("m:e", mathNodes(n.body, p))]);
    }
  });
}

/**
 * EQ2: a borderless two-column table, each equation (native OMML) left and its
 * number (3.1, never (3.1)) right. Equations that follow one another share one
 * table, a row each: Word joins tables that touch, so this is what it would show anyway.
 */
export function equationTable(equations: { text: string; number: string }[], ctx: Ctx): Table {
  const eqLeft = equationCellWidth(ctx.format);
  const eqRight = equationNumberCellWidth(ctx.format);
  const row = ({ text, number }: { text: string; number: string }) => {
    const { nodes, structured } = parseEquation(text);
    if (!structured) ctx.report.equationsAsText++;
    const math = el("m:oMath", mathNodes(nodes, ctx.format));
    return new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: eqLeft, type: WidthType.DXA },
          borders: NO_CELL_BORDERS,
          verticalAlign: VerticalAlignTable.CENTER,
          children: [new Paragraph({ style: STYLE.equation.id, alignment: AlignmentType.CENTER, children: [math as unknown as ParagraphChild] })],
        }),
        new TableCell({
          width: { size: eqRight, type: WidthType.DXA },
          borders: NO_CELL_BORDERS,
          verticalAlign: VerticalAlignTable.CENTER,
          children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [plain(number)] })],
        }),
      ],
    });
  };
  return new Table({
    width: { size: eqLeft + eqRight, type: WidthType.DXA },
    columnWidths: [eqLeft, eqRight],
    layout: TableLayoutType.FIXED,
    borders: TableBorders.NONE,
    rows: equations.map(row),
  });
}

// ─── Tables (T1-T8) ──────────────────────────────────────────────────────────

/**
 * "Table 4.1: Title" with a colon, whatever separator the model used; numbered here when it had none.
 * A journal paper writes "Table 1. Title." instead, as the founder's accepted papers do (`journal`).
 */
export function tableCaptionText(caption: string | null, label: string, kind: "Table" | "Figure", journal = false): { text: string; generated: boolean } {
  const re = new RegExp(`^\\**\\s*${kind === "Table" ? "Table" : "Fig(?:ure|\\.)?"}\\s+(\\d+(?:\\.\\d+)?)\\s*[:.\\-–—]?\\s*(.*?)\\s*\\**$`, "i");
  const m = caption ? re.exec(caption.trim()) : null;
  const shape = (n: string, title: string) =>
    journal ? `${kind} ${n}.${title ? ` ${title.replace(/[.:;,\s]+$/, "")}.` : ""}` : `${kind} ${n}${title ? `: ${title}` : ""}`;
  if (m) return { text: shape(m[1], m[2].trim()), generated: false };
  const title = (caption ?? "").replace(/^\**|\**$/g, "").trim();
  return { text: shape(label, title), generated: true };
}

const isNumeric = (s: string) => /^[\s(]*[-−+]?[\d.,]+%?\**[)\s]*$/.test(s) || /^[\d.,]+\s*\([\d.,]+%?\)$/.test(s);

/**
 * Column widths that follow the content: a short "S/N" or "Mean" column stays
 * narrow and a long "Specification" column gets the room (each between 1 and
 * 4.5 times its share of the longest words).
 */
function columnWidths(rows: string[][], columns: number, within: number): number[] {
  const cellsOf = (c: number) => rows.map((r) => (r[c] ?? "").trim());
  const weight = Array.from({ length: columns }, (_, c) => {
    const cells = cellsOf(c);
    const longest = Math.max(4, ...cells.map((t) => t.length));
    const longestWord = Math.max(3, ...cells.flatMap((t) => t.split(/\s+/).map((w) => w.length)));
    return Math.min(Math.max(longest, longestWord * 1.5), 45);
  });
  const total = weight.reduce((a, w) => a + w, 0);
  const widths = weight.map((w) => Math.max(700, Math.floor((w / total) * within)));
  // A column is never narrower than its longest unbreakable word or figure: "130,264,639" must not break as
  // "130,264,63 / 9". Word used to widen such columns itself when it opened the file; LibreOffice (the PDF
  // converter) and other readers use the widths as written (found 19 Dec 2026, the ENT balance sheet). The
  // columns that can wrap (long labels) give up the room, never below their own longest word.
  const minWidth = Array.from({ length: columns }, (_, c) => {
    const word = Math.max(3, ...cellsOf(c).flatMap((t) => t.split(/\s+/).map((w) => w.length)));
    return Math.min(TWIPS_PER_CHAR * word + CELL_PADDING_TWIPS, Math.floor(within / columns) * 2);
  });
  const short = widths.map((w, c) => Math.max(0, minWidth[c] - w));
  const needed = short.reduce((a, n) => a + n, 0);
  if (needed > 0) {
    const slack = widths.map((w, c) => Math.max(0, w - minWidth[c]));
    const totalSlack = slack.reduce((a, s) => a + s, 0);
    const give = Math.min(needed, totalSlack);
    for (let c = 0; c < columns; c++) {
      if (short[c] > 0) widths[c] += Math.floor((short[c] / needed) * give);
      else if (totalSlack > 0) widths[c] -= Math.ceil((slack[c] / totalSlack) * give);
    }
  }
  const over = widths.reduce((a, w) => a + w, 0) - within;
  if (over > 0) {
    const widest = widths.indexOf(Math.max(...widths));
    widths[widest] -= over;
  }
  return widths;
}

/** About one character of 12 pt Times New Roman (digits are half an em: 120 twips) and a cell's left + right padding. */
const TWIPS_PER_CHAR = 125;
const CELL_PADDING_TWIPS = 250;

export function dataTable(block: Extract<Block, { kind: "table" }>, label: string, ctx: Ctx, chapterReport: ChapterReport): (Paragraph | Table)[] {
  const journal = ctx.format.journal;
  const caption = tableCaptionText(block.caption, label, "Table", journal);
  if (caption.generated) chapterReport.warnings.push(`Table ${label} had no caption; one was added.`);
  const threeLine = ctx.format.threeLineTables;
  const width = Math.max(1, block.header.length, ...block.rows.map((r) => r.length));
  const within = columnWidth(ctx.format);
  const colWidths = columnWidths([block.header, ...block.rows], width, within);
  // A report keeps a table of 40 rows or fewer on one page. A journal table may continue into the next
  // column under its repeated header row, as the accepted papers' tables do: held whole, a tall table
  // jumped to the next page and left a hole under the text (EC-00035, 3 Dec 2026).
  const keepTogether = !journal && block.rows.length <= 40;

  const cell = (text: string, col: number, header: boolean, lastRow: boolean) =>
    new TableCell({
      width: { size: colWidths[col], type: WidthType.DXA },
      margins: { left: 80, right: 80, top: 0, bottom: 0 },
      ...(threeLine
        ? { borders: header ? { top: RULE, bottom: RULE, left: NONE_BORDER, right: NONE_BORDER } : { left: NONE_BORDER, right: NONE_BORDER } }
        : {}),
      verticalAlign: VerticalAlignTable.CENTER,
      children: [
        new Paragraph({
          style: STYLE.tableText.id,
          alignment: col > 0 && (header || isNumeric(text)) ? AlignmentType.CENTER : AlignmentType.LEFT,
          // A journal table's source line stays with its last row (EC-00035's Table 3 lost it to the next column).
          keepNext: keepTogether
            ? !lastRow
            : // A journal table: its header row stays with the first row, its last row with its source line.
              journal && ((header && !lastRow) || (lastRow && Boolean(block.source))),
          keepLines: true,
          // A journal table breathes a little inside each cell, as the founder's papers do.
          ...(journal ? { spacing: { before: 40, after: 40 } } : {}),
          children: runsFor(text, ctx, { inTable: true, bold: header }),
        }),
      ],
    });

  const pad = (r: string[]) => [...r, ...Array(Math.max(0, width - r.length)).fill("")];
  const rows = [
    new TableRow({ tableHeader: true, cantSplit: true, children: pad(block.header).map((t, c) => cell(t, c, true, block.rows.length === 0)) }),
    ...block.rows.map((r, i) => new TableRow({ cantSplit: true, children: pad(r).map((t, c) => cell(t, c, false, i === block.rows.length - 1)) })),
  ];

  const table = new Table({
    width: { size: colWidths.reduce((a, w) => a + w, 0), type: WidthType.DXA },
    columnWidths: colWidths,
    alignment: AlignmentType.CENTER,
    borders: threeLine
      ? { top: RULE, bottom: RULE, left: NONE_BORDER, right: NONE_BORDER, insideHorizontal: NONE_BORDER, insideVertical: NONE_BORDER }
      : { top: RULE, bottom: RULE, left: RULE, right: RULE, insideHorizontal: RULE, insideVertical: RULE },
    rows,
  });

  const out: (Paragraph | Table)[] = [
    new Paragraph({
      style: STYLE.tableCaption.id,
      keepNext: true,
      ...(journal ? { spacing: { before: 160, after: 60 } } : {}),
      children: runsFor(caption.text, ctx, { bold: true }),
    }),
    table,
  ];
  if (block.source) {
    out.push(
      new Paragraph({
        alignment: journal ? AlignmentType.CENTER : AlignmentType.LEFT,
        ...(journal ? { spacing: { before: 40, after: 160 } } : {}),
        children: runsFor(`Source: ${block.source}`, ctx, { inTable: journal }),
      }),
    );
  } else if (journal) {
    out.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
  }
  return out;
}

// ─── Figures (FG1-FG6) ───────────────────────────────────────────────────────

export function figureBlock(block: Extract<Block, { kind: "figure" }>, label: string, ctx: Ctx, chapterReport: ChapterReport): Paragraph[] {
  const description = /\[FIGURE PLACEHOLDER:\s*([^\]]*)\]/i.exec(block.placeholder)?.[1]?.trim() ?? "";
  const caption = tableCaptionText(block.caption ?? (description ? `Figure ${label}: ${description}` : null), label, "Figure");
  if (!block.caption) chapterReport.warnings.push(`Figure ${label} had no caption; ${block.image ? "a number was given to it" : "one was made from the placeholder"}.`);
  // Chapter review: a picture from the approved upload, at the size the specialist gave it (capped to the page).
  const picture = block.image ? ctx.media?.get(block.image.key) : undefined;
  if (block.image && !picture) chapterReport.warnings.push(`Figure ${label}: the picture could not be loaded, so a placeholder stands in its place.`);
  const figure = picture
    ? new Paragraph({
        alignment: AlignmentType.CENTER,
        keepNext: true,
        children: [new ImageRun({ type: picture.type, data: picture.data, transformation: { width: block.image!.width, height: block.image!.height } })],
      })
    : new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [plain(block.image ? "[FIGURE PLACEHOLDER: picture missing]" : block.placeholder)] });
  const out = [figure, new Paragraph({ style: STYLE.figureCaption.id, children: runsFor(caption.text, ctx, { bold: true }) })];
  if (block.source) out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: runsFor(`Source: ${block.source}`, ctx) }));
  return out;
}

// ─── Chapters ────────────────────────────────────────────────────────────────

function chapterContent(chapter: { number: number; text: string }, first: boolean, ctx: Ctx): (Paragraph | Table)[] {
  const parsed = parseChapter(chapter.text, chapter.number);
  const title = upperH1(parsed.title ?? chapterTitle(ctx.mode, chapter.number, ctx.thematic));
  const chapterReport: ChapterReport = {
    number: chapter.number,
    title,
    equations: 0,
    tables: 0,
    figures: 0,
    placeholders: findPlaceholders(chapter.text),
    warnings: [...parsed.warnings],
  };
  ctx.report.chapters.push(chapterReport);

  // EQ4: the assembly numbers equations chapter.n in order; the model's numbers map onto them for in-text references.
  const numberMap = new Map<string, string>();
  let eq = 0;
  for (const b of parsed.blocks) {
    if (b.kind !== "equation") continue;
    eq++;
    if (b.modelNumber && !numberMap.has(b.modelNumber)) numberMap.set(b.modelNumber, `${chapter.number}.${eq}`);
  }

  const out: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      pageBreakBefore: !first,
      children: [plain(`CHAPTER ${chapterWord(chapter.number)}`, { bold: true }), new TextRun({ text: title, bold: true, break: 1 })],
    }),
  ];

  let equationNo = 0;
  let tableNo = 0;
  let figureNo = 0;
  // MODE_A: a chapter written in parts carries one [ENDNOTES] block per part; they are shown as one list at its end.
  const chapterNotes: string[] = [];
  // Word joins two tables that touch into one: keep a paragraph between any two (a blank line, 2.0 like the rest).
  const push = (...items: (Paragraph | Table)[]) => {
    for (const item of items) {
      if (item instanceof Table && out[out.length - 1] instanceof Table) out.push(new Paragraph({ children: [] }));
      out.push(item);
    }
  };
  for (let i = 0; i < parsed.blocks.length; i++) {
    const block = parsed.blocks[i];
    switch (block.kind) {
      case "heading": {
        const cased = casedHeading(block.text, block.level === 2 ? 2 : 3, ctx);
        if (cased !== block.text) ctx.report.headingsRecased++;
        push(new Paragraph({ heading: block.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3, children: runsFor(cased, ctx, { bold: true }) }));
        break;
      }
      case "paragraph":
        push(new Paragraph({ children: runsFor(renumberEquationRefs(block.text, numberMap), ctx, { prose: true }) }));
        break;
      case "list":
        for (const item of block.items) {
          push(
            new Paragraph({
              indent: { left: 360, hanging: 360 },
              children: [plain(`${item.marker} `), ...runsFor(renumberEquationRefs(item.text, numberMap), ctx, { prose: true })],
            }),
          );
        }
        break;
      case "equation": {
        const run: { text: string; number: string }[] = [];
        for (let k = i; k < parsed.blocks.length; k++) {
          const b = parsed.blocks[k];
          if (b.kind !== "equation") break;
          equationNo++;
          chapterReport.equations++;
          run.push({ text: b.text, number: `${chapter.number}.${equationNo}` });
          i = k;
        }
        push(equationTable(run, ctx));
        break;
      }
      case "table":
        tableNo++;
        chapterReport.tables++;
        push(...dataTable(block, `${chapter.number}.${tableNo}`, ctx, chapterReport));
        break;
      case "figure":
        figureNo++;
        chapterReport.figures++;
        push(...figureBlock(block, `${chapter.number}.${figureNo}`, ctx, chapterReport));
        break;
      case "endnotes":
        if (ctx.placement === "MODE_A") {
          chapterNotes.push(...block.lines);
          break;
        }
        push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [plain(PAGE_TITLES.endnotes, { bold: true })] }));
        for (const line of block.lines) push(new Paragraph({ children: runsFor(line, ctx) }));
        break;
    }
  }
  if (chapterNotes.length) {
    push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [plain(PAGE_TITLES.endnotes, { bold: true })] }));
    for (const line of chapterNotes) push(new Paragraph({ indent: { left: 360, hanging: 360 }, children: runsFor(line, ctx) }));
  }
  return out;
}

/**
 * MODE_C: the footnote parts Word puts at the foot of each page, keyed by the
 * number the marker in the body carries.
 */
function footnoteParts(found: CollectedFootnotes, ctx: Ctx): Record<string, { children: Paragraph[] }> {
  const parts: Record<string, { children: Paragraph[] }> = {};
  for (const n of found.notes) {
    // The footnote's own reference mark is written by Word; the text follows it after a space.
    parts[String(n.number)] = { children: [new Paragraph({ style: "FootnoteText", children: [plain(" "), ...runsFor(n.text, { ...ctx, footnotes: false })] })] };
  }
  return parts;
}

/** What the specialist and the COO are told about the footnotes that were set. */
function reportFootnotes(found: CollectedFootnotes, report: AssemblyReport): void {
  report.footnotes = { built: found.notes.length, dangling: found.dangling.length, unused: found.unused.length, repeated: found.repeated };
  if (found.notes.length) report.notes.push(NALT_TEXT.footnotesBuilt(found.notes.length));
  if (found.dangling.length) report.notes.push(`${NALT_TEXT.footnoteDangling(found.dangling.length)} ${found.dangling.slice(0, 8).join("; ")}.`);
  if (found.unused.length) report.notes.push(`${NALT_TEXT.footnoteUnused(found.unused.length)} ${found.unused.slice(0, 8).join("; ")}.`);
}

/** MODE_B: the report's one numbered list of notes, on its own page before the References. */
function endnotesPages(notes: CollectedEndnotes["notes"], ctx: Ctx): Paragraph[] {
  return [
    new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [plain(PAGE_TITLES.documentEndnotes, { bold: true })] }),
    ...notes.map((n) => new Paragraph({ indent: { left: 360, hanging: 360 }, children: [plain(`${n.number}. `), ...runsFor(n.text, ctx)] })),
  ];
}

// ─── References (R1-R6) ──────────────────────────────────────────────────────

/** The approved style as one the list formatter knows; anything it cannot set is noted for the specialist. */
function listStyleFor(key: string): { style: ListStyle; note: string | null } {
  switch (key) {
    case "APA_7TH":
    case "APA_6TH":
    case "HARVARD":
    case "IEEE":
    case "MLA":
    case "CHICAGO":
      return { style: key, note: null };
    case "CHICAGO_AUTHOR_DATE":
    case "CHICAGO_NOTES_BIBLIOGRAPHY":
      return { style: "CHICAGO", note: null };
    case "NALT":
      return { style: "NALT", note: null };
    case "NMCN":
      return { style: "APA_7TH", note: null }; // the NMCN profile references in APA 7th
    default: {
      const label = (STYLE_LABEL as Record<string, string>)[key] ?? key;
      return { style: "APA_7TH", note: `The approved referencing style (${label}) has no list layout yet, so the References are set in APA 7th for the specialist to adjust.` };
    }
  }
}

export function referencesPages(
  input: AssemblyInput,
  ctx: Ctx,
  citedInNotes: ReadonlySet<DocReference> = new Set(),
  opts: { omitWhenEmpty?: boolean; pageBreak?: boolean } = {},
): Paragraph[] {
  const { style, note } = listStyleFor(input.referencingStyle);
  if (note) ctx.report.notes.push(note);
  const numbered = style === "IEEE";
  // Founder's call (D7): only works cited in the chapters. A numbered style (IEEE) cites by number, so its list is kept whole.
  // Note-style chapters (MODE_A/B) cite in their notes rather than as (Author, Year): those works count as cited too.
  const inText = numbered
    ? { cited: input.references, uncited: [] as DocReference[], unmatched: [] as string[] }
    : citedReferences(input.references, input.chapters.map((c) => c.text));
  const cited = citedInNotes.size ? input.references.filter((r) => inText.cited.includes(r) || citedInNotes.has(r)) : inText.cited;
  const uncited = input.references.filter((r) => !cited.includes(r));
  const unmatched = inText.unmatched;
  if (numbered) ctx.report.notes.push("IEEE numbers references in the order they are first cited; this list holds every verified reference alphabetically, so renumber it to match the chapters.");
  const entries = formattedReferences(cited, style);
  ctx.report.references = {
    style: input.referencingStyle,
    listedAs: style,
    listed: entries.length,
    leftOut: uncited.length,
    unmatchedCitations: unmatched,
  };
  const referenceParagraphs = entries.map(({ segs }) => {
    const italic = italiciseEtAl(segs.map((s) => ({ text: s.text, ...(s.italics ? { italics: true } : {}) })));
    ctx.report.etAl += italic.filter((s) => s.italics && s.text === "et al.").length;
    return new Paragraph({ style: STYLE.reference.id, children: italic.map((s) => textRun(s)) });
  });
  // NALT: a BIBLIOGRAPHY, on a fresh page, split into primary and secondary sources.
  if (ctx.nalt) return naltBibliography(referenceParagraphs, ctx, input.references, opts);
  // A single chapter that cites nothing gets no empty References page (R1 would fail it for having no entries).
  if (opts.omitWhenEmpty && entries.length === 0) return [];
  return [
    new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: opts.pageBreak !== false, children: [plain(PAGE_TITLES.references, { bold: true })] }),
    ...referenceParagraphs,
  ];
}

/**
 * NALT's bibliography: the primary sources read back out of the report's own
 * footnotes (statutes, treaties, cases and resolutions are cited nowhere else),
 * then the verified secondary works. Each part only appears when the report
 * cites something that belongs in it.
 */
function naltBibliography(secondaryParagraphs: Paragraph[], ctx: Ctx, references: DocReference[], opts: { omitWhenEmpty?: boolean }): Paragraph[] {
  const primary = ctx.footnoteTexts ? primarySourcesFrom(ctx.footnoteTexts) : null;
  const hasPrimary = Boolean(primary?.groups.length);
  if (opts.omitWhenEmpty && !hasPrimary && secondaryParagraphs.length === 0) return [];
  const out: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [plain(NALT_BIBLIOGRAPHY_TITLE, { bold: true })] }),
  ];
  if (primary && hasPrimary) {
    out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [plain(NALT_BIBLIOGRAPHY_PARTS[0].title, { bold: true })] }));
    for (const { group, entries } of primary.groups) {
      out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [plain(group, { bold: true })] }));
      for (const entry of entries) out.push(new Paragraph({ style: STYLE.sourceEntry.id, children: runsFor(entry, { ...ctx, footnotes: false }) }));
    }
  }
  if (secondaryParagraphs.length) {
    // With no primary sources to separate them from, the works stand under BIBLIOGRAPHY alone.
    if (hasPrimary) out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [plain(NALT_BIBLIOGRAPHY_PARTS[1].title, { bold: true })] }));
    out.push(...secondaryParagraphs);
  }
  // A secondary work cited in a footnote that is not on the verified list cannot be formatted for the
  // bibliography without inventing its publisher, so the specialist is told which ones to add by hand.
  const missing = (primary?.secondary ?? []).filter((entry) => referencesForNote(references, entry).length === 0);
  if (missing.length) {
    ctx.report.notes.push(
      `${String(missing.length)} work(s) cited in the footnotes are not on the verified reference list, so they are not in the bibliography. Add them under Secondary Sources: ${missing.slice(0, 6).join("; ")}${missing.length > 6 ? "; …" : ""}.`,
    );
  }
  return out;
}

// ─── Preliminary pages (the founder's template) ──────────────────────────────

/** "OCTOBER, 2026". */
const submissionDate = (d: Date) => {
  const [month, year] = d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Africa/Lagos" }).split(" ");
  return `${month.toUpperCase()}, ${year}`;
};
/**
 * D7b: the details on the preliminary pages the order did not supply, in the
 * words the Report tab shows (the same rules preliminaryChildren uses to put a
 * placeholder in their place). They are edited on the project's Edit intake page.
 */
export function prelimIntakeGaps(input: Pick<AssemblyInput, "student" | "supervisor" | "hod" | "dedication">): string[] {
  const gaps: string[] = [];
  if (!input.student.matric?.trim()) gaps.push("Matric number");
  if (!input.supervisor?.trim()) gaps.push("Supervisor's name");
  if (!input.hod?.trim()) gaps.push("Head of Department's name");
  const custom = input.dedication.type === "Custom" || (!input.dedication.type && input.dedication.details);
  // The level is irrelevant here: this asks whether the type is one we have wording for, and the
  // three keys (God, Family, Both) are the same at every level.
  const dedicated = custom ? Boolean(input.dedication.details?.trim()) : Boolean(PRELIM_TEXT.dedication()[input.dedication.type ?? ""]);
  if (!dedicated) gaps.push("Dedication");
  return gaps;
}

const orPlaceholder = (value: string | null | undefined, placeholder: string, ctx: Ctx) => {
  const v = value?.trim();
  if (v) return v;
  ctx.report.prelimPlaceholders.push(placeholder);
  return placeholder;
};

/**
 * Word fits about 25 double-spaced 12pt lines on an A4 page with 1 inch margins.
 * The cover and title page are laid out with blank lines, as in the template, and
 * kept to 24 so a long title never pushes them onto a second page.
 */
const PAGE_LINES = 24;
/** Lines a centred bold capital line takes: about 58 characters fit across the page. */
const linesFor = (text: string) => Math.max(1, Math.ceil(text.length / 58));
const blanks = (n: number) => Array.from({ length: Math.max(0, n) }, blank);
const boldCentred = (text: string) => centred([plain(text, { bold: true })]);
/**
 * A line of the cover or the title page: always in capitals, whatever the client typed on the form
 * ("23/sci01/093" prints 23/SCI01/093; founder, 10 Dec 2026). Only the submission statement keeps the
 * degree's own abbreviation ("B.Sc"), which PRELIM_TEXT.submission already sets.
 */
const capsCentred = (text: string) => boldCentred(text.toUpperCase());

/** The matric number as every page prints it: in capitals, as the cover and title page show it. */
export const matricAsPrinted = (matric: string | null | undefined): string | null => (matric?.trim() ? matric.trim().toUpperCase() : null);

/** Cover (template): the topic at the top, the name and matric number in the middle, the date at the foot. No number is shown. */
function coverPage(input: AssemblyInput, matric: string): Paragraph[] {
  const title = input.title.toUpperCase();
  const free = PAGE_LINES - linesFor(title) - 3;
  const top = Math.min(10, Math.ceil(free / 2));
  return [
    capsCentred(title),
    ...blanks(top),
    capsCentred(input.student.name),
    capsCentred(matric),
    ...blanks(Math.min(10, free - top)),
    capsCentred(submissionDate(input.submission)),
  ];
}

/** Title page (template): topic, BY, name and matric number, the submission statement, the supervisor, the date. It shows page ii. */
function titlePage(input: AssemblyInput, degree: string, matric: string, supervisor: string): Paragraph[] {
  const title = input.title.toUpperCase();
  const statement = PRELIM_TEXT.submission(
    input.department.replace(/^department of\s+/i, "") || "[DEPARTMENT]",
    input.faculty.replace(/^faculty of\s+/i, "") || "[FACULTY]",
    input.university || "[UNIVERSITY]",
    degree,
    input.degreeLevel,
  );
  // The template's gaps: 6 blank lines after the topic, 3 after the matric number, 3 after the statement, 3 after the supervisor.
  const gaps = [6, 3, 3, 3];
  const co = (input.coSupervisors ?? []).map(PRELIM_TEXT.coSupervisedBy);
  let over = linesFor(title) + 3 + linesFor(statement) + 2 + co.reduce((a, t) => a + linesFor(t), 0) + gaps.reduce((a, g) => a + g, 0) - PAGE_LINES;
  for (let i = 0; over > 0 && i < 20; i++) {
    const k = gaps[0] > 2 ? 0 : gaps.findIndex((g) => g > 1);
    if (k === -1) break;
    gaps[k]--;
    over--;
  }
  return [
    capsCentred(title),
    ...blanks(gaps[0]),
    capsCentred(PRELIM_TEXT.by),
    capsCentred(input.student.name),
    capsCentred(matric),
    ...blanks(gaps[1]),
    boldCentred(statement),
    ...blanks(gaps[2]),
    capsCentred(PRELIM_TEXT.supervisedBy(supervisor)),
    ...co.map(capsCentred),
    ...blanks(gaps[3]),
    capsCentred(submissionDate(input.submission)),
  ];
}

/** The right-hand line (the date line): 28 underscores ending at the right margin. */
const DATE_LINE_WIDTH = 3360;
const signatureTab = (p: FormatProfile) => p.textWidth - DATE_LINE_WIDTH;
/** "Date" sits centred under the date line (founder, 27 Sept). */
const dateCentreTab = (p: FormatProfile) => p.textWidth - DATE_LINE_WIDTH / 2;

/** One row of a signature block: the left text, and the right text on the date line (starting there, or centred under it). */
function signatureRow(left: string, right: string, opts: { leftBold?: boolean; centreRight?: boolean; format?: FormatProfile } = {}): Paragraph {
  // Certification is a preliminary page, which only a report has, so the format defaults to the
  // report's; a journal paper never reaches here (`prelims: false`).
  const p = opts.format ?? FYP_PROFILE;
  return new Paragraph({
    tabStops: [opts.centreRight ? { type: TabStopType.CENTER, position: dateCentreTab(p) } : { type: TabStopType.LEFT, position: signatureTab(p) }],
    keepNext: true,
    keepLines: true,
    children: [plain(left, opts.leftBold ? { bold: true } : {}), new TextRun({ children: [new Tab(), right] })],
  });
}

/** A signature line with a date line beside it, the name (bold) with "Date" centred under the date line, then the role. */
function signatureBlock(name: string, role: string | null): Paragraph[] {
  return [
    signatureRow(PRELIM_TEXT.signatureLine, PRELIM_TEXT.signatureLine),
    signatureRow(name, PRELIM_TEXT.date, { leftBold: true, centreRight: true }),
    ...(role ? [new Paragraph({ children: [plain(role)] })] : []),
  ];
}

/** A justified 12pt line of body text holds at least 85 characters. */
const BODY_LINE_CHARS = 85;

/**
 * The certification's signature blocks: the supervisor, each co-supervisor on their own line, the HOD
 * and the External Examiner. The template leaves 3 blank lines above the first and 2 above each of the
 * others; with co-supervisors they close up evenly, so the page stays one page.
 */
function certificationBlocks(statement: string, supervisor: string, coSupervisors: string[], hod: string): Paragraph[] {
  const blocks = [
    signatureBlock(supervisor, PRELIM_TEXT.projectSupervisor),
    ...coSupervisors.map((name) => signatureBlock(name, PRELIM_TEXT.coSupervisor)),
    signatureBlock(hod, PRELIM_TEXT.headOfDepartment),
    signatureBlock(PRELIM_TEXT.externalExaminer, null),
  ];
  const gaps: number[] = blocks.map((_b, i) => (i === 0 ? 3 : 2));
  if (coSupervisors.length) {
    let over = 1 + Math.ceil(statement.length / BODY_LINE_CHARS) + blocks.reduce((a, b) => a + b.length, 0) + gaps.reduce((a, g) => a + g, 0) - PAGE_LINES;
    for (; over > 0 && Math.max(...gaps) > 0; over--) gaps[gaps.indexOf(Math.max(...gaps))]--;
  }
  return blocks.flatMap((b, i) => [...blanks(gaps[i]), ...b]);
}

/**
 * The dedication. The names the client gave for "To my family" are printed ("my father, Mr Okafor");
 * until 15 Dec 2026 the form asked for them and the page said "my family" regardless.
 */
export function dedicationLine(dedication: AssemblyInput["dedication"], level?: DegreeLevel): string | null {
  const details = dedication.details?.trim() ?? "";
  if (dedication.type === "Custom" || (!dedication.type && details)) return details || null;
  const standard = PRELIM_TEXT.dedication(level)[dedication.type ?? ""] ?? null;
  if (!standard || !details || dedication.type === "God") return standard;
  // A whole sentence of their own is their wording, kept as it is.
  if (details.length > 160 || /[.!?]\s+\S{3,}\s+\S/.test(details.replace(/\b(?:Mr|Mrs|Miss|Ms|Dr|Prof|Engr|Barr|Rev|Chief)\.\s+/gi, "")) || /\bdedicated?\b/i.test(details)) return details;
  const who = details.replace(/^to\s+/i, "").replace(/^My\b/, "my").replace(/[\s.,]+$/, "");
  if (/\b(?:god|allah|jesus|christ)\b/i.test(who)) return PRELIM_TEXT.dedicatedTo(who, level);
  return standard.replace("my family", () => who);
}

/** TOC1-TOC5: the table of contents, a real field over Heading 1-3, no dotted leaders (finalizeDocx pre-fills it). */
function contentsPage(pageBreakBefore = true): (Paragraph | TableOfContents)[] {
  return [
    pageTitle(PAGE_TITLES.contents, pageBreakBefore),
    new TableOfContents(PAGE_TITLES.contents, { headingStyleRange: "1-3", hyperlink: true, hideTabAndPageNumbersInWebView: true, useAppliedParagraphOutlineLevel: true }),
  ];
}

function preliminaryChildren(input: AssemblyInput, ctx: Ctx, counts: { tables: number; figures: number; appendices: number }): (Paragraph | Table | TableOfContents)[] {
  const degree = getDegreeFromDepartment(input.department, { faculty: input.faculty, institution: input.university, level: input.degreeLevel });
  const matric = orPlaceholder(matricAsPrinted(input.student.matric), PRELIM_TEXT.matricPlaceholder, ctx);
  const supervisor = orPlaceholder(input.supervisor, PRELIM_TEXT.supervisorPlaceholder, ctx);
  const hod = orPlaceholder(input.hod, PRELIM_TEXT.hodPlaceholder, ctx);
  const dept = input.department.replace(/^department of\s+/i, "");
  const faculty = input.faculty.replace(/^faculty of\s+/i, "");

  const dedicationText = orPlaceholder(dedicationLine(input.dedication, input.degreeLevel), PRELIM_TEXT.dedicationPlaceholder, ctx);
  const coSupervisors = input.coSupervisors ?? [];
  const certification = PRELIM_TEXT.certification(input.title, input.student.name, matric, dept, faculty, input.university, degree, input.degreeLevel, coSupervisors.length > 0);

  // D10: the acknowledgement, abstract and list of abbreviations use the stored
  // agent output when the PreliminaryPages row exists; otherwise the founder's
  // placeholders remain in the document, exactly as before D10, and are recorded
  // in report.prelimPlaceholders. A stored section that came back empty keeps its placeholder too.
  const stored = input.preliminary ?? null;
  const ackText = stored?.acknowledgement.trim() ?? "";
  const abstractText = stored?.abstract.trim() ?? "";
  if (!ackText) ctx.report.prelimPlaceholders.push(PRELIM_TEXT.acknowledgementPlaceholder);
  if (!abstractText) ctx.report.prelimPlaceholders.push(PRELIM_TEXT.abstractPlaceholder);
  if (!stored) ctx.report.prelimPlaceholders.push(PRELIM_TEXT.abbreviationsPlaceholder);

  const ackParagraphs = ackText
    ? paragraphsFrom(ackText, ctx)
    : [new Paragraph({ children: [plain(PRELIM_TEXT.acknowledgementPlaceholder)] })];
  // The abstract is single spaced (NALT, the law benchmark, the founder): its own style, which S1 allows.
  const abstractParagraphs = abstractText
    ? paragraphsFrom(abstractText, ctx, STYLE.abstractText.id)
    : [new Paragraph({ style: STYLE.abstractText.id, children: [plain(PRELIM_TEXT.abstractPlaceholder)] })];

  const out: (Paragraph | Table | TableOfContents)[] = [
    ...titlePage(input, degree, matric, supervisor),

    pageTitle(PAGE_TITLES.declaration),
    new Paragraph({ children: runsFor(PRELIM_TEXT.declaration(input.title, dept, faculty, input.university, joinNames([supervisor, ...coSupervisors]), input.degreeLevel), ctx) }),
    ...blanks(2),
    ...signatureBlock(input.student.name, null),
    new Paragraph({ children: [plain(matric)] }),

    pageTitle(PAGE_TITLES.certification),
    new Paragraph({ children: runsFor(certification, ctx) }),
    ...certificationBlocks(certification, supervisor, coSupervisors, hod),

    // Justified, not centred (founder's template).
    pageTitle(PAGE_TITLES.dedication),
    new Paragraph({ children: runsFor(dedicationText, ctx) }),

    pageTitle(PAGE_TITLES.acknowledgement),
    ...ackParagraphs,
    ...(input.acknowledgementNote?.trim() && !ackText
      ? [new Paragraph({ children: [plain(PRELIM_TEXT.acknowledgementFromOrder(input.acknowledgementNote.trim()))] })]
      : []),

  ];

  const abstractPages = [pageTitle(PAGE_TITLES.abstract), ...abstractParagraphs];
  const listOfTables = counts.tables > 0 ? [pageTitle(PAGE_TITLES.tables), new TableOfContents(PAGE_TITLES.tables, { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(STYLE.tableCaption.name, 1)] })] : [];
  const listOfFigures = counts.figures > 0 ? [pageTitle(PAGE_TITLES.figures), new TableOfContents(PAGE_TITLES.figures, { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(STYLE.figureCaption.name, 1)] })] : [];
  // LA1-LA3: a report with appendices lists them, built from the Appendix Heading style, no leaders.
  const listOfAppendices = counts.appendices > 0 ? [pageTitle(LIST_OF_APPENDICES), new TableOfContents(LIST_OF_APPENDICES, { hyperlink: true, hideTabAndPageNumbersInWebView: true, stylesWithLevels: [new StyleLevel(APPENDIX_STYLE.name, 1)] })] : [];
  const abbreviations: (Paragraph | Table)[] = [pageTitle(PAGE_TITLES.abbreviations)];
  if (stored && stored.abbreviations.length > 0) {
    abbreviations.push(abbreviationsTable(stored.abbreviations));
  } else if (stored && stored.abbreviations.length === 0) {
    // D10: the scanner found nothing worth listing (or Claude expanded none confidently).
    abbreviations.push(new Paragraph({ children: [plain(PRELIM_TEXT.noAbbreviations)] }));
  } else {
    abbreviations.push(new Paragraph({ children: [plain(PRELIM_TEXT.abbreviationsPlaceholder)] }));
  }
  const contents = contentsPage();

  if (ctx.nalt) {
    // NALT's order: the table of contents, then the lists, and the ABSTRACT is the last
    // preliminary page before Chapter One. A law report carries a list of cases and a list of
    // statutes, treaties and international instruments, read back out of the footnotes it cites.
    out.push(...contents, ...naltSourceLists(ctx), ...listOfTables, ...listOfFigures, ...listOfAppendices, ...abbreviations, ...abstractPages);
    return out;
  }
  // The founder's template: the abstract after the acknowledgement and the Table of Contents last.
  out.push(...abstractPages, ...listOfTables, ...listOfFigures, ...listOfAppendices, ...abbreviations, ...contents);
  return out;
}

/**
 * NALT's LIST OF CASES and LIST OF STATUTES, TREATIES AND INTERNATIONAL
 * INSTRUMENTS: the full citation of every primary source the footnotes cite,
 * alphabetical, with no page numbers (as the benchmark long essay sets them).
 * A report that cites none gets neither page.
 */
function naltSourceLists(ctx: Ctx): (Paragraph | Table)[] {
  if (!ctx.footnoteTexts?.length) return [];
  const primary = primarySourcesFrom(ctx.footnoteTexts);
  const group = (name: PrimaryGroup) => primary.groups.find((g) => g.group === name)?.entries ?? [];
  const cases = group("Cases");
  const instruments = [...group("Treaties and International Instruments"), ...group("Statutes and Subsidiary Legislation")].sort((a, b) => a.replace(/\*/g, "").localeCompare(b.replace(/\*/g, "")));
  const out: (Paragraph | Table)[] = [];
  const list = (title: string, entries: string[]) => {
    if (!entries.length) return;
    out.push(pageTitle(title));
    for (const entry of entries) out.push(new Paragraph({ style: STYLE.sourceEntry.id, children: runsFor(entry, { ...ctx, footnotes: false }) }));
  };
  list(PAGE_TITLES.cases, cases);
  list(PAGE_TITLES.statutes, instruments);
  return out;
}

/** D10: prose paragraphs from a Claude-written body. Preserves blank-line breaks. */
function paragraphsFrom(body: string, ctx: Ctx, style?: string): Paragraph[] {
  const parts = body.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  const s = style ? { style } : {};
  if (parts.length === 0) return [new Paragraph({ ...s, children: [plain("")] })];
  return parts.map((p) => new Paragraph({ ...s, children: runsFor(p, ctx, { prose: true }) }));
}

/** D10: two-column list of abbreviations, alphabetical, no header row (matches the founder's template). */
function abbreviationsTable(rows: { token: string; expansion: string }[]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    },
    rows: rows.map(
      (r) =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({ width: { size: 25, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [plain(r.token, { bold: true })] })] }),
            new TableCell({ width: { size: 75, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [plain(r.expansion)] })] }),
          ],
        }),
    ),
  });
}

// ─── The document ────────────────────────────────────────────────────────────

export function profileFor(input: Pick<AssemblyInput, "section" | "documentFormat" | "paper">): AssemblyProfile {
  return formatProfileFor(input).id;
}

/** The figures that format is built to: page, margins, sizes, spacing, columns, equation numbers. */
export function formatFor(input: Pick<AssemblyInput, "section" | "documentFormat" | "paper">): FormatProfile {
  return formatProfileFor(input);
}

/**
 * What comes before the chapters. "full" = every preliminary page (the complete
 * report); "cover-title" = the cover, the title page and the table of contents
 * (a merged range of chapters, founder 6-7 Dec 2026); "none" = straight into the first chapter.
 */
export type FrontPages = "full" | "cover-title" | "none";

/** The whole report from loaded input; no database. */
export function buildReportDocument(input: AssemblyInput, opts: { front?: FrontPages } = {}): { doc: Document; report: AssemblyReport } {
  const front: FrontPages = opts.front ?? (input.includePrelims ? "full" : "none");
  const report: AssemblyReport = {
    profile: profileFor(input),
    chapters: [],
    prelimPlaceholders: [],
    etAl: 0,
    dashesFixed: 0,
    headingsRecased: 0,
    equationsAsText: 0,
    references: { style: input.referencingStyle, listedAs: input.referencingStyle, listed: 0, leftOut: 0, unmatchedCitations: [] },
    notes: [],
  };
  const ctx: Ctx = {
    profile: report.profile,
    format: formatFor(input),
    report,
    properNouns: properNounsFrom(input.chapters.map((c) => c.text)),
    mode: input.mode,
    thematic: input.thematicTitles,
    placement: input.citationPlacement,
    media: input.media,
    footnotes: input.citationPlacement === "MODE_C",
    headings: headingProfileFor(input),
    nalt: followsNalt(input),
  };

  // MODE_C: every marker becomes a real Word footnote, numbered 1..N across the report (footnotes.ts).
  const footnotes = input.citationPlacement === "MODE_C" ? collectFootnotes(input.chapters) : null;
  if (footnotes) {
    reportFootnotes(footnotes, report);
    ctx.footnoteTexts = footnotes.notes;
  }
  // MODE_B: every chapter's note blocks become one numbered list at the end of the document (endnotes.ts).
  const endnotes = input.citationPlacement === "MODE_B" ? collectEndnotes(input.chapters) : null;
  if (endnotes) {
    if (endnotes.dangling.length) report.notes.push(`${endnotes.dangling.length} note marker(s) had no note and were taken out: ${endnotes.dangling.slice(0, 8).join("; ")}.`);
    if (endnotes.unused.length) report.notes.push(`${endnotes.unused.length} note(s) had no marker in the text and were left out: ${endnotes.unused.slice(0, 8).join("; ")}.`);
    if (endnotes.merged) report.notes.push(`${endnotes.merged} note(s) repeated word for word in another chapter or part were joined into one.`);
  }
  const citedInNotes = new Set<DocReference>();
  if (input.citationPlacement === "MODE_A" || input.citationPlacement === "MODE_B" || input.citationPlacement === "MODE_C") {
    let naming = 0;
    for (const ch of input.chapters) {
      for (const [entry, refs] of resolveNotes(analyseChapterNotes(ch.text), input.references)) {
        if (refs === "comment") continue;
        // A law report's statutes, treaties, cases and resolutions are primary sources: they are cited in
        // the footnotes and belong nowhere near the verified (secondary) reference list, so they are not
        // works "not on the list". Only an unmatched secondary work is worth telling the specialist about.
        if (refs.length === 0 && !(ctx.nalt && (primaryGroupOf(entry.text) || isShortForm(entry.text)))) naming++;
        refs.forEach((r) => citedInNotes.add(r));
      }
    }
    if (naming) report.notes.push(`${naming} note(s) name a work that is not on the verified reference list.`);
  }
  const bodyChapters = footnotes ? footnotes.chapters : endnotes ? endnotes.chapters : input.chapters;
  const appendices = reportAppendices(input);
  const body = [
    ...bodyChapters.flatMap((c, i) => chapterContent(c, i === 0, ctx)),
    ...(endnotes?.notes.length ? endnotesPages(endnotes.notes, ctx) : []),
    ...referencesPages(input, ctx, citedInNotes),
    ...appendixPages(appendices, input.annexures, ctx),
  ];
  const counts = { tables: report.chapters.reduce((n, c) => n + c.tables, 0), figures: report.chapters.reduce((n, c) => n + c.figures, 0), appendices: appendices.length };

  const page = (format: (typeof NumberFormat)[keyof typeof NumberFormat], start?: number) => ({
    size: ctx.format.page.size,
    margin: ctx.format.page.margin,
    pageNumbers: { ...(start ? { start } : {}), formatType: format },
  });

  const sections: ISectionOptions[] = [];
  if (front === "cover-title") {
    // Same numbering as the complete report: the cover counts as i and shows nothing, the title page shows ii.
    const degree = getDegreeFromDepartment(input.department, { faculty: input.faculty, institution: input.university, level: input.degreeLevel });
    const matric = orPlaceholder(matricAsPrinted(input.student.matric), PRELIM_TEXT.matricPlaceholder, ctx);
    const supervisor = orPlaceholder(input.supervisor, PRELIM_TEXT.supervisorPlaceholder, ctx);
    sections.push({
      properties: { page: page(NumberFormat.LOWER_ROMAN, 1) },
      footers: { default: emptyFooter() },
      children: coverPage(input, matric),
    });
    sections.push({
      properties: { type: SectionType.NEXT_PAGE, page: page(NumberFormat.LOWER_ROMAN, 2) },
      footers: { default: pageNumberFooter() },
      children: titlePage(input, degree, matric, supervisor),
    });
    // The table of contents (founder, 7 Dec 2026): a merged file is printed for the supervisor, who
    // traces every section and sub-section through it. Numbered on from the title page (iii).
    sections.push({
      properties: { type: SectionType.NEXT_PAGE, page: page(NumberFormat.LOWER_ROMAN) },
      footers: { default: pageNumberFooter() },
      children: contentsPage(false),
    });
  }
  if (front === "full") {
    // The template's numbering: the cover counts as i but shows nothing; the title page shows ii, the declaration iii.
    const matric = input.student.matric?.trim() || PRELIM_TEXT.matricPlaceholder;
    sections.push({
      properties: { page: page(NumberFormat.LOWER_ROMAN, 1) },
      footers: { default: emptyFooter() },
      children: coverPage(input, matric),
    });
    sections.push({
      properties: { type: SectionType.NEXT_PAGE, page: page(NumberFormat.LOWER_ROMAN, 2) },
      footers: { default: pageNumberFooter() },
      children: preliminaryChildren(input, ctx, counts),
    });
  }
  sections.push({
    properties: { type: SectionType.NEXT_PAGE, page: page(NumberFormat.DECIMAL, 1), titlePage: false },
    footers: { default: pageNumberFooter() },
    children: body,
  });

  const doc = new Document({
    creator: "EduCraft",
    title: input.title,
    description: `${input.projectCode} report`,
    features: { updateFields: true },
    styles: reportStyles({ footnotes: Boolean(footnotes), profile: ctx.format, appendices: appendices.length > 0 }),
    ...(footnotes ? { footnotes: footnoteParts(footnotes, ctx) } : {}),
    sections,
  });
  // The cover repeats wording the title page also counted; keep each placeholder once.
  report.prelimPlaceholders = [...new Set(report.prelimPlaceholders)];
  return { doc, report };
}

/**
 * Chapter review: one chapter as its own Word file, the AI draft the specialist
 * corrects. The chapter is laid out exactly as in the report (the same styles and
 * rules), its notes gathered into one list at its end and numbered 1..N (so any
 * placement reads back the same), followed by the works it cites. The file is
 * stamped with the project, the chapter and the text it was built from, so an
 * upload of the wrong file is caught when it is read back.
 */
export function buildChapterDocument(input: AssemblyInput, chapterNumber: number, stamp: { sourceHash: string }): { doc: Document; report: AssemblyReport } {
  const chapter = input.chapters.find((c) => c.number === chapterNumber);
  if (!chapter) throw new AssemblyError(`Chapter ${chapterNumber} is not written yet.`, 409, "CHAPTERS_NOT_READY", { missing: [chapterNumber] });
  const report: AssemblyReport = {
    profile: profileFor(input),
    chapters: [],
    prelimPlaceholders: [],
    etAl: 0,
    dashesFixed: 0,
    headingsRecased: 0,
    equationsAsText: 0,
    references: { style: input.referencingStyle, listedAs: input.referencingStyle, listed: 0, leftOut: 0, unmatchedCitations: [] },
    notes: [],
  };
  const notePlacement = input.citationPlacement === "MODE_A" || input.citationPlacement === "MODE_B";
  // MODE_C: the chapter's own footnotes, numbered from 1, set at the foot of their pages. The
  // specialist corrects them in Word and they read back as the same notes (read-chapter-docx).
  const chapterFootnotes = input.citationPlacement === "MODE_C" ? collectFootnotes([chapter]) : null;
  let text = chapter.text;
  if (chapterFootnotes) {
    text = chapterFootnotes.chapters[0]?.text ?? chapter.text;
    reportFootnotes(chapterFootnotes, report);
  } else if (notePlacement) {
    const joined = collectEndnotes([chapter]);
    text = joined.chapters[0]?.text ?? chapter.text;
    if (joined.notes.length) text += `\n\n[ENDNOTES]\n${joined.notes.map((n) => `${n.number}. ${n.text}`).join("\n")}`;
  }
  const ctx: Ctx = {
    profile: report.profile,
    format: formatFor(input),
    report,
    properNouns: properNounsFrom(input.chapters.map((c) => c.text)),
    mode: input.mode,
    thematic: input.thematicTitles,
    placement: notePlacement ? "MODE_A" : input.citationPlacement,
    media: input.media,
    footnotes: Boolean(chapterFootnotes),
    headings: headingProfileFor(input),
    nalt: followsNalt(input),
    ...(chapterFootnotes ? { footnoteTexts: chapterFootnotes.notes } : {}),
  };
  const citedInNotes = new Set<DocReference>();
  if (notePlacement || chapterFootnotes) {
    for (const [, refs] of resolveNotes(analyseChapterNotes(chapter.text), input.references)) if (refs !== "comment") refs.forEach((r) => citedInNotes.add(r));
  }
  const body = [...chapterContent({ number: chapterNumber, text }, true, ctx), ...referencesPages({ ...input, chapters: [{ number: chapterNumber, text }] }, ctx, citedInNotes, { omitWhenEmpty: true })];
  const doc = new Document({
    creator: "EduCraft",
    title: `${input.title}: Chapter ${chapterNumber}`,
    description: `${input.projectCode} Chapter ${chapterNumber}`,
    customProperties: [
      { name: CHAPTER_STAMP.project, value: input.projectCode },
      { name: CHAPTER_STAMP.chapter, value: String(chapterNumber) },
      { name: CHAPTER_STAMP.source, value: stamp.sourceHash },
    ],
    styles: reportStyles({ footnotes: Boolean(chapterFootnotes), profile: ctx.format }),
    ...(chapterFootnotes ? { footnotes: footnoteParts(chapterFootnotes, ctx) } : {}),
    sections: [
      {
        properties: { page: { size: ctx.format.page.size, margin: ctx.format.page.margin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
        footers: { default: pageNumberFooter() },
        children: body,
      },
    ],
  });
  return { doc, report };
}

export async function packChapter(input: AssemblyInput, chapterNumber: number, stamp: { sourceHash: string }): Promise<{ buffer: Buffer; report: AssemblyReport }> {
  const { doc, report } = buildChapterDocument(input, chapterNumber, stamp);
  return { buffer: await finalizeDocx(await Packer.toBuffer(doc), formatFor(input)), report };
}

/** "EC-00032 Chapter 2.docx": the code, not the title, so the chapter number shows in a downloads folder. */
export function chapterFileName(_title: string | null | undefined, code: string, chapter: number): string {
  return downloadName([code, `Chapter ${chapter}`], "docx");
}

/** "<project title>.docx", safe for a download header (falls back to the project code). */
export function reportFileName(title: string | null | undefined, code: string): string {
  return downloadName([title?.trim() || code], "docx");
}

/** Load, build and pack. Throws AssemblyError (404 / 409). */
export async function assembleReport(
  projectDbId: string,
  opts: { source?: ChapterTextSource } = {},
): Promise<{ buffer: Buffer; fileName: string; report: AssemblyReport; source: AssemblyInput["source"] }> {
  const input = await loadAssemblyInput(projectDbId, opts);
  const { doc, report } = buildReportDocument(input);
  const built = await finalizeDocx(await Packer.toBuffer(doc), formatFor(input));
  // The founder's own preliminary and supplementary pages, as uploaded (own-pages.ts).
  const own = await import("@/lib/services/own-pages").then((m) => m.withOwnPages(projectDbId, built));
  const buffer = own.buffer;
  if (own.note) report.notes.push(own.note);
  const workingCopy = input.source === "working-copy";
  return { buffer, fileName: workingCopy ? downloadName([input.title?.trim() || input.projectCode, "(working copy)"], "docx") : reportFileName(input.title, input.projectCode), report, source: input.source };
}

/** "EC-00032 Chapters 1-3.docx" (+ "(working copy)"). */
export function chapterRangeFileName(_title: string | null | undefined, code: string, from: number, to: number, workingCopy = false): string {
  return downloadName([code, `Chapters ${from}-${to}`, ...(workingCopy ? ["(working copy)"] : [])], "docx");
}

/**
 * A continuous range of chapters as one Word file: the cover and title page, the
 * chapters, their notes and the works they cite. Built on demand, nothing stored.
 * Who may have which chapters is the caller's job (chapter-merge.ts); source
 * "approved" still refuses (409) any chapter in the range without an approved upload.
 */
export async function assembleChapterRange(
  projectDbId: string,
  opts: { from: number; to: number; source: ChapterTextSource },
): Promise<{ buffer: Buffer; fileName: string; report: AssemblyReport; source: AssemblyInput["source"] }> {
  const only: number[] = [];
  for (let n = opts.from; n <= opts.to; n++) only.push(n);
  const input = await loadAssemblyInput(projectDbId, { source: opts.source, only });
  const missing = only.filter((n) => !input.chapters.some((c) => c.number === n));
  if (missing.length) throw new AssemblyError(`Chapter ${missing.join(", ")} is not part of this order.`, 409, "CHAPTERS_NOT_READY", { missing });
  const { doc, report } = buildReportDocument(input, { front: "cover-title" });
  const buffer = await finalizeDocx(await Packer.toBuffer(doc), formatFor(input));
  return {
    buffer,
    fileName: chapterRangeFileName(input.title, input.projectCode, opts.from, opts.to, input.source === "working-copy"),
    report,
    source: input.source,
  };
}

/** For the check script: the same document as a buffer, from fixture input. */
export async function packReport(input: AssemblyInput, opts: { front?: FrontPages } = {}): Promise<{ buffer: Buffer; report: AssemblyReport }> {
  const { doc, report } = buildReportDocument(input, opts);
  return { buffer: await finalizeDocx(await Packer.toBuffer(doc), formatFor(input)), report };
}
