/**
 * The deck plan: what Claude is asked for, the slide budget, the spine a range
 * of chapters calls for, and the checks a returned plan must pass before any
 * slide is built.
 *
 * Claude only chooses the middle slides (from the catalogue in slide-types.ts)
 * and writes their words; the cover and the closing slide are built by code
 * from the project's own record, so a name, a supervisor or a title can never
 * be invented. Every number on a slide must be a number the report states
 * (the paper arm's PQ13 tracer), and every figure must be one of the report's
 * own pictures.
 *
 * Pure, browser-safe. Every sentence sent to Claude is in DECK_TEXT.
 */

import { untracedNumbers } from "@/lib/publication/paper-rules";
import { fixMechanicalVoice } from "@/lib/quality/voice-scan";
import type { DegreeLevel } from "@/lib/degree-level";
import { resolveTemplate } from "@/lib/intake-templates";
import {
  CHART_TYPES,
  SLIDE_KINDS,
  SLIDE_LIMITS,
  repairSlide,
  slideShapeProblems,
  slideText,
  type ChartType,
  type DiagramSlide,
  type SlideKind,
  type SlideSpec,
} from "./slide-types";

// ── What kind of report, which chapters ───────────────────────────────

export type ReportKind = "PROJECT" | "SEMINAR" | "IT";

/** Services a deck can be drawn from: every written report, never a paper, slides or a CV. */
export function deckEligible(serviceCode: string | null | undefined, template: string | null | undefined): boolean {
  const code = (serviceCode ?? "").toUpperCase();
  if (!template || code === "PUB" || code.startsWith("PPT-")) return false;
  const t = resolveTemplate(template);
  return t === "academic_fyp" || t === "academic_seminar" || t === "academic_it" || t === "academic_termpaper" || t === "academic_ent";
}

/** A linked slides order (a deck bought for a report): its Presentation tab reads the parent report. */
export function isSlidesOrder(serviceCode: string | null | undefined, parentProjectId: string | null | undefined): boolean {
  return Boolean(parentProjectId) && (serviceCode ?? "").toUpperCase().startsWith("PPT-");
}

/**
 * A defence-slides order with no report of ours behind it (8 Dec 2026): the
 * student brings their own report. Its deck reads the .docx they uploaded with
 * the order, as a whole document; with no .docx it stays manual.
 */
export function isStandaloneSlidesOrder(serviceCode: string | null | undefined, parentProjectId: string | null | undefined): boolean {
  return !parentProjectId && (serviceCode ?? "").toUpperCase().startsWith("PPT-");
}

/** Projects whose page shows the Presentation tab: every report, and every slides order (linked or standalone). */
export function hasDeckTab(serviceCode: string | null | undefined, template: string | null | undefined, parentProjectId: string | null | undefined): boolean {
  return deckEligible(serviceCode, template) || isSlidesOrder(serviceCode, parentProjectId) || isStandaloneSlidesOrder(serviceCode, parentProjectId);
}

export function reportKindFor(serviceCode: string | null | undefined): ReportKind {
  const c = (serviceCode ?? "").toUpperCase();
  if (c === "SEM") return "SEMINAR";
  if (c.startsWith("IT-")) return "IT";
  return "PROJECT";
}

export interface DeckRange {
  from: number;
  to: number;
  /** How many chapters the report has in all. */
  of: number;
}

/** Plain words for a range: "Chapters 1 to 3", "Chapter 4", "the whole report". */
export function rangeLabel(r: DeckRange): string {
  if (r.from === 1 && r.to === r.of) return "the whole report";
  return r.from === r.to ? `Chapter ${r.from}` : `Chapters ${r.from} to ${r.to}`;
}

export function chaptersIn(r: Pick<DeckRange, "from" | "to">): number[] {
  const out: number[] = [];
  for (let n = r.from; n <= r.to; n++) out.push(n);
  return out;
}

/** A deck may cover one chapter or a continuous run of them, all of them written. */
export function checkDeckRange(written: readonly number[], of: number, from: number, to: number): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > of) return { ok: false, error: DECK_TEXT.refusal.badRange(of) };
  const missing = chaptersIn({ from, to }).filter((n) => !written.includes(n));
  if (missing.length) return { ok: false, error: DECK_TEXT.refusal.notWritten(missing) };
  return { ok: true };
}

