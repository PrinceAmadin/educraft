/**
 * Postgraduate reports: the one place the differences between an undergraduate project, a master's
 * dissertation and a PhD thesis are written down. Pure — no database, no docx, no Claude — so the
 * prompt loader, the document assembly, the quality gate, the intake forms and
 * `npm run check:degree-level` all share one definition.
 *
 * Founder's calls (26 Nov 2026):
 *  - Postgraduate work runs through the same orchestrator and chapter gate as an undergraduate
 *    report, with a stricter review: only Green trust-tier specialists may approve its chapters.
 *  - It is longer and deeper, "especially from chapter 2, 3 and 4", every chapter well referenced
 *    and measured against published standard results or percentage values.
 *  - A master's dissertation is 150-200 body pages; a PhD thesis 250-400.
 *  - A master's dissertation is priced at a flat ₦120,000; a PhD was quote-only until 8 Dec 2026, when it got a definite price (₦200,000; ₦260,000 with data analysis).
 *
 * Six chapters are PhD only. NALT states it for law — "six in case of PhD thesis" — and it holds
 * everywhere: an undergraduate long essay and a master's dissertation both have five.
 */

/** The three levels, in the order a form offers them. Must match the Prisma `DegreeLevel` enum. */
export const DEGREE_LEVELS = ["UNDERGRADUATE", "MASTERS", "PHD"] as const;

export type DegreeLevel = (typeof DEGREE_LEVELS)[number];

export function isDegreeLevel(value: unknown): value is DegreeLevel {
  return typeof value === "string" && (DEGREE_LEVELS as readonly string[]).includes(value);
}

/** Anything above a first degree: the branch every stricter rule here hangs off. */
export function isPostgraduate(level: DegreeLevel): boolean {
  return level !== "UNDERGRADUATE";
}

// ─── Chapters ────────────────────────────────────────────────────────────────

/**
 * The most chapters a report of this level may have. Five everywhere except a PhD, which takes the
 * sixth chapter the prompt library was originally written for (`TEMPLATE_B_THEMATIC_CH5` and
 * `TEMPLATE_B_CONCLUSION` both exist in the Chapter 5 file; the five-chapter cap skips the first).
 */
export function maxChaptersFor(level: DegreeLevel): number {
  return level === "PHD" ? 6 : 5;
}

/** The chapter count a report of this level gets when the order does not say. */
export function defaultChaptersFor(level: DegreeLevel): number {
  return maxChaptersFor(level);
}

// ─── Wording ─────────────────────────────────────────────────────────────────

/**
 * What the document calls itself on its own preliminary pages: "This project", "This dissertation",
 * "This thesis". The undergraduate word is unchanged, so every existing report reads as before.
 */
export function workNoun(level: DegreeLevel): string {
  if (level === "MASTERS") return "dissertation";
  if (level === "PHD") return "thesis";
  return "project";
}

/** "A PROJECT SUBMITTED TO…", "A DISSERTATION SUBMITTED TO…". */
export function workNounUpper(level: DegreeLevel): string {
  return workNoun(level).toUpperCase();
}

/** For a screen or a dropdown. */
export function degreeLevelLabel(level: DegreeLevel): string {
  if (level === "MASTERS") return "Master's";
  if (level === "PHD") return "PhD";
  return "Undergraduate";
}

// ─── Length ──────────────────────────────────────────────────────────────────

/**
 * The body pages a report of this level aims at — the written chapters, not the bound document, so
 * preliminary pages, the instrument and appendices are all on top. Production targets, not
 * university regulations: the institution's own handbook always wins (founder, 26 Nov 2026).
 */
export function pageTargetFor(level: DegreeLevel): { min: number; max: number } {
  if (level === "MASTERS") return { min: 150, max: 200 };
  if (level === "PHD") return { min: 250, max: 400 };
  return { min: 60, max: 120 };
}

// ─── The length target the planner writes to ─────────────────────────────────

/** Words per double-spaced page, Times New Roman 12pt, 1 inch margins. The planner's own figure. */
export const WORDS_PER_PAGE = 250;

/**
 * The most words one chapter's plan may target. `parsePlanInput` in chapter-plan.ts refuses a plan
 * totalling over 20,000 words, so this leaves headroom under that. It binds on a PhD at the top of
 * its page range: a 400-page thesis would want ~22,750 words in its longest chapter. A PhD is
 * quote-only, so for now it simply comes out shorter than 400 pages; raising it means raising the
 * plan cap first.
 */
