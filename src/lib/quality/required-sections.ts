/**
 * Phase D8 Layer 3 (ST3–ST7): the sections each chapter must have, by prompt
 * section and research mode. Transcribed from the chapter prompt files' own
 * [DEPARTMENT: X] numbered section lists (prompts/chapter-N/*.docx); sections
 * the prompts mark "(if applicable)", "(optional)", "(PGD projects)" or "(where
 * applicable)", bare "Introduction" and "Summary" lines, and [bracketed]
 * content-named sections are not required. Matched by key words on the chapter's
 * H2/H3 headings, never by number. `npm run check:quality` checks every entry
 * here still matches a heading line in its prompt block. Pure.
 */

import type { SectionKey } from "@/lib/generation/department-map";

export interface RequiredSection {
  label: string;
  /** Tried against each H2 and H3 heading of the chapter. */
  match: RegExp;
  /** A missing Ethical Considerations section in Nursing and Medical is CRITICAL (Structural Quality v1.1). */
  critical?: boolean;
}

export interface SectionContext {
  mode: number | null;
  /** Table A pure / lab science (non-human samples; Results and Discussion combined in Mode 4). */
  pureScience: boolean;
  /** Chapter One states hypotheses: the chapters that test them "if stated" must then have that section. */
  hasHypotheses: boolean;
  /**
   * The report has an approved aim (every report since 30 Sept 2026): Chapter One then needs an aim
   * heading in every department, "Aim and Objectives of the Study" where the department's own list
   * has none (the loader's aim note). One combined heading satisfies both the aim and the objectives.
   */
  hasAim?: boolean;
  /**
   * A socio-legal Law survey (Mode 2 with documents, secondary-evidence.ts): Chapter One adds RESEARCH
   * METHODOLOGY (both methods) and Chapter Three is the legal framework, a thematic chapter.
   */
  socioLegal?: boolean;
}

/** THEMATIC: a Template B thematic chapter, judged by its approved title and at least three sections. */
export type ChapterRequirement = RequiredSection[] | "THEMATIC";

const R = (label: string, match: RegExp, extra: Partial<RequiredSection> = {}): RequiredSection => ({ label, match, ...extra });

// Chapter One
const BACKGROUND = R("Background of the Study", /background/i);
const PROBLEM = R("Statement of the Problem", /statement of (?:the )?(?:research )?problem|problem statement|research problem/i);
const OBJECTIVES = R("Objectives of the Study", /objective/i);
const AIM = R("Aim of the Study", /\baims?\b|purpose/i);
const RQ = R("Research Questions", /research questions?/i);
const HYPOTHESES = R("Research Hypotheses", /hypothes[ie]s/i);
const RQ_OR_HYP = R("Research Questions / Hypothesis", /research questions?|hypothes[ie]s/i);
const SIGNIFICANCE = R("Significance of the Study", /significance/i);
const SCOPE = R("Scope of the Study", /scope|delimitation/i);
const DEFINITIONS = R("Definition of Terms", /definitions? of (?:key |operational )?terms|operational definitions?|terms? defined/i);
const OUTLINE = R("Outline of the Project", /outline|organi[sz]ation of the|structure of the (?:study|report|project)/i);
const GAP_JUSTIFICATION = R("Gap in Knowledge / Justification of the Study", /gap in knowledge|justification|rationale/i);
const METHODOLOGY_BRIEF = R("Research Methodology", /methodology|research method/i);
const LITERATURE_BRIEF = R("Literature Review", /literature|related (?:works|studies)/i);