// ── The slide budget ──────────────────────────────────────────────────

/** Whole-report budgets (the standard: 15–20 target, 25 hard for undergraduate work). */
export const DECK_BUDGET: Record<"SEMINAR" | "IT" | DegreeLevel, { min: number; max: number }> = {
  SEMINAR: { min: 12, max: 18 },
  IT: { min: 12, max: 18 },
  UNDERGRADUATE: { min: 15, max: 20 },
  MASTERS: { min: 18, max: 25 },
  PHD: { min: 22, max: 30 },
};

/**
 * The middle slides Claude writes (the cover and the closing slide are added
 * by code, and a contents slide when there are three or more sections). A
 * partial range gets a share of the whole budget, never fewer than 6.
 */
export function middleBudget(kind: ReportKind, level: DegreeLevel, range: DeckRange, pictures = 0): { min: number; max: number } {
  const base = kind === "PROJECT" ? DECK_BUDGET[level] : DECK_BUDGET[kind];
  const share = (range.to - range.from + 1) / Math.max(1, range.of);
  const whole = share >= 0.999;
  let min = whole ? base.min : Math.max(8, Math.round(base.min * share + 3));
  let max = whole ? base.max : Math.max(min + 4, Math.round(base.max * share + 4));
  // The length follows the report's figures (founder, 7 Dec 2026): a figure-heavy engineering
  // defence reaches 40 to 60 slides (Prince & Dave's ran 60); a text-heavy report stays near 20.
  const extra = figureAllowance(level, pictures);
  min += Math.round(extra * 0.4);
  max += extra;
  // Founder (7 Dec 2026): a deck is at most 30 slides for final year and master's, 35 for a PhD, however
  // long the report. Cover, contents and closing are three of them, and two are kept for continuations.
  const cap = level === "PHD" ? 35 : 30;
  const top = Math.min(Math.max(8, max - 3), cap - 5);
  return { min: Math.min(Math.max(6, min - 3), top - 4), max: top };
}

/** Extra slides a report's pictures earn: about one per one or two pictures, up to the level's ceiling. */
export function figureAllowance(level: DegreeLevel, pictures: number): number {
  const ceiling = level === "PHD" ? 40 : level === "MASTERS" ? 35 : 30;
  return Math.min(ceiling, Math.ceil(Math.max(0, pictures) * 0.6));
}

// ── The spine for a range ─────────────────────────────────────────────

/** What a defence on these chapters must show, in order. */
export function spineFor(kind: ReportKind, range: DeckRange): string[] {
  const has = (n: number) => n >= range.from && n <= range.to;
  const last = range.of;
  if (kind === "IT") {
    return [
      "The company or organisation: who they are, what they do, the department the student worked in",
      "The work done: the tasks, tools and skills learnt, with the report's own photographs as figures",
      "Problems met and how they were handled",
      "What was learnt, and recommendations to the company, the school and future students",
    ];
  }
  const out: string[] = [];
  if (has(1)) {
    out.push(
      kind === "SEMINAR" ? "Introduction and background of the topic" : "Background and the problem the study addresses",
      "The aim and objectives exactly as the report states them (an objectives slide)",
      "Research questions or hypotheses, where the report has them",
      "Significance and scope, briefly",
    );
  }
  if (has(2)) out.push("The literature in brief: the key studies and theories, the framework, and the gap this study fills");
  if (has(3)) out.push(kind === "SEMINAR" ? "How the topic works: the principles, the process or the architecture, using the report's diagrams" : "The methodology: design, population and sample, instruments or materials, and how the data were analysed; for a design or build, the system block diagram and the design steps");
  if (has(4)) out.push("The results: the key figures as a KPI slide, the report's tables as native charts or tables, and what each shows; then the discussion against the literature");
  if (has(last) && last > 1) out.push("Summary of findings, conclusion, recommendations and contribution to knowledge");
  if (!has(last) && range.from === 1) {
    out.push("Close on what comes next: the expected outcomes and the plan for the remaining work (this is a defence of the work so far, so there are no results or conclusion slides)");
  }
  return out;
}