export const MAX_CHAPTER_WORDS = 18_000;

/**
 * How a report's words are shared between its chapters, as percentages. Postgraduate work is deeper
 * "especially from chapter 2, 3 and 4" (founder, 26 Nov 2026), so those three carry most of it. A
 * sixth chapter (PhD) is weighted like the fifth and the shares are normalised over whichever
 * chapters the order actually has, so a chapter-based order splits correctly too.
 */
const CHAPTER_WEIGHT: Record<number, number> = { 1: 12, 2: 26, 3: 24, 4: 28, 5: 10, 6: 10 };

/**
 * A page requirement the client typed, when it is a plain number. `Project.minimumPages` is free
 * text ("70", "Above 90", "Not Specified"), so anything that is not a number is ignored rather than
 * guessed at.
 */
export const PAGE_REQUIREMENT_RANGE = { min: 20, max: 1000 } as const;

/** What a form says when the number it was given cannot be read. */
export const PAGE_REQUIREMENT_MESSAGE = `Give the page count as a plain number between ${PAGE_REQUIREMENT_RANGE.min} and ${PAGE_REQUIREMENT_RANGE.max} (for example 180). It sets how long the report is written, so "above 90" cannot be used.`;

export function parsePageRequirement(minimumPages: string | null | undefined): number | null {
  const m = /^\s*(\d{2,4})\s*(?:pages?)?\s*$/i.exec(minimumPages ?? "");
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= PAGE_REQUIREMENT_RANGE.min && n <= PAGE_REQUIREMENT_RANGE.max ? n : null;
}

/** The whole report's word target: the client's own page requirement if they gave one, else the middle of the level's band. */
export function wordTargetFor(level: DegreeLevel, pages?: number | null): number {
  const band = pageTargetFor(level);
  const p = pages && pages > 0 ? pages : Math.round((band.min + band.max) / 2);
  return p * WORDS_PER_PAGE;
}

/**
 * One chapter's share of that target, to the nearest 50 words.
 *
 * `chapters` is the chapters this order actually has (`expectedChapters`), and by default the shares
 * are normalised over them, so a whole report written in four chapters instead of five still comes
 * out at its full length.
 *
 * `partial` is for an order that bought only SOME of a report's chapters (a chapter-based order).
 * There the denominator is the whole report, so Chapter 2 is the length Chapter 2 of that report
 * would be and the order simply comes out shorter — never the whole report's words squeezed into
 * the two chapters that were paid for.
 */
export function chapterWordTarget(
  level: DegreeLevel,
  chapter: number,
  chapters: readonly number[],
  pages?: number | null,
  opts?: { partial?: boolean },
): number {
  const weightOf = (c: number) => CHAPTER_WEIGHT[c] ?? 15;
  const denominator = opts?.partial ? wholeReportChapters(level) : chapters;
  const total = wordTargetFor(level, pages);
  const sum = denominator.reduce((n, c) => n + weightOf(c), 0) || weightOf(chapter);
  const share = (total * weightOf(chapter)) / sum;
  return Math.min(MAX_CHAPTER_WORDS, Math.round(share / 50) * 50);
}

/** 1..N for a complete report at this level: the denominator a partial order is measured against. */
export function wholeReportChapters(level: DegreeLevel): number[] {
  return Array.from({ length: maxChaptersFor(level) }, (_, i) => i + 1);
}

/**
 * Whether this level's length is set here at all. An undergraduate report takes its length from the
 * `Page count:` line in each department's prompt block, as it always has, unless the client gave a
 * page requirement of their own — so nothing about an existing report changes.
 */
export function hasOwnLengthTarget(level: DegreeLevel, minimumPages?: string | null): boolean {
  return isPostgraduate(level) || parsePageRequirement(minimumPages) !== null;
}

// ─── References ──────────────────────────────────────────────────────────────

/**
 * The fewest works the chapters must actually cite (ST12's floor). A full undergraduate report is
 * 35; postgraduate work carries its argument in its sources, so it is far higher.
 *
 * This floor and `researchTargetFor` below are one decision in two halves: the gate may only ask
 * for a number of citations the research step was told to go and find. `check:degree-level` holds
 * them together, so raising one without the other fails the build rather than the report.
 */