// Chapter Two
const CONCEPTUAL = R("Conceptual Review", /conceptual/i);
const THEORETICAL = R("Theoretical Framework / Review", /theor(?:etical|y|ies)/i);
const EMPIRICAL = R("Empirical Review / Review of Related Studies", /empirical|related (?:works|studies)|review of related|previous studies/i);
const GAP_OR_SUMMARY = R("Research Gap / Summary", /gap|summary/i);
const GAP = R("Research Gap", /gap/i);
const EXISTING_SYSTEMS = R("Review of Existing Systems / Related Works", /existing systems?|related works?|related systems/i);
const TOOLS = R("Tools, Languages and Technologies", /tools|languages?|technolog/i);
const DESIGN_METHODOLOGY = R("Theoretical Framework / Design Methodology", /theoretical|design methodology|methodolog/i);
const SUMMARY_TRANSITION = R("Summary and Transition to Thematic Chapters", /summary|transition|conclusion/i);

// Chapter Three
const RESEARCH_DESIGN = R("Research Design", /design/i);
const AREA = R("Area of the Study", /study area|area of (?:the )?study|setting|study site|location/i);
const POPULATION = R("Population of the Study", /population/i);
const SAMPLE_SIZE = R("Sample Size", /sample size/i);
const SAMPLING = R("Sample and Sampling Technique", /sampl/i);
const INSTRUMENT = R("Instrument for Data Collection", /instrument|questionnaire/i);
const VALIDITY = R("Validity of the Instrument", /validity/i);
const RELIABILITY = R("Reliability of the Instrument", /reliability/i);
const VALIDITY_RELIABILITY = R("Validity and Reliability", /validity|reliability/i);
const DATA_COLLECTION = R("Method of Data Collection", /data collection|collection of data|administration of (?:the )?instrument|collection procedure/i);
const DATA_ANALYSIS = R("Method of Data Analysis", /data analysis|analysis of data|method of analysis|analytical|statistical analysis/i);
const ETHICS = R("Ethical Considerations", /ethic/i);
const ETHICS_CRITICAL = R("Ethical Considerations", /ethic/i, { critical: true });
const INCLUSION = R("Inclusion and Exclusion Criteria", /inclusion|exclusion|eligibility/i);
const LAB_ANALYSIS = R("Laboratory Analysis", /laborator|assay|analysis of (?:the )?samples|sample (?:collection|processing)/i);
const SAMPLE_COLLECTION = R("Sample Collection and Processing", /sample (?:collection|processing)|collection of (?:the )?samples|sampling/i);
const STATISTICAL = R("Statistical Analysis", /statistical|data analysis/i);
const BLOCK_DIAGRAM = R("Block Diagram of the System", /block diagram|flow ?chart|system architecture/i);
const DESIGN_OR_FLOW = R("Design / Flowchart of the Work", /design|flow ?chart|block diagram/i);
const CALCULATIONS = R("Design Calculations", /calculation/i);
const IMPLEMENTATION_ENG = R("Design Implementation", /implementation|schematic|circuit|construction|fabrication/i);
const WORKING_PRINCIPLE = R("Working Principle", /working principle|principle of operation|mode of operation/i);
const BEME = R("Bill of Engineering Measurement and Evaluation", /bill of engineering|\bbeme\b|bill of materials/i);
const TESTING = R("Testing and Measurements", /test|measurement/i);
const DEVELOPMENT_METHOD = R("Development Methodology", /methodolog|development (?:method|model|approach|process)|process model/i);
const EXISTING_SYSTEM = R("Analysis of the Existing System", /(?:existing|present|current) (?:system|procedure|process|practice)/i);
const PROPOSED_SYSTEM = R("Analysis of the Proposed System", /(?:proposed|new) system/i);
const FUNCTIONAL = R("Functional Requirements", /(?<!non[-\s]?)\bfunctional\b/i);
const NON_FUNCTIONAL = R("Non-Functional Requirements", /non[-\s]?functional/i);
const ARCHITECTURE = R("System Architecture", /architecture/i);
const USE_CASE = R("Use Case Diagram", /use[-\s]case/i);
const CLASS_DIAGRAM = R("Class Diagram", /\bclass(?:es)?\b/i);
const BEHAVIOUR_DIAGRAM = R("Activity or Sequence Diagram", /activity|sequence/i);
const DATA_FLOW = R("Data Flow Diagram", /data[-\s]?flow|\bdfd\b/i);
const DATABASE = R("Entity-Relationship Diagram and Database Design", /database|entity|\berd?\b|data model|storage design/i);
const LANGUAGE = R("Choice of Programming Language / Development Environment", /programming language|language|development environment|tools/i);