// ── What Claude is told ───────────────────────────────────────────────

export const DECK_TEXT = {
  system: [
    "You plan the slides for a student's defence presentation at a Nigerian university, from their own report.",
    "You choose each slide from a fixed catalogue and write its words; the design is applied afterwards by code, so you never describe colours, fonts or layout.",
    "The deck is led by the work itself: supervisors and panels are won by the student's own diagrams, photographs, plots, screenshots and tables, not by text. Wherever the report has a picture of what is being discussed, show it.",
    "Pick the slide kind that fits what the slide has to show:",
    "- figure: one picture large, with up to 3 short points beside it (a block diagram, a circuit, a plot, a photograph, a screenshot).",
    "- figures: 2 to 4 related pictures side by side, each with its own caption (four views of a prototype, a set of simulation results, before and after).",
    "- statement: one key sentence set large (the problem, the gap, the headline finding), with an optional supporting line.",
    "- cards: 2 to 4 numbered cards, each a short heading and one plain sentence: at most 30 words with two cards, 22 with three, 16 with four (significance, scope, contributions, components of a system).",
    "- bullets: up to 5 short numbered points, only when there is no picture to show.",
    "- objectives, kpi, chart, table, comparison, process (3 to 6 steps), section, contents: as named.",
    "Write for a panel listening in a room and for a client reading on a phone: one message per slide, short points, no paragraphs on a slide. Put what the student should SAY in the slide's notes (a short script, under 120 words); notes are kept for the defence prep document, never shown on the slide.",
    "Everything comes from the report. Never invent a number, a finding, a source or a name. Every number on a slide must be a number the report states, written as the report gives it (you may round it).",
    "A chart or table must use figures from one of the report's own tables; name that table in sourceTable. Choose a chart when it shows the pattern faster than the table would: bar or column to compare, line for change over time or along a scale, pie only for parts of one whole with at most six parts.",
    "A figure slide shows one of the report's own pictures, named by its picture key exactly as listed. Its caption says what the picture shows. Never ask for a picture that is not listed.",
    "Write plainly, as the student would speak: no stock phrases such as 'In today's world', 'plays a pivotal role', 'delve', 'furthermore', 'it is worth noting', and no claim that something 'remains' important.",
    "Use the report's own objectives word for word on the objectives slide.",
    "A defence that covers Chapter One opens with a Background of the Study slide (what the field is, why it matters, what is known), before the problem statement.",
    "Referencing is always required: every slide on the background, the problem, the literature, or any fact or figure taken from another author gives its references in 'source', in the report's own citation form, taken from the report's own text. Never invent a reference.",
    "When the work is a system, an app or a platform, show it convincingly: plan at least two or three of the report's screenshots or photographs of it (a figures slide for a set of screens, figure slides for the key ones).",
    "Call the record_deck_plan tool once with the whole plan.",
  ].join("\n"),
  brief: (p: { title: string; department: string; level: string; kind: ReportKind; range: string; spine: string[]; budget: { min: number; max: number }; pictures: { key: string; caption: string | null }[] }) =>
    [
      `REPORT: ${p.title}`,
      `DEPARTMENT: ${p.department}`,
      `LEVEL: ${p.level}${p.kind === "SEMINAR" ? " (seminar)" : p.kind === "IT" ? " (industrial training / SIWES report)" : ""}`,
      `THIS DEFENCE COVERS: ${p.range}`,
      "",
      `Plan between ${p.budget.min} and ${p.budget.max} slides IN ALL, section slides included (the cover, a contents slide and the closing slide are added for you; do not include them). Count them before you record the plan: a plan over ${p.budget.max} is refused.`,
      `That is ${p.spine.length} section slides (one per part below) and between ${Math.max(1, p.budget.min - p.spine.length)} and ${Math.max(1, p.budget.max - p.spine.length)} other slides. Merge points rather than add slides.`,
      `A kpi figure is shown large, so its value is at most ${SLIDE_LIMITS.statValueChars} characters ("63.5%", "3.84", "₦42,000"); put what it means, and any test statistic, in its label or in the note.`,
      "Every chart, table and figure slide has a caption saying what it shows.",
      "Cover, in this order:",
      ...p.spine.map((s, i) => `${i + 1}. ${s}`),
      "Start each part of the spine with a section slide (kind 'section', number '01', '02', ...).",
      "",
      p.pictures.length
        ? `THE REPORT'S PICTURES (use only these keys). Use every one that shows the work: give an important picture its own figure slide, and group related pictures on a figures slide. Only leave out a picture that repeats another or shows nothing of the work:\n${p.pictures.map((x) => `- ${x.key}${x.caption ? ` — ${x.caption}` : ""}`).join("\n")}`
        : "The chapters in this range have no pictures: do not plan figure or figures slides; use statement, cards, process, kpi, chart and table slides so the deck is still visual.",
    ].join("\n"),
  sourceHeading: (range: string) => `THE REPORT (${range}), as written:`,
  refused: (problems: string[]) => `Your last plan was refused for these reasons. Plan again and fix every one:\n${problems.map((p) => `- ${p}`).join("\n")}`,
  refusal: {
    badRange: (of: number) => `Pick a chapter, or a run of chapters, between 1 and ${of}.`,
    notWritten: (n: number[]) => `${n.length === 1 ? `Chapter ${n[0]} is` : `Chapters ${n.join(", ")} are`} not written yet, so a deck cannot be made on ${n.length === 1 ? "it" : "them"}.`,
  },
} as const;