export function referenceFloorFor(level: DegreeLevel, chapterBased = false): number {
  if (chapterBased) return 15;
  if (level === "MASTERS") return 60;
  if (level === "PHD") return 90;
  return 35;
}

/**
 * How many relevant references the research step keeps searching for. The undergraduate figure is
 * the one the step has always used, so an undergraduate run is unchanged; postgraduate work needs
 * more because its gate asks for more (see `referenceFloorFor`), with headroom for the works that
 * are kept but never end up cited.
 */
export function researchTargetFor(level: DegreeLevel): number {
  if (level === "MASTERS") return 80;
  if (level === "PHD") return 120;
  return 50;
}

/**
 * The hard ceiling on a job's kept set: extras above it are trimmed, CORE and most-cited first.
 * Derived from the target rather than stored, so one figure per level decides both and a job that
 * was started under an older figure keeps the ceiling that matches it.
 *
 * 50 → 70 is exactly what the research step capped at before postgraduate work existed.
 */
export function referenceCeiling(targetCount: number): number {
  return Math.round(Math.max(1, targetCount) * 1.4);
}

// ─── Abstract ────────────────────────────────────────────────────────────────

/**
 * A postgraduate abstract is longer than an undergraduate one. The undergraduate band (240-320) and
 * the NALT law band (250-350) are unchanged and still decided by `abstractBand`, which calls this
 * only for postgraduate work.
 */
export function abstractBandFor(level: DegreeLevel): { min: number; max: number; targetLo: number; targetHi: number } | null {
  if (level === "MASTERS") return { min: 300, max: 400, targetLo: 320, targetHi: 370 };
  if (level === "PHD") return { min: 350, max: 500, targetLo: 380, targetHi: 450 };
  return null;
}

// ─── Which level an order is ─────────────────────────────────────────────────

/**
 * The service a client picks already says what level the work is, so the intake asks no extra
 * question: someone ordering a master's dissertation has told us by choosing it. Anything not
 * listed is undergraduate, which keeps every existing service exactly as it was.
 *
 * The admin New project form can still set the level by hand, which is how any mis-picked service is handled (a PhD was
 * also handled this way while it was quote-only, before 8 Dec 2026).
 */
const SERVICE_LEVEL: Record<string, DegreeLevel> = {
  THESIS: "MASTERS",
  "PHD-THESIS": "PHD",
  // Chapter-based postgraduate work (founder, 8 Dec 2026): the level of the full service it follows.
  "THESIS-CHAPTERS": "MASTERS",
  "PHD-CHAPTERS": "PHD",
  // Per-page formatting (11 Dec 2026): master's by default; the form asks master's or PhD
  // and intake stores PHD when picked (src/lib/formatting/rules.ts).
  "FMT-PG": "MASTERS",
  "EDFMT-PG": "MASTERS",
};

export function degreeLevelForService(serviceCode: string | null | undefined): DegreeLevel {
  return SERVICE_LEVEL[(serviceCode ?? "").trim().toUpperCase()] ?? "UNDERGRADUATE";
}

/** The service codes that sell postgraduate work, for the catalogue checks. */
export const POSTGRADUATE_SERVICE_CODES = Object.keys(SERVICE_LEVEL);

// ─── Review ──────────────────────────────────────────────────────────────────

/**
 * Postgraduate chapters may only be approved by a specialist at the Green trust tier (founder's
 * "same pipeline, stricter review"). `deriveTrustTier` in src/lib/operations/trust-tier.ts computes
 * the tier; this says which tiers may sign off at this level.
 */
export function requiresGreenReviewer(level: DegreeLevel): boolean {
  return isPostgraduate(level);
}

// ─── Every sentence the system writes about a level ──────────────────────────