/**
 * The design diagrams a software project's Chapter Three must show (founder, 15 Dec 2026): supervisors
 * returned a chapter built on screenshots. Looked for in the figures' captions and placeholders.
 */
export const SOFTWARE_DESIGN_DIAGRAMS: RequiredSection[] = [
  R("system architecture diagram", /architecture|architectural|deployment/i),
  R("use case diagram", /use[-\s]case/i),
  R("class diagram", /\bclass(?:es)? diagram|\bclass(?:es)? (?:model|structure)/i),
  R("activity or sequence diagram", /activity|sequence/i),
  R("data flow diagram", /data[-\s]?flow|context diagram|\bdfd\b/i),
  R("entity-relationship diagram", /entity|\berd\b|\be-?r (?:diagram|model)/i),
];
export const SOFTWARE_CHAPTER_THREE_MAX_SCREENSHOTS = 2;
const SCREEN_WORDS = /\b(?:screen ?shots?|screens?|interfaces?|web ?pages?|pages?|dashboards?|explorers?|log-?in|sign-?(?:in|up)|forms?)\b/i;
const DESIGN_FIGURE = /\b(?:diagrams?|flow ?charts?|architecture|(?:data|entity|class|object|process|component|relational)[- ]models?|schema|erd|dfd|framework|wireframes?)\b/i;
/** A figure that shows a screen of the finished system rather than its design. */
export const isScreenFigure = (text: string) => /\bscreen ?shots?\b/i.test(text) || (SCREEN_WORDS.test(text) && !DESIGN_FIGURE.test(text));
const THEORY_ECON = R("Theoretical Framework", /theoretical/i);
const MODEL_SPEC = R("Model Specification", /model specification|specification of (?:the )?model/i);
const DATA_SOURCE = R("Source of Data", /sources? of data|data sources?|nature and source/i);
const ESTIMATION = R("Estimation Technique", /estimation/i);
const EXPERIMENTAL_DESIGN = R("Experimental Design", /design/i);
const MATERIALS = R("Materials Used", /material/i);
const FIELD_LAYOUT = R("Field Layout and Treatment Application", /layout|treatment/i);
const MEASUREMENT = R("Data Collection Parameters and Measurement", /data collection|parameters|measurement/i);

// Chapter Four
const RESULTS = R("Results", /result|effect of/i);
const PERFORMANCE = R("Performance Analysis / Evaluation", /performance|evaluation|analysis/i);
const DISCUSSION = R("Discussion of Findings", /discussion/i);
const DEMOGRAPHIC = R("Socio-Demographic Profile of Respondents", /demographic|characteristics of (?:the )?(?:study )?(?:respondents|participants|subjects)/i);
const DESCRIPTIVE = R("Descriptive Statistics", /descriptive/i);
const RELIABILITY_TEST = R("Reliability Test Results", /reliability/i);
// Mode 6, qualitative (26 Nov 2026). Code-owned, like the NALT sections: Mode 6 reads Mode 2's
// prompt block and these replace the two chapters a survey block gets wrong, so they are held to
// `LOADER_TEXT.qualitativeChapterThree` / `qualitativeChapterFour` rather than to a prompt file.
const QUAL_DESIGN = R("Research Design", /research design|qualitative design|design of the study/i);
const QUAL_PARTICIPANTS = R("Study Area and Participants", /participants?|study area|setting/i);
const QUAL_SAMPLING = R("Sampling Technique", /sampling|purposive|snowball|saturation/i);
const QUAL_INSTRUMENT = R("Data Collection Instrument", /instrument|interview guide|interview schedule|focus.group (?:guide|schedule)|topic guide/i);
const QUAL_PROCEDURE = R("Data Collection Procedure", /data collection|procedure|fieldwork/i);
const QUAL_ANALYSIS = R("Method of Data Analysis", /data analysis|thematic analysis|method of analysis|analytical (?:approach|method)/i);
const TRUSTWORTHINESS = R("Trustworthiness of the Study", /trustworthiness|credibility|dependability|confirmability|rigou?r of the study/i);
const QUAL_THEMES = R("The themes, each with verbatim participant quotes", /theme/i);
const QUAL_DISCUSSION = R("Discussion of Findings", /discussion/i);