// ── The tool ──────────────────────────────────────────────────────────

const STR = { type: "string" };
const STRS = { type: "array", items: STR };

export const DECK_PLAN_TOOL = {
  name: "record_deck_plan",
  description: "Record the whole deck plan: the middle slides in order, each from the slide catalogue.",
  input_schema: {
    type: "object",
    properties: {
      slides: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: SLIDE_KINDS.filter((k) => !["cover", "closing", "method", "diagram"].includes(k)) },
            kicker: { ...STR, description: "Short uppercase label above the title (the part of the talk), up to 32 characters." },
            title: { ...STR, description: "The slide title, up to 70 characters." },
            number: { ...STR, description: "section: '01', '02', ..." },
            line: { ...STR, description: "section: one line under the title." },
            lead: { ...STR, description: "bullets: an optional opening sentence." },
            bullets: { ...STRS, description: "bullets: up to 5 points, each under 28 words." },
            aim: { ...STR, description: "objectives: the aim as the report states it." },
            items: { ...STRS, description: "objectives: the objectives as the report states them; contents: the parts of the talk." },
            stats: { type: "array", items: { type: "object", properties: { value: { ...STR, description: `The figure alone, at most ${SLIDE_LIMITS.statValueChars} characters.` }, label: STR }, required: ["value", "label"] }, description: "kpi: 2 to 4 headline figures from the report." },
            note: { ...STR, description: "kpi: one line under the figures." },
            chartType: { type: "string", enum: [...CHART_TYPES] },
            categories: STRS,
            series: { type: "array", items: { type: "object", properties: { name: STR, values: { type: "array", items: { type: "number" } } }, required: ["name", "values"] } },
            caption: { ...STR, description: "chart, table, figure: what it shows, e.g. 'Table 4.3 · Respondents by age group'." },
            takeaway: { ...STR, description: "chart, figures: one sentence on what it shows." },
            sourceTable: { ...STR, description: "chart, table: the report table the figures come from, e.g. 'Table 4.3'." },
            header: STRS,
            rows: { type: "array", items: STRS },
            imageKey: { ...STR, description: "figure: a picture key from the list, exactly." },
            points: { ...STRS, description: "figure: up to 3 points beside it." },
            images: { type: "array", items: { type: "object", properties: { imageKey: { ...STR, description: "A picture key from the list, exactly." }, caption: { ...STR, description: "What this picture shows, short." } }, required: ["imageKey", "caption"] }, description: "figures: 2 to 4 pictures." },
            statement: { ...STR, description: "statement: the one sentence, up to 40 words." },
            support: { ...STR, description: "statement: an optional supporting line." },
            cards: { type: "array", items: { type: "object", properties: { heading: STR, text: STR }, required: ["heading", "text"] }, description: "cards: 2 to 4 cards, each a heading and one sentence: up to 30 words with two cards, 22 with three, 16 with four." },
            left: { type: "object", properties: { heading: STR, points: STRS } },
            right: { type: "object", properties: { heading: STR, points: STRS } },
            steps: { type: "array", items: { type: "object", properties: { label: STR, detail: STR }, required: ["label"] } },
            notes: { ...STR, description: "What the student says on this slide, under 120 words." },
            source: { ...STR, description: "References for this slide, shown at its foot, in the report's own citation form: 'Source: Okafor (2021); WHO (2023)'. Required on every slide that reports the background, the problem, the literature or any figure taken from another author." },
          },
          required: ["kind"],
        },
      },
    },
    required: ["slides"],
  },
} as const;

