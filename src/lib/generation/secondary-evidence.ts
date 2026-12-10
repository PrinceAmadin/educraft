/**
 * "Also use secondary evidence" (10 Dec 2026, founder, from EC-00034).
 *
 * A supervisor in any department can ask for a questionnaire (or interviews) AND
 * documents or published data. The mode stays the study's main method; Modes 2
 * (survey) and 6 (qualitative) take an add-on:
 *
 *   NONE       the primary data only (as before)
 *   DOCUMENTS  laws, policies, official reports. Law departments search for cases
 *              and statutes (the source stage, as every Law report does), and a Law
 *              survey becomes SOCIO-LEGAL: Chapter 1 carries the research methodology,
 *              Chapter 3 is the legal and regulatory framework (written as a doctrinal
 *              chapter), Chapter 4 is the questionnaire's results and discussion.
 *              Other departments: Chapter 3 covers both methods, Chapter 4 is Part A
 *              (the documents) and Part B (the primary data), with one discussion.
 *   DATASET    a published dataset fetched as Mode 5 does, after Chapter 3, which
 *              names the variables and the period. Chapter 4: Part A (the dataset),
 *              Part B (the primary data), one discussion.
 *
 * Pure: no database, no Claude (npm run check:modes holds it).
 */

import { matchDepartment, resolveSection, type ResearchModeNumber, type SectionKey } from "./department-map";

export const SECONDARY_EVIDENCE = ["NONE", "DOCUMENTS", "DATASET"] as const;
export type SecondaryEvidence = (typeof SECONDARY_EVIDENCE)[number];

/** The modes that take the add-on: the two that collect their own primary data from people. */
export const SECONDARY_EVIDENCE_MODES: readonly number[] = [2, 6];

export function isSecondaryEvidence(v: unknown): v is SecondaryEvidence {
  return typeof v === "string" && (SECONDARY_EVIDENCE as readonly string[]).includes(v);
}

/** The add-on as it applies: anything but Modes 2 and 6 has none, whatever is stored. */
export function evidenceFor(mode: number | null | undefined, value: unknown): SecondaryEvidence {
  if (mode == null || !SECONDARY_EVIDENCE_MODES.includes(mode)) return "NONE";
  return isSecondaryEvidence(value) ? value : "NONE";
}

/** A published dataset is fetched after Chapter 3: always in Mode 5, and in Modes 2 and 6 with the dataset add-on. */
export function usesDataset(mode: number | null | undefined, value: unknown): boolean {
  return mode === 5 || evidenceFor(mode, value) === "DATASET";
}

/** Law, Mode 2, with documents: the socio-legal layout (Chapter 3 is the legal framework). */
export function isSocioLegal(section: SectionKey | string | null | undefined, mode: number | null | undefined, value: unknown): boolean {
  return section === "LAW_NON_DOCTRINAL" && mode === 2 && evidenceFor(mode, value) === "DOCUMENTS";
}

/**
 * How one chapter is written. A socio-legal Chapter 3 is written as a doctrinal (Mode 1,
 * LAW_DOCTRINAL, thematic) chapter under its approved title; every other chapter keeps
 * the approved mode and section.
 */
export function chapterShape(
  chapter: number,
  mode: number,
  section: SectionKey,
  value: unknown,
): { mode: number; section: SectionKey; doctrinalChapter: boolean } {
  if (chapter === 3 && isSocioLegal(section, mode, value)) return { mode: 1, section: "LAW_DOCTRINAL", doctrinalChapter: true };
  return { mode, section, doctrinalChapter: false };
}

/** The chapters that read the approved questionnaire. Socio-legal: Chapter 3 is the legal framework, so 1 and 4. */
export function questionnaireChapters(socioLegal: boolean): readonly number[] {
  return socioLegal ? [1, 4] : [1, 3, 4];
}

/** The first chapter that waits for the questionnaire to be settled. */
export function questionnaireHoldFrom(socioLegal: boolean): number {
  return socioLegal ? 4 : 3;
}

/** The chapters that read the fetched dataset (as Mode 5). */
export function datasetChapters(): readonly number[] {
  return [4, 5];
}

/** The section an approved row writes under, or null when it does not resolve (never throws). */
export function sectionOf(row: { modeNumber: number; department: string; sectionOverride?: string | null }): SectionKey | null {
  const match = matchDepartment(row.department);
  if (!match) return null;
  try {
    return resolveSection(match.entry, row.modeNumber as ResearchModeNumber, (row.sectionOverride as SectionKey | null) ?? null);
  } catch {
    return null;
  }
}