const RQ_ANALYSIS = R("Analysis of Research Questions", /research questions?/i);
const HYPOTHESES_TESTING = R("Hypotheses Testing", /hypothes[ie]s/i);
const KEY_FINDINGS = R("Summary of Major Findings", /summary/i);
const PRE_ESTIMATION = R("Pre-Estimation Tests", /pre-?estimation|unit root|stationarity|diagnostic/i);
const ESTIMATION_RESULTS = R("Model Estimation Results", /estimation|regression|model results/i);
const TESTING_APPROACH = R("System Testing Approach", /testing|test/i);
const UNIT_TESTING = R("Unit Testing", /unit test/i);
const INTEGRATION_TESTING = R("Integration Testing", /integration/i);
const SYSTEM_TESTING = R("System / Acceptance Testing", /system test|acceptance/i);
const PERFORMANCE_EVAL = R("Performance Evaluation", /performance/i);

// Chapter Five
const SUMMARY = R("Summary of Findings", /summary/i);
const CONCLUSION = R("Conclusion", /conclusion/i);
const RECOMMENDATIONS = R("Recommendations", /recommendation/i);
/**
 * Chapter Five closes the report in at most four numbered sections (founder, 15 Dec 2026, after the
 * EC-00032 supervisor review). Limitations of the study and suggestions for further study or future
 * work are not Chapter Five sections: a limitation that matters is stated in Chapter One (Scope and
 * Limitations of the Study), and further study is not written at all.
 *
 * An external departmental guideline that says otherwise wins over this house rule: NALT's law
 * Chapter Five keeps its five sections, Areas for Further Studies included (founder, same day).
 */
export const CHAPTER_FIVE_MAX_SECTIONS = 4;
/** A Chapter Five heading that is no longer allowed: limitations, further study, future work. */
export const CHAPTER_FIVE_FORBIDDEN = /limitation|further (?:study|studies|research|work|investigation)|future (?:work|research|studies|direction)|areas for further/i;
/** Whether the four-section house rule applies, or an external guideline (NALT, for law) sets Chapter Five. */
export function houseChapterFiveRule(section: SectionKey | null | undefined): boolean {
  return section !== "LAW_DOCTRINAL" && section !== "LAW_NON_DOCTRINAL";
}
/** NALT's Areas for Further Studies, kept only where that guideline governs. */
const FURTHER = R("Areas for Further Studies", /further (?:study|studies|research|work|investigation)|future (?:work|research|studies)/i);
const IMPLICATIONS = R("Educational Implications", /implication/i);
/** NALT's Chapter Five: "Contributions to Knowledge", a numbered section of its own. */
const CONTRIBUTION = R("Contributions to Knowledge", /contribution/i);
/** NALT's Chapter One 1.7: "Synopsis of the Chapters" (the guide also calls it "Chapters Analysis"). */
const SYNOPSIS = R("Synopsis of the Chapters", /synopsis|chapters?\s+analysis|outline of (?:the )?chapters|organi[sz]ation of (?:the )?(?:study|chapters)/i);

/** Chapter One's list with the aim added before the objectives, when the report has an aim and the list has none. */
function withAim(list: RequiredSection[], ctx: SectionContext): RequiredSection[] {
  if (!ctx.hasAim || list.includes(AIM)) return list;
  const at = list.indexOf(OBJECTIVES);
  return at === -1 ? [...list, AIM] : [...list.slice(0, at), AIM, ...list.slice(at)];
}