// ── Reading and checking a plan ───────────────────────────────────────

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : typeof v === "string" && v.trim() ? v.split(/\n+/).map((s) => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean) : []);
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[,%\s]/g, "")) : NaN);
const voice = (s: string): string => fixMechanicalVoice(s).text;

const MISSING_KICKER = "__no_label__";

/** One raw slide from the tool → a SlideSpec, or why it cannot be one. */
export function toSlideSpec(raw: unknown): SlideSpec | string {
  if (!raw || typeof raw !== "object") return "a slide that is not an object";
  const r = raw as Record<string, unknown>;
  const kind = str(r.kind) as SlideKind;
  if (!(SLIDE_KINDS as readonly string[]).includes(kind)) return `an unknown slide kind "${str(r.kind)}"`;
  // A missing label is filled from the section the slide sits in (validateDeckPlan).
  const kicker = voice(str(r.kicker)) || MISSING_KICKER;
  const title = voice(str(r.title));
  const notes = str(r.notes) ? voice(str(r.notes)) : undefined;
  const side = (v: unknown) => {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    return { heading: str(o.heading), points: strs(o.points).map(voice) };
  };
  switch (kind) {
    case "cover":
    case "closing":
      return `a ${kind} slide (those are added for you)`;
    case "contents":
      return { kind, items: strs(r.items), notes };
    case "section":
      return { kind, number: str(r.number) || "01", title, line: str(r.line) || undefined, notes };
    case "bullets":
      return { kind, kicker, title, lead: str(r.lead) ? voice(str(r.lead)) : undefined, bullets: strs(r.bullets).map(voice), notes };
    case "objectives":
      return { kind, kicker, title, aim: str(r.aim) || undefined, items: strs(r.items), notes };
    case "kpi":
      return { kind, kicker, title, stats: (Array.isArray(r.stats) ? r.stats : []).map((x) => ({ value: str((x as Record<string, unknown>)?.value), label: voice(str((x as Record<string, unknown>)?.label)) })), note: str(r.note) ? voice(str(r.note)) : undefined, notes };
    case "chart": {
      const chartType = (CHART_TYPES as readonly string[]).includes(str(r.chartType)) ? (str(r.chartType) as ChartType) : "column";
      const series = (Array.isArray(r.series) ? r.series : []).map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return { name: str(o.name) || "Value", values: (Array.isArray(o.values) ? o.values : []).map(num) };
      });
      return { kind, kicker, title, chartType, categories: strs(r.categories), series, caption: str(r.caption), takeaway: str(r.takeaway) ? voice(str(r.takeaway)) : undefined, sourceTable: str(r.sourceTable) || undefined, notes };
    }
    case "table":
      return { kind, kicker, title, header: strs(r.header), rows: (Array.isArray(r.rows) ? r.rows : []).map((row) => (Array.isArray(row) ? row.map(str) : [])), caption: str(r.caption), sourceTable: str(r.sourceTable) || undefined, notes };
    case "figure":
      return { kind, kicker, title, imageKey: str(r.imageKey), caption: str(r.caption), points: strs(r.points).map(voice), notes };
    case "figures":
      return {
        kind,
        kicker,
        title,
        images: (Array.isArray(r.images) ? r.images : typeof r.images === "string" ? (slideListFrom(r.images) ?? []) : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { imageKey: str(o.imageKey), caption: voice(str(o.caption)) };
        }),
        takeaway: str(r.takeaway) ? voice(str(r.takeaway)) : undefined,
        notes,
      };
    case "statement":
      return { kind, kicker, title, statement: voice(str(r.statement) || str(r.lead) || title), support: str(r.support) ? voice(str(r.support)) : undefined, notes };
    case "cards":
      return {
        kind,
        kicker,
        title,
        cards: (Array.isArray(r.cards) ? r.cards : typeof r.cards === "string" ? (slideListFrom(r.cards) ?? []) : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { heading: voice(str(o.heading)), text: voice(str(o.text)) };
        }),
        notes,
      };
    case "comparison":
      return { kind, kicker, title, left: side(r.left), right: side(r.right), notes };
    case "process":
      return {
        kind,
        kicker,
        title,
        steps: (Array.isArray(r.steps) ? r.steps : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { label: voice(str(o.label)), detail: str(o.detail) ? voice(str(o.detail)) : undefined };
        }),
        notes,
      };
    case "method":
      return {
        kind,
        kicker,
        title,
        points: (Array.isArray(r.points) ? r.points : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { heading: voice(str(o.heading)), text: voice(str(o.text)) };
        }),
        equation: str(r.equation) || undefined,
        flow: r.flow && typeof r.flow === "object" ? drawing(r.flow as Record<string, unknown>) : undefined,
        notes,
      };
    case "diagram":
      return { kind, kicker, title, ...drawing(r), caption: str(r.caption) || undefined, notes };
  }
}

