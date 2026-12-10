/**
 * The questionnaire HQ writes for a Mode 2 study (9 Dec 2026, founder): the
 * client no longer brings their own instrument; the specialist drafts it, the
 * COO or the founder approves it, the client's supervisor approves or corrects
 * it, and the approved version is what Chapters 1, 3 and 4 describe and the
 * report carries as its annexures. Stored as JSON on QuestionnaireVersion.content.
 *
 * Laid out like a real Nigerian undergraduate instrument (Cynthia's 2026/27
 * report): Annexure 1 is the consent letter, Annexure 2 the questionnaire,
 * Section A the tick-box demographics, then one scored table per objective.
 */

export type QuestionnaireSectionKind = "CHOICE" | "LIKERT" | "OPEN";

export interface QuestionnaireItem {
  /** Stable within a version: the online form's answers and the data sheet's columns use it. */
  id: string;
  text: string;
  /** CHOICE only: the boxes the respondent ticks. */
  options: string[];
}

export interface QuestionnaireScale {
  /** Highest first: "Strongly Agree", "Agree", "Disagree", "Strongly Disagree". */
  labels: string[];
  /** The score of each label, same order: 4, 3, 2, 1. */
  scores: number[];
}

export interface QuestionnaireSection {
  id: string;
  /** A, B, C ... (assigned in order, never chosen). */
  letter: string;
  title: string;
  instruction: string;
  kind: QuestionnaireSectionKind;
  /** LIKERT: which specific objective (0-based) this section measures. */
  objectiveIndex: number | null;
  scale: QuestionnaireScale | null;
  items: QuestionnaireItem[];
}

export interface QuestionnaireConsent {
  /** The student's address block: department, faculty, university, state. */
  address: string[];
  salutation: string;
  /** The letter's paragraphs. */
  body: string[];
  signOff: string;
  /** The student's name under "Yours faithfully". */
  signatory: string;
  consentHeading: string;
  consentText: string;
}

export interface QuestionnaireContent {
  title: string;
  /** "Note: IPC stands for ..." (optional). */
  note: string;
  /** "Please tick (✓) the option that applies to you ..." */
  instruction: string;
  consent: QuestionnaireConsent;
  sections: QuestionnaireSection[];
  closing: string;
}

/** What the drafter and the validator know about the study. */
export interface QuestionnaireStudy {
  topic: string;
  objectives: string[];
  department: string;
  faculty: string | null;
  university: string | null;
  studentName: string;
}