/** The sections chapter `chapter` of section `section` must have (null = nothing required beyond the chapter itself). */
export function requiredSections(section: SectionKey, chapter: number, ctx: SectionContext): ChapterRequirement | null {
  const req = requiredSectionsAsListed(section, chapter, ctx);
  return chapter === 1 && Array.isArray(req) ? withAim(req, ctx) : req;
}

/** The lists as the chapter prompts' department sections give them (check:quality holds them to the prompt files). */
export function requiredSectionsAsListed(section: SectionKey, chapter: number, ctx: SectionContext): ChapterRequirement | null {
  const hyp = ctx.hasHypotheses ? [HYPOTHESES_TESTING] : [];
  const combined = ctx.pureScience && section === "MEDICAL_SCIENCE" && ctx.mode === 4;
  const human = !(ctx.pureScience && section === "MEDICAL_SCIENCE");
  switch (chapter) {
    case 1:
      switch (section) {
        case "ENGINEERING":
          return [BACKGROUND, PROBLEM, SIGNIFICANCE, OBJECTIVES, SCOPE, OUTLINE];
        case "MEDICAL_SCIENCE":
          return [BACKGROUND, PROBLEM, GAP_JUSTIFICATION, AIM, OBJECTIVES, RQ, HYPOTHESES, SIGNIFICANCE, SCOPE, DEFINITIONS];
        case "NURSING":
          return [BACKGROUND, PROBLEM, OBJECTIVES, RQ_OR_HYP, SIGNIFICANCE, SCOPE, DEFINITIONS];
        case "COMPUTER_SCIENCE":
          return [BACKGROUND, PROBLEM, OBJECTIVES, SIGNIFICANCE, SCOPE, DEFINITIONS];
        case "BUSINESS":
        case "ECONOMICS":
          return [BACKGROUND, PROBLEM, RQ, OBJECTIVES, HYPOTHESES, SIGNIFICANCE, SCOPE, DEFINITIONS];
        // NALT's Chapter One, in its order: the research questions are the sub-section 1.2.1 under the
        // problem (matched on H3), the scope section covers the limitations, and 1.7 SYNOPSIS OF THE
        // CHAPTERS is mandatory ("a very critical area of a research project"). No literature review
        // here: the founder's call (26 Nov 2026) keeps it in Chapter Two at 2.3, as the benchmark does.
        case "LAW_DOCTRINAL":
          return [BACKGROUND, PROBLEM, OBJECTIVES, RQ, SCOPE, SIGNIFICANCE, METHODOLOGY_BRIEF, SYNOPSIS];
        case "LAW_NON_DOCTRINAL":
          return ctx.socioLegal
            ? [BACKGROUND, PROBLEM, OBJECTIVES, RQ_OR_HYP, SCOPE, SIGNIFICANCE, METHODOLOGY_BRIEF, SYNOPSIS]
            : [BACKGROUND, PROBLEM, OBJECTIVES, RQ_OR_HYP, SCOPE, SIGNIFICANCE, SYNOPSIS];
        case "HUMANITIES":
          return [BACKGROUND, OBJECTIVES, SIGNIFICANCE, SCOPE, METHODOLOGY_BRIEF, LITERATURE_BRIEF];
        case "EDUCATION":
          return [BACKGROUND, PROBLEM, AIM, OBJECTIVES, RQ, SIGNIFICANCE, SCOPE, DEFINITIONS];
        case "AGRICULTURE":
          return [BACKGROUND, PROBLEM, OBJECTIVES, SIGNIFICANCE, SCOPE, DEFINITIONS];
      }
      break;
    case 2:
      switch (section) {
        case "ENGINEERING":
          return [GAP];
        case "MEDICAL_SCIENCE":
        case "NURSING":
        case "BUSINESS":
        case "EDUCATION":
          return [CONCEPTUAL, THEORETICAL, EMPIRICAL, GAP_OR_SUMMARY];
        // NALT's Chapter Two: three sections only, and 2.3 is titled "LITERATURE REVIEW" (not an
        // empirical review). 2.2 covers the theoretical AND historical foundation, and the gap is
        // drawn at the end of 2.3, not in a section of its own.
        case "LAW_DOCTRINAL":
        case "LAW_NON_DOCTRINAL":
          return [CONCEPTUAL, THEORETICAL, LITERATURE_BRIEF];
        case "COMPUTER_SCIENCE":
          return [CONCEPTUAL, EXISTING_SYSTEMS, TOOLS, DESIGN_METHODOLOGY, GAP_OR_SUMMARY];
        case "ECONOMICS":
          return [CONCEPTUAL, EMPIRICAL, THEORETICAL, GAP];
        case "HUMANITIES":
          return [THEORETICAL, SUMMARY_TRANSITION];
        case "AGRICULTURE":
          return [CONCEPTUAL, EMPIRICAL, GAP_OR_SUMMARY];
      }
      break;
    case 3:
      // A qualitative study's Chapter Three is the same shape in Nursing, Education, Business or
      // Humanities, so it is decided by the mode and not by the section. Crucially it does NOT
      // require validity, reliability or a sample-size formula: those are quantitative ideas, and
      // demanding them of a qualitative report would fail every one of them.
      if (ctx.mode === 6) {
        return [QUAL_DESIGN, QUAL_PARTICIPANTS, QUAL_SAMPLING, QUAL_INSTRUMENT, QUAL_PROCEDURE, QUAL_ANALYSIS, TRUSTWORTHINESS, ETHICS_CRITICAL];
      }
      switch (section) {
        case "ENGINEERING":
          return ctx.mode === 4 ? [DESIGN_OR_FLOW, CALCULATIONS, WORKING_PRINCIPLE, BEME, TESTING] : [BLOCK_DIAGRAM, CALCULATIONS, IMPLEMENTATION_ENG, WORKING_PRINCIPLE, BEME, TESTING];
        case "MEDICAL_SCIENCE":
          if (!human) return [RESEARCH_DESIGN, AREA, SAMPLE_COLLECTION, LAB_ANALYSIS, STATISTICAL];
          return ctx.mode === 4
            ? [RESEARCH_DESIGN, AREA, POPULATION, SAMPLE_SIZE, SAMPLING, INCLUSION, ETHICS_CRITICAL, DATA_COLLECTION, LAB_ANALYSIS, STATISTICAL]
            : [RESEARCH_DESIGN, AREA, POPULATION, SAMPLE_SIZE, SAMPLING, ETHICS_CRITICAL, DATA_COLLECTION, STATISTICAL];
        case "NURSING":
          return [RESEARCH_DESIGN, AREA, POPULATION, SAMPLE_SIZE, SAMPLING, INSTRUMENT, VALIDITY, RELIABILITY, DATA_COLLECTION, DATA_ANALYSIS, ETHICS_CRITICAL];
        case "COMPUTER_SCIENCE":
          return [DEVELOPMENT_METHOD, EXISTING_SYSTEM, PROPOSED_SYSTEM, FUNCTIONAL, NON_FUNCTIONAL, ARCHITECTURE, USE_CASE, BEHAVIOUR_DIAGRAM, CLASS_DIAGRAM, DATA_FLOW, DATABASE, LANGUAGE];
        case "BUSINESS":
          return [RESEARCH_DESIGN, POPULATION, SAMPLING, INSTRUMENT, VALIDITY_RELIABILITY, DATA_COLLECTION, DATA_ANALYSIS];
        case "ECONOMICS":
          return [THEORY_ECON, MODEL_SPEC, DATA_ANALYSIS, DATA_SOURCE, ESTIMATION];
        case "AGRICULTURE":
          return [AREA, EXPERIMENTAL_DESIGN, MATERIALS, FIELD_LAYOUT, MEASUREMENT, STATISTICAL];
        case "EDUCATION":
          return [RESEARCH_DESIGN, AREA, POPULATION, SAMPLING, INSTRUMENT, VALIDITY, RELIABILITY, DATA_COLLECTION, DATA_ANALYSIS];
        case "LAW_NON_DOCTRINAL":
          if (ctx.socioLegal) return "THEMATIC";
          return [RESEARCH_DESIGN, POPULATION, SAMPLING, INSTRUMENT, VALIDITY_RELIABILITY, DATA_COLLECTION, DATA_ANALYSIS, ETHICS];
        case "HUMANITIES":
        case "LAW_DOCTRINAL":
          return "THEMATIC";
      }
      break;
    case 4:
      // Themes with verbatim quotes, and a discussion against the literature. No demographic table,
      // no reliability test, no hypothesis testing: a qualitative Chapter Four reports no numbers.
      if (ctx.mode === 6) return [QUAL_THEMES, QUAL_DISCUSSION];
      switch (section) {
        case "ENGINEERING":
          return ctx.mode === 4 ? [RESULTS, DISCUSSION] : [RESULTS, PERFORMANCE, DISCUSSION];
        case "MEDICAL_SCIENCE":
          if (combined) return [RESULTS, DISCUSSION];
          return human ? [DEMOGRAPHIC, KEY_FINDINGS] : [KEY_FINDINGS];
        case "NURSING":
        case "EDUCATION":
          return [RQ_ANALYSIS, ...hyp, KEY_FINDINGS];
        case "COMPUTER_SCIENCE":
          return [TESTING_APPROACH, UNIT_TESTING, INTEGRATION_TESTING, SYSTEM_TESTING, PERFORMANCE_EVAL, DISCUSSION];
        case "BUSINESS":
          return [DEMOGRAPHIC, DESCRIPTIVE, RELIABILITY_TEST, RQ_ANALYSIS, HYPOTHESES_TESTING, DISCUSSION];
        case "ECONOMICS":
          return [DESCRIPTIVE, PRE_ESTIMATION, ESTIMATION_RESULTS, DISCUSSION];
        case "AGRICULTURE":
          return [RESULTS];
        case "LAW_NON_DOCTRINAL":
          return [DEMOGRAPHIC, RQ_ANALYSIS, ...hyp, DISCUSSION];
        case "HUMANITIES":
        case "LAW_DOCTRINAL":
          return "THEMATIC";
      }
      break;
    case 5:
      switch (section) {
        case "MEDICAL_SCIENCE":
          return combined ? [SUMMARY, CONCLUSION, RECOMMENDATIONS] : [DISCUSSION, CONCLUSION, RECOMMENDATIONS];
        case "EDUCATION":
          return [SUMMARY, CONCLUSION, IMPLICATIONS, RECOMMENDATIONS];
        case "HUMANITIES":
          return [CONCLUSION, RECOMMENDATIONS];
        // NALT's final chapter, the same under both approaches ("the final chapters either under
        // doctrinal or non-doctrinal approaches are prepared in similar manner"), with the conclusion
        // LAST, Areas for Further Studies included: an external guideline, so the four-section
        // house rule above does not apply here (founder, 15 Dec 2026).
        case "LAW_DOCTRINAL":
        case "LAW_NON_DOCTRINAL":
          return [SUMMARY, RECOMMENDATIONS, CONTRIBUTION, FURTHER, CONCLUSION];
        default:
          return [SUMMARY, CONCLUSION, RECOMMENDATIONS];
      }
  }
  return null;
}

/**
 * Medical (not the combined pure-science chapter): Chapter Four is results only,
 * the discussion belongs to Chapter Five. A Discussion section there is a failure.
 */
export function forbidsDiscussionInChapterFour(section: SectionKey, ctx: SectionContext): boolean {
  return section === "MEDICAL_SCIENCE" && !(ctx.pureScience && ctx.mode === 4);
}