/** The layers of boxes and the arrows between them, as the plan gives them. */
function drawing(r: Record<string, unknown>): Pick<DiagramSlide, "layers" | "links"> {
  const rows = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (x ?? {}) as Record<string, unknown>);
  return {
    layers: rows(r.layers).map((l) => ({ name: str(l.name), boxes: rows(l.boxes).map((b) => ({ id: str(b.id), label: str(b.label), detail: str(b.detail) || undefined })) })),
    links: rows(r.links).map((k) => ({ from: str(k.from), to: str(k.to), label: str(k.label) || undefined })),
  };
}

export interface DeckPlanCheck {
  slides: SlideSpec[];
  /** Faults that send the plan back. */
  problems: string[];
  /** Faults accepted after one refusal, kept for the specialist. */
  soft: string[];
}

/** The numbers a slide shows (not its notes): what the number tracer checks. */
function shownNumbers(s: SlideSpec): string {
  const text = slideText(s).join("\n");
  if (s.kind === "chart") return `${text}\n${s.series.flatMap((x) => x.values).join(" ")}`;
  return text;
}

/**
 * Checks a returned plan. Blocking: an unknown kind, a slide over its limits,
 * a picture not in the report, a count outside the budget, a number the report
 * never states. Numbers are blocking on the first two tries and soft after,
 * so one stubborn rounding cannot fail a whole deck (the checks still flag it).
 */
/** How far past the slide budget a plan may run before it is sent back (a full report's defence often needs a few more). */
export function planOverrun(max: number): number {
  return Math.ceil(max * 0.3);
}