/** What a project's locked mode row means for the pipeline. */
export function evidenceLayout(row: { modeNumber: number; department: string; sectionOverride?: string | null; secondaryEvidence?: unknown } | null | undefined) {
  if (!row) return { evidence: "NONE" as SecondaryEvidence, socioLegal: false, datasetNeeded: false, questionnaireFrom: 3 };
  const evidence = evidenceFor(row.modeNumber, row.secondaryEvidence);
  const socioLegal = evidence === "DOCUMENTS" && isSocioLegal(sectionOf(row), row.modeNumber, evidence);
  return { evidence, socioLegal, datasetNeeded: usesDataset(row.modeNumber, evidence), questionnaireFrom: questionnaireHoldFrom(socioLegal) };
}

// ─── Words ──────────────────────────────────────────────────────────────────

/** The card's choices, in plain words for the COO. */
export const EVIDENCE_CHOICES: Record<SecondaryEvidence, { label: string; hint: string }> = {
  NONE: { label: "No", hint: "The study uses its own primary data only." },
  DOCUMENTS: {
    label: "Documents, law or policy",
    hint: "Laws, policies, official reports. Law: cases and statutes, and Chapter 3 becomes the legal and regulatory framework.",
  },
  DATASET: {
    label: "Published dataset",
    hint: "Figures from a public source (World Bank, CBN, NBS and others), fetched after Chapter 3 as in Mode 5.",
  },
};

export const EVIDENCE_TEXT = {
  question: "Also use secondary evidence?",
  onlyModes: "Secondary evidence is added to Mode 2 (survey) and Mode 6 (qualitative) studies only.",
  socioLegalTitle: "Chapter 3 title (the legal and regulatory framework)",
  needsTitle: "A Law survey with documents is socio-legal: enter the Chapter 3 title (the legal and regulatory framework).",
  /** For the project note and the card's summary line. */
  describe: (v: SecondaryEvidence) => (v === "DOCUMENTS" ? "with documents" : v === "DATASET" ? "with a published dataset" : ""),
} as const;

/** The loader's notes, per chapter. None for NONE. */
export function evidenceNotes(chapter: number, mode: number, section: SectionKey, value: unknown): string[] {
  const ev = evidenceFor(mode, value);
  if (ev === "NONE") return [];
  const primary = mode === 6 ? "the interviews or focus groups" : "the questionnaire";
  if (isSocioLegal(section, mode, ev)) {
    switch (chapter) {
      case 1:
        return [
          "This is a SOCIO-LEGAL study: it combines doctrinal analysis of the statutes, regulations, institutions and judicial decisions (the legal and regulatory framework, Chapter Three) with an empirical questionnaire survey (Chapter Four). Chapter One therefore has a numbered section RESEARCH METHODOLOGY, placed just before SYNOPSIS OF THE CHAPTERS, describing both methods: the doctrinal method (primary sources: the Constitution, statutes, regulations and judicial decisions; secondary sources: textbooks, journal articles and reports) and the empirical method (the design, the population, the sample and how it was drawn, the questionnaire and how it was administered, and how the responses were analysed). The research questions cover both: some are answered from the law, some from the respondents. The synopsis says Chapter Three examines the legal and regulatory framework and Chapter Four presents and discusses the questionnaire data.",
        ];
      case 3:
        return [
          "This Chapter Three is the LEGAL AND REGULATORY FRAMEWORK of a socio-legal study, written as a doctrinal chapter under its approved title: analyse the statutes, regulations, regulators and judicial decisions on the topic, and where the law falls short. It has no research methodology section and reports no questionnaire data: the methodology is in Chapter One and the questionnaire is reported in Chapter Four.",
        ];
      case 4:
        return [
          "This Chapter Four presents the questionnaire data of a socio-legal study. Open with a short section on how the questionnaire was administered and the response rate (the full methodology is in Chapter One), then the socio-demographic profile, the analysis of each research question, and a discussion of findings that measures what respondents report against the legal and regulatory framework in Chapter Three: where practice follows the law, and where it departs from it.",
        ];
      case 5:
        return ["The summary of findings and the recommendations draw on both the legal analysis (Chapter Three) and the questionnaire (Chapter Four). Recommendations for law reform name the statute, regulation or regulator they address."];
      default:
        return [];
    }
  }
  const docs = ev === "DOCUMENTS";
  const what = docs
    ? "documentary evidence: the laws, policies, official reports and institutional publications on the topic"
    : "a published dataset (the figures supplied with this prompt from a public source such as the World Bank, the CBN or the NBS)";
  switch (chapter) {
    case 1:
      return [`This study combines two kinds of evidence: the primary data from ${primary} (the mode above) and ${what}. Say so where Chapter One states the scope and approach, and frame the research questions so that it is clear which are answered from the ${docs ? "documents" : "dataset"} and which from ${primary}.`];
    case 3:
      return [
        docs
          ? `Chapter Three describes both methods: the primary data collection exactly as the mode instructions require, and a section "Documentary Sources and Method of Document Analysis" that names the kinds of documents analysed (laws, policies, official reports, institutional publications), how they were chosen, and how they were analysed (content or thematic document analysis).`
          : `Chapter Three describes both methods: the primary data collection exactly as the mode instructions require, and a section "Secondary Data and Sources" that names the published source, every variable (with its unit) and the period covered, and how the figures were analysed. Name the variables and the period plainly: the dataset is fetched from what this chapter states.`,
      ];
    case 4:
      return [
        docs
          ? `Chapter Four has two parts. Part A analyses the documents: what the laws, policies and reports provide and where they fall short, cited to the documents in the reference list. Part B presents the results from ${primary} as the mode instructions require. Close with one discussion of findings that weighs the two together: where the documents and the respondents agree, and where practice departs from what the documents provide.`
          : `Chapter Four has two parts. Part A analyses the published dataset (tables and figures built from the supplied data only, never invented). Part B presents the results from ${primary} as the mode instructions require. Close with one discussion of findings that weighs the two together: where the published figures and the respondents agree, and where they differ.` +
            (mode === 6 ? " The qualitative rule (no statistics, no hypothesis tests) governs Part B only: Part A reports the published figures." : ""),
      ];
    case 5:
      return [`The summary of findings and the recommendations draw on both the ${docs ? "documents" : "published dataset"} and ${primary}.`];
    default:
      return [];
  }
}