export const DEGREE_LEVEL_TEXT = {
  /** The intake's own question. */
  question: "What level is this work?",
  option: {
    UNDERGRADUATE: "Undergraduate — a first degree (B.Sc, B.Eng, LL.B and the like)",
    MASTERS: "Master's — an M.Sc, M.A, M.Eng, MBA or equivalent dissertation",
    PHD: "PhD — a doctoral thesis",
  } satisfies Record<DegreeLevel, string>,
  /** Shown beside the chapter-count field. */
  chapterLimit: (level: DegreeLevel) =>
    `A ${degreeLevelLabel(level).toLowerCase()} ${workNoun(level)} has ${maxChaptersFor(level)} chapters at most.`,
  /** Shown beside the page target. */
  pageTarget: (level: DegreeLevel) => {
    const { min, max } = pageTargetFor(level);
    return `${min}-${max} pages of written chapters. Your department's own requirement comes first.`;
  },
  /** Why a PhD is not on the price list. */
  phdQuoteOnly: "A doctoral thesis is quoted after we have seen the work; it is not a list price.",
  /** The postgraduate depth rule the chapter prompts receive. */
  benchmarking:
    "This is postgraduate work. Measure each finding against published standard values or percentages and cite the work you compare it with; a postgraduate result stated without a benchmark is not finished work.",
  /** The reviewer rule, for the chapter-approval screens. */
  greenReviewerOnly: "Postgraduate chapters are approved by a Green-tier specialist only.",

  /**
   * What each level's work is called when a prompt has to name it. Every Claude call HQ makes about
   * a report was written for an undergraduate project and says so, in sentences the founder has
   * reviewed; these are the corrections appended to them, the same mechanism `LOADER_TEXT` uses on
   * the prompt .docx files, so the undergraduate wording stays byte-identical.
   */
  workDescription: {
    UNDERGRADUATE: "Nigerian undergraduate research report",
    MASTERS: "Nigerian master's dissertation",
    PHD: "Nigerian doctoral thesis",
  } satisfies Record<DegreeLevel, string>,
  /** Who the work has to be achievable by, for the objectives judge's ACHIEVABLE band. */
  achievableBy: {
    UNDERGRADUATE: "one Nigerian final-year undergraduate in a single semester",
    MASTERS: "one Nigerian master's candidate over a full research year, with supervision",
    PHD: "one Nigerian doctoral candidate over several years of supervised research",
  } satisfies Record<DegreeLevel, string>,
} as const;

/**
 * The correction appended to an undergraduate-written prompt when the work is postgraduate. Null for
 * an undergraduate report, so nothing about an existing call changes.
 *
 * `purpose` picks what the note has to put right:
 *  - "objectives": the aim and objectives being drafted or judged (depth, scope, who it is for)
 *  - "voice": the chapter being reviewed for voice
 *  - "chapter": the chapter being written (the founder's benchmarking rule)
 *  - "topics": the topic package's topics and research questions (8 Dec 2026)
 */
export function postgraduateNote(level: DegreeLevel, purpose: "objectives" | "voice" | "chapter" | "topics"): string | null {
  if (!isPostgraduate(level)) return null;
  const work = DEGREE_LEVEL_TEXT.workDescription[level];
  const label = degreeLevelLabel(level);
  const noun = workNoun(level);
  if (purpose === "voice") {
    return `This chapter is from a ${work}, not an undergraduate project. Judge its voice to the standard expected of a ${label} ${noun}: the banned constructions below are banned just the same, but depth, technical vocabulary and sustained argument are expected here and are not faults.`;
  }
  if (purpose === "topics") {
    return [
      `This is for a ${work}, not an undergraduate final year project. Read every mention above of a final year project, a final year student or an undergraduate as a ${label} ${noun}:`,
      `- a topic must be achievable by ${DEGREE_LEVEL_TEXT.achievableBy[level]}, and worth a ${noun}: narrower and deeper than an undergraduate topic, with a clear contribution to knowledge;`,
      "- a topic an undergraduate could finish in one semester is too slight here;",
      "- the published literature behind it must be deep enough for a full review at this level.",
    ].join("\n");
  }
  if (purpose === "chapter") {
    return `${DEGREE_LEVEL_TEXT.benchmarking} You are writing a chapter of a ${work}, not an undergraduate project: argue at ${label} depth, and support every claim with a cited source.`;
  }
  return [
    `This is a ${work}, not an undergraduate final year project. Judge and write to ${label} standard:`,
    `- the aim and objectives must be worth a ${noun}, not a project that could pass at first-degree level;`,
    `- ACHIEVABLE means achievable by ${DEGREE_LEVEL_TEXT.achievableBy[level]}, not by an undergraduate in a semester;`,
    "- a contribution to knowledge is expected, so an objective that only describes or summarises is weak here even where it would pass undergraduate.",
  ].join("\n");
}