export function validateDeckPlan(
  raw: unknown,
  ctx: { sourceText: string; pictureKeys: ReadonlySet<string>; budget: { min: number; max: number }; refusalsSoFar: number },
): DeckPlanCheck {
  const problems: string[] = [];
  const soft: string[] = [];
  const list = slideListFrom(raw);
  if (!list) return { slides: [], problems: ["The plan has no list of slides."], soft };
  const slides: SlideSpec[] = [];
  list.forEach((r, i) => {
    const s = toSlideSpec(r);
    if (typeof s === "string") problems.push(`Slide ${i + 1} is ${s}.`);
    // Cosmetic slips are fixed here rather than sending the whole plan back.
    else {
      const fixed = repairSlide(s).slide;
      const src = r && typeof r === "object" ? str((r as Record<string, unknown>).source).trim() : "";
      if (src && "kicker" in fixed) (fixed as { source?: string }).source = (/^sources?:/i.test(src) ? src : `Source: ${src}`).slice(0, 220);
      slides.push(fixed);
    }
  });
  // A slide without its own label takes the title of the section it sits in.
  let part = "Overview";
  for (const s of slides) {
    if (s.kind === "section") part = s.title.slice(0, SLIDE_LIMITS.kickerChars);
    else if ("kicker" in s && s.kicker === MISSING_KICKER) (s as { kicker: string }).kicker = part;
  }
  slides.forEach((s, i) => problems.push(...slideShapeProblems(s, i + 1)));
  // A plan a few slides over the standard is kept (the Slide count check warns); a far longer one goes back.
  if (slides.length < ctx.budget.min || slides.length > ctx.budget.max + planOverrun(ctx.budget.max)) problems.push(`Plan ${ctx.budget.min} to ${ctx.budget.max} slides; this plan has ${slides.length}.`);
  slides.forEach((s, i) => {
    if (s.kind === "figure" && !ctx.pictureKeys.has(s.imageKey)) problems.push(`Slide ${i + 1} asks for picture "${s.imageKey}", which is not one of the report's pictures.`);
    if (s.kind === "figures") for (const im of s.images) if (!ctx.pictureKeys.has(im.imageKey)) problems.push(`Slide ${i + 1} asks for picture "${im.imageKey}", which is not one of the report's pictures.`);
  });
  const numberFaults: string[] = [];
  slides.forEach((s, i) => {
    const untraced = untracedNumbers(shownNumbers(s), ctx.sourceText);
    if (untraced.length) numberFaults.push(`Slide ${i + 1} ("${"title" in s ? s.title : s.kind}") shows ${untraced.slice(0, 5).join(", ")}, which the report does not state.`);
  });
  if (ctx.refusalsSoFar < 2) problems.push(...numberFaults);
  else soft.push(...numberFaults);
  return { slides, problems, soft };
}

/**
 * The slide list from a tool reply, however it came: { slides: [...] }, the
 * list itself, or either sent as a line of JSON text (seen live on other runs).
 */
export function slideListFrom(raw: unknown, depth = 0): unknown[] | null {
  if (depth > 3 || raw == null) return null;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t.startsWith("{") && !t.startsWith("[")) return null;
    try {
      return slideListFrom(JSON.parse(t), depth + 1);
    } catch {
      return null;
    }
  }
  if (Array.isArray(raw)) return raw.length ? raw : null;
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of ["slides", "plan", "deck"]) if (k in o) return slideListFrom(o[k], depth + 1);
  }
  return null;
}

/** The [IMAGE: key | WxH] pictures in the report text, each with the caption next to it. */
export function picturesIn(text: string): { key: string; width: number; height: number; caption: string | null }[] {
  const lines = text.split(/\r?\n/);
  const out: { key: string; width: number; height: number; caption: string | null }[] = [];
  lines.forEach((l, i) => {
    const m = /^\[IMAGE:\s*([^|\]]+?)\s*\|\s*(\d{1,5})x(\d{1,5})\s*\]$/.exec(l.trim());
    if (!m) return;
    const near = [lines[i + 1], lines[i + 2], lines[i - 1]].map((x) => (x ?? "").trim()).find((x) => /^(?:\*\*)?Fig(?:ure|\.)?\s*\d/i.test(x));
    out.push({ key: m[1], width: Number(m[2]), height: Number(m[3]), caption: near ? near.replace(/\*\*/g, "").slice(0, 160) : null });
  });
  return out;
}

/** The contents slide, built from the plan's section slides when there are three or more. */
export function contentsFrom(slides: readonly SlideSpec[]): SlideSpec | null {
  const items = slides.filter((s): s is Extract<SlideSpec, { kind: "section" }> => s.kind === "section").map((s) => s.title);
  return items.length >= 3 ? { kind: "contents", items: items.slice(0, SLIDE_LIMITS.contents * 2) } : null;
}