// ─── Converting a doctrinal Law report into a socio-legal survey (B2, 10 Dec 2026) ──

/** The chapters a conversion rewrites (2 and 3 are kept: the literature review, and Chapter 3 becomes the legal framework). */
export const CONVERSION_REWRITES = [1, 4, 5] as const;

export const CONVERSION_TEXT = {
  notThematicLaw: "Only a Law report approved in Mode 1 (doctrinal) can be converted to a socio-legal survey.",
  notInProgress: "The report can be converted only while it is being worked on (not in QA, delivered or closed).",
  running: "A chapter is being written now. Wait for it to finish, then convert.",
  runBusy: "The report's generation is busy (writing, fetching data or running the quality check). Wait for it to settle, then convert.",
  noTitle: "Chapter 3 has no title on the mode card. The legal framework keeps it, so it is needed first.",
  humanVersion: (n: number) => `Chapter ${n} has the specialist's own version. Archive it (or return it) before converting: the conversion never replaces a person's work.`,
  questionnaire: "This project already has a questionnaire. Convert only a report that has none.",
  supersededNote: "Written before the report became a socio-legal survey (mode changed 10 Dec 2026). Kept for reference.",
  cooNote: (by: string) => `Converted by ${by} from Mode 1 (doctrinal) to Mode 2 with documents (socio-legal): Chapters 2 and 3 kept, Chapters 1, 4 and 5 rewritten.`,
  reworkLine:
    "The study is now socio-legal: a doctrinal analysis of the law (Chapter 3, the legal and regulatory framework) together with a questionnaire survey. Rewrite this chapter for that design: add the RESEARCH METHODOLOGY section before the synopsis, describing both methods, and keep everything else the student wrote.",
} as const;

export interface ConversionFacts {
  modeNumber: number | null;
  locked: boolean;
  section: SectionKey | null;
  projectStatus: string;
  chapterRunning: boolean;
  runStatus: string | null;
  chapter3Title: string | null;
  humanVersionChapters: number[];
  hasQuestionnaire: boolean;
}

/** Why the conversion is refused, or null. */
export function conversionRefusal(f: ConversionFacts): string | null {
  if (!f.locked || f.modeNumber !== 1 || f.section !== "LAW_DOCTRINAL") return CONVERSION_TEXT.notThematicLaw;
  if (f.projectStatus !== "IN_PROGRESS" && f.projectStatus !== "REVISION_NEEDED") return CONVERSION_TEXT.notInProgress;
  if (f.chapterRunning) return CONVERSION_TEXT.running;
  if (f.runStatus === "GENERATING" || f.runStatus === "FETCHING_DATA" || f.runStatus === "QUALITY_CHECK") return CONVERSION_TEXT.runBusy;
  if (!f.chapter3Title?.trim()) return CONVERSION_TEXT.noTitle;
  const human = CONVERSION_REWRITES.find((n) => f.humanVersionChapters.includes(n));
  if (human) return CONVERSION_TEXT.humanVersion(human);
  if (f.hasQuestionnaire) return CONVERSION_TEXT.questionnaire;
  return null;
}
