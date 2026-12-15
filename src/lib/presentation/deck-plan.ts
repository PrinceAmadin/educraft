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
import { methodFaults, type MethodList } from "./method-list";
import type { DegreeLevel } from "@/lib/degree-level";
import { resolveTemplate } from "@/lib/intake-templates";
import {
  CHART_TYPES,
  SLIDE_KINDS,
  SLIDE_LIMITS,
  clipChars, repairSlide,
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
export function middleBudget(kind: ReportKind, level: DegreeLevel, range: DeckRange, pictures = 0, methods = 0): { min: number; max: number } {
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
  // Every method of the report is shown (15 Dec 2026), so a long methodology earns the slides to show it.
  const named = Math.round(methods * 0.55);
  min += Math.round(named * 0.5);
  max += named;
  // Founder (7 Dec 2026): a deck is at most 30 slides for final year and master's, 35 for a PhD, however
  // long the report. Cover, contents and closing are three of them, and two are kept for continuations.
  const cap = deckCap(level);
  const top = Math.min(Math.max(8, max - 3), cap - 5);
  return { min: Math.min(Math.max(6, min - 3), top - 4), max: top };
}

/** The most slides a deck may have in all, cover and closing included (founder, 7 Dec 2026). */
export function deckCap(level: DegreeLevel): number {
  return level === "PHD" ? 35 : 30;
}

/** Extra slides a report's pictures earn: about one per one or two pictures, up to the level's ceiling. */
export function figureAllowance(level: DegreeLevel, pictures: number): number {
  const ceiling = level === "PHD" ? 40 : level === "MASTERS" ? 35 : 30;
  return Math.min(ceiling, Math.ceil(Math.max(0, pictures) * 0.6));
}

// ── The spine for a range ─────────────────────────────────────────────

/** A defence of the work so far: it starts at Chapter One and stops before the results. */
export function isProgressDefence(range: DeckRange): boolean {
  return range.from === 1 && range.to < range.of && range.to <= 3;
}

/** What a defence on these chapters must show, in order. `methods`: the range has a methodology that was read and listed. */
export function spineFor(kind: ReportKind, range: DeckRange, methods = false): string[] {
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
      kind === "SEMINAR" ? "Introduction and background of the topic" : "Background of the study: what the field is, why it matters, what is known. Then the problem, in the report's own terms",
      "The aim and objectives exactly as the report states them (an objectives slide)",
      "Research questions or hypotheses, where the report has them",
      "Scope and significance",
    );
  }
  if (has(2)) out.push("The literature: the key studies and what each found, the theory or framework, and the gap this study fills");
  if (methods) {
    out.push(
      "The methodology, the largest part of the talk: how the study was designed and why, the architecture where a system or device was made, the data or materials and where they came from, what was measured, how the data were prepared, then every model or method on its own slide (how it works, how it was set up, why it suits this work), and how the results were validated",
    );
  } else if (has(3)) {
    out.push(kind === "SEMINAR" ? "How the topic works: the principles, the process or the architecture, using the report's diagrams" : "What Chapter Three sets out, in the order it sets it out: for an argument, each step of it and its authorities; for a design or a study, how it was done");
  }
  if (has(4)) out.push("The results: the key figures as a KPI slide, the report's tables as native charts or tables, and what each shows; then the discussion against the literature");
  if (has(last) && last > 1) out.push("Summary of findings, conclusion, recommendations and contribution to knowledge");
  if (isProgressDefence(range)) out.push("What the finished work is expected to give, and what remains to be done (this is a defence of the work so far: no results and no conclusion slides)");
  return out;
}

// ── What Claude is told ───────────────────────────────────────────────

export const DECK_TEXT = {
  system: [
    "You plan the slides for a student's defence presentation at a Nigerian university, from their own report.",
    "You choose each slide from a fixed catalogue and write its words; the slides are then set in the school's presentation template, so you never describe colours, fonts or layout.",
    "The slide kinds:",
    "- method: one method, model, rule or calculation explained, in 2 to 4 points, each a short heading and one or two plain sentences (at most 34 words): how it works, how it was set up here, why it suits this work. Add 'equation' when the report gives one, copied exactly as the report writes it between [EQ] and the bar. Add a drawing when the method runs in stages: 'layers' is then 2 to 5 columns of boxes from left to right (1 to 3 boxes each, no name), and 'links' the arrows. Give a slide a drawing or an equation, not both, and with either one at most 3 points. A method slide without a drawing also takes a 'photo'. On a model's slide the first point says how the model works, in words a lecturer from another department would follow, and a drawing shows it ('Ten inputs', 'Weighted sum', 'Probability', 'Responder'). Its scores belong on the one slide that compares the models, not here.",
    "- diagram: the architecture of the system or device (titled 'System architecture', or the report's own name for it with the word architecture in it), or another arrangement of parts, drawn as 1 to 4 layers of named boxes joined by arrows. Use only parts the report names. Keep each box label to 4 words and its detail to 5.",
    "- process: 3 to 6 steps in order, each a short label and one sentence (data preparation, a procedure).",
    "- figure: one of the report's pictures, large, with up to 3 short points beside it. figures: 2 to 4 related photographs or simple plots side by side. A diagram with lettering in it (a data flow, a flowchart, an entity-relationship diagram, a circuit) is unreadable at that size, so it has a figure slide of its own; leave out one that says nothing the others do not.",
    "- table: the report's own figures in up to 8 rows (groups, specifications, a comparison of models, key studies with what each found). chart: figures that are easier seen than read. kpi: 2 to 4 headline figures.",
    "- cards: 2 to 4 short headings, each with one plain sentence: at most 30 words with two, 22 with three, 16 with four.",
    "- bullets: 2 to 5 points. statement: one key sentence (the aim, the gap), with an optional supporting line. comparison: two sides, up to 4 points each. objectives: as named.",
    "Write for a panel listening in a room and a client reading on a phone: one message per slide, plain words, nothing that needs a paragraph. The student does the talking, so the slide carries the substance and not a script.",
    "It must read as the student's own work. Say the actual thing: the real values, settings, materials, names and reasons from the report, never a general remark that would suit any project. Give each slide as many points as it needs, so the slides do not all have three points of the same length. Word each heading for what that slide says ('300 shallow trees', 'Why not deep learning'), and never use the same set of headings on slide after slide. The same heading is never on more than two slides. Titles name the subject in up to 6 words ('Random forest', 'Data preparation'), with no colon and no slogan. Write an abbreviation out the first time it is on a slide ('the sucrose preference test (SPT)'). Write a subscript with an underscore ('φ_j'). Do not end points with a moral or a summary.",
    "Never use stock phrases such as 'In today's world', 'plays a pivotal role', 'delve', 'furthermore', 'it is worth noting', 'robust', 'seamless', 'leverage' or 'comprehensive', and never claim that something 'remains' important.",
    "Everything comes from the report. Never invent a number, a finding, a source or a name. Every number on a slide must be a number the report states, written as the report gives it (you may round it).",
    "A chart or table must use figures from one of the report's own tables or lists; name that table in sourceTable. Bar or column to compare, line for change over time, pie only for parts of one whole with at most six parts. Every chart, table and figure has a caption saying what it shows ('Groups and treatments in the mouse experiment', never just 'Table 3.1' or a section number). A picture is shown once in the whole deck, with the caption the report gives it.",
    "A figure slide shows one of the report's own pictures, named by its picture key exactly as listed. Never ask for a picture that is not listed.",
    "Use the report's own objectives word for word on the objectives slide.",
    "Referencing is always required: every slide on the background, the problem, the literature or a method taken from another author, and any fact or figure from another author, gives its references in 'source' in the report's own citation form. Never invent a reference.",
    "'part' is the part of the talk a slide belongs to ('Background', 'Literature review', 'Methodology'). Use 3 to 7 parts in all, in order, the same words on every slide of a part: they become the outline slide. It is not shown on the slide itself.",
    "'photo' goes on every slide that has no picture, table, chart or drawing, because that slide is half photograph: 1 to 3 plain words for a photograph that would suit it, naming a real, visible thing or place ('laboratory mouse', 'cassava farm', 'hospital ward', 'circuit board'). It must be something any photo library has plenty of. Never an abstract idea, a person's name, a school, a place name or the project's title. On slides about violence, illness, poverty or crime ask for a place or an object, never people. Give different words to different slides. 'coverPhotos' are three ways of saying what the cover could show, the most exact first and the last a common scene from the field that any photo library has ('laboratory mouse', 'medicine capsules', 'scientist in laboratory').",
  ].join("\n"),
  brief: (p: { title: string; department: string; level: string; kind: ReportKind; range: string; spine: string[]; budget: { min: number; max: number }; pictures: { key: string; caption: string | null }[]; methods?: MethodList | null; alone?: boolean; noScreens?: boolean }) =>
    [
      `REPORT: ${p.title}`,
      `DEPARTMENT: ${p.department}`,
      `LEVEL: ${p.level}${p.kind === "SEMINAR" ? " (seminar)" : p.kind === "IT" ? " (industrial training / SIWES report)" : ""}`,
      `THIS DEFENCE COVERS: ${p.range}`,
      "",
      `Plan between ${p.budget.min} and ${p.budget.max} slides, never more (the cover, the outline and the closing slide are added for you; do not include them). Count them before you record the plan.`,
      `A kpi figure is shown large, so its value is at most ${SLIDE_LIMITS.statValueChars} characters ("63.5%", "3.84", "₦42,000"); put what it means, and any test statistic, in its label or in the note.`,
      "",
      "Cover, in this order:",
      ...p.spine.map((s, i) => `${i + 1}. ${s}`),
      ...(p.methods
        ? [
            "",
            "EVERY METHOD IN THE REPORT. Each one below must be explained on a slide. Put its id in that slide's 'covers', and name it in the slide's own words. A plan that leaves one out is refused.",
            ...p.methods.items.map((m) => `- ${m.id}: ${m.name} (${m.type}${m.section ? `, section ${m.section}` : ""}${m.main ? ", MAIN" : ""})`),
            ...(p.alone ? ["Each MAIN item has a slide of its own. The others may share a slide with what they belong to. At least 40% of all the slides must be on the methodology."] : ["The panel also has results to hear, so items that belong together may share a slide."]),
            ...(p.methods.builds === "none"
              ? []
              : p.methods.architecturePicture
                ? [`Show the architecture with the report's own diagram: picture ${p.methods.architecturePicture}, on a figure slide.`]
                : [`The report has no architecture diagram, so draw one on a diagram slide from ${p.methods.architectureSection ? `section ${p.methods.architectureSection}` : "what it says"}: the parts it names, how they are grouped, and what passes between them.`]),
          ]
        : []),
      ...(p.noScreens ? ["", "This is a defence of the work so far, so do not show or describe the finished application's pages or screens. Explain how it is designed and how it works."] : []),
      "",
      p.pictures.length
        ? `THE REPORT'S PICTURES (use only these keys). Use every one that shows the work, the important ones on a slide of their own:\n${p.pictures.map((x) => `- ${x.key}${x.caption ? `: ${x.caption}` : ""}`).join("\n")}`
        : "There are no pictures to show from these chapters: do not plan figure or figures slides.",
    ].join("\n"),
  sourceHeading: (range: string) => `THE REPORT (${range}), as written:`,
  refused: (problems: string[], plan?: string) =>
    [
      "Your last plan was sent back for these reasons:",
      ...problems.map((p) => `- ${p}`),
      ...(plan ? ["", "YOUR LAST PLAN:", plan, "", "Record the whole plan again with every one of these put right. Keep the other slides as they are. To make room for a slide, merge two that belong together or leave out the least important."] : ["Plan again and put every one right."]),
    ].join("\n"),
  refusal: {
    badRange: (of: number) => `Pick a chapter, or a run of chapters, between 1 and ${of}.`,
    notWritten: (n: number[]) => `${n.length === 1 ? `Chapter ${n[0]} is` : `Chapters ${n.join(", ")} are`} not written yet, so a deck cannot be made on ${n.length === 1 ? "it" : "them"}.`,
  },
} as const;

// ── The tool ──────────────────────────────────────────────────────────

const STR = { type: "string" };
const STRS = { type: "array", items: STR };
const BOX = { type: "object", properties: { id: { ...STR, description: "A short id, different for every box of the drawing." }, label: { ...STR, description: "Up to 4 words." }, detail: { ...STR, description: "Up to 5 words, optional." } }, required: ["id", "label"] };
const LINKS = { type: "array", items: { type: "object", properties: { from: STR, to: STR, label: STR }, required: ["from", "to"] }, description: "The arrows: from one box id to another." };

export const DECK_PLAN_TOOL = {
  name: "record_deck_plan",
  description: "Record the whole deck plan: the middle slides in order, each from the slide catalogue.",
  input_schema: {
    type: "object",
    properties: {
      coverPhotos: { ...STRS, description: "Three searches for the cover photograph, 1 to 3 plain words each, the most exact first." },
      slides: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: SLIDE_KINDS.filter((k) => !["cover", "closing", "contents", "section"].includes(k)) },
            part: { ...STR, description: "The part of the talk this slide belongs to, e.g. 'Methodology'. The same words on every slide of the part." },
            title: { ...STR, description: "The slide title: the subject, up to 6 words." },
            covers: { ...STRS, description: "The ids of the report's methods this slide explains, e.g. ['M3']." },
            photo: { ...STR, description: "1 to 3 plain words for a photograph that suits the slide, when it shows no picture of the report." },
            lead: { ...STR, description: "bullets: an optional opening sentence." },
            bullets: { ...STRS, description: "bullets: up to 5 points, each under 28 words." },
            aim: { ...STR, description: "objectives: the aim as the report states it." },
            items: { ...STRS, description: "objectives: the objectives as the report states them." },
            stats: { type: "array", items: { type: "object", properties: { value: { ...STR, description: `The figure alone, at most ${SLIDE_LIMITS.statValueChars} characters.` }, label: STR }, required: ["value", "label"] }, description: "kpi: 2 to 4 headline figures from the report." },
            note: { ...STR, description: "kpi: one line under the figures." },
            chartType: { type: "string", enum: [...CHART_TYPES] },
            categories: STRS,
            series: { type: "array", items: { type: "object", properties: { name: STR, values: { type: "array", items: { type: "number" } } }, required: ["name", "values"] } },
            caption: { ...STR, description: "chart, table, figure: what it shows, e.g. 'Table 4.3 · Respondents by age group'." },
            takeaway: { ...STR, description: "chart, table, figures: one sentence on what it shows." },
            sourceTable: { ...STR, description: "chart, table: the report table the figures come from, e.g. 'Table 4.3'." },
            header: STRS,
            rows: { type: "array", items: STRS },
            imageKey: { ...STR, description: "figure: a picture key from the list, exactly." },
            points: { ...STRS, description: "figure: up to 3 points beside it." },
            explain: { type: "array", items: { type: "object", properties: { heading: STR, text: STR }, required: ["heading", "text"] }, description: "method: 2 to 4 points, each a short heading and up to 34 words." },
            equation: { ...STR, description: "method: the report's own equation, exactly as written between [EQ] and the bar." },
            layers: { type: "array", items: { type: "object", properties: { name: STR, boxes: { type: "array", items: BOX } }, required: ["name", "boxes"] }, description: "diagram: 1 to 4 named layers from top to bottom. method: 2 to 5 columns from left to right, name left empty." },
            links: LINKS,
            images: { type: "array", items: { type: "object", properties: { imageKey: { ...STR, description: "A picture key from the list, exactly." }, caption: { ...STR, description: "What this picture shows, short." } }, required: ["imageKey", "caption"] }, description: "figures: 2 to 4 pictures." },
            statement: { ...STR, description: "statement: the one sentence, up to 40 words." },
            support: { ...STR, description: "statement: an optional supporting line." },
            cards: { type: "array", items: { type: "object", properties: { heading: STR, text: STR }, required: ["heading", "text"] }, description: "cards: 2 to 4 cards, each a heading and one sentence: up to 30 words with two cards, 22 with three, 16 with four." },
            left: { type: "object", properties: { heading: STR, points: STRS } },
            right: { type: "object", properties: { heading: STR, points: STRS } },
            steps: { type: "array", items: { type: "object", properties: { label: STR, detail: STR }, required: ["label"] } },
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

/** An equation without its spacing, brackets and script marks, so two ways of typing it meet. */
function mathKey(s: string): string {
  return s
    .replace(/^\s*\[EQ\]/i, "")
    .replace(/\|\s*[\d.]*\s*\[\/EQ\]\s*$/i, "")
    .replace(/\[\/EQ\]\s*$/i, "")
    .replace(/[\s(){}[\]_^*·×.,]/g, "")
    .replace(/[‐‑–−]/g, "-")
    .replace(/Σ/g, "∑")
    .replace(/\\|∖/g, "∖")
    .toLowerCase();
}

/** The report's own equations, as it writes them, by what they say. */
function reportEquations(sourceText: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of sourceText.matchAll(/\[EQ\]([\s\S]*?)\[\/EQ\]/g)) {
    const text = m[1].replace(/\|\s*[A-Z]?[\d.]+\s*$/i, "").trim().replace(/(\d)if\b/g, "$1 if");
    if (text) out.set(mathKey(text), text);
  }
  return out;
}

const MISSING_KICKER = "__no_label__";

/** One raw slide from the tool → a SlideSpec, or why it cannot be one. */
export function toSlideSpec(raw: unknown): SlideSpec | string {
  if (!raw || typeof raw !== "object") return "a slide that is not an object";
  const r = raw as Record<string, unknown>;
  const kind = str(r.kind) as SlideKind;
  if (!(SLIDE_KINDS as readonly string[]).includes(kind)) return `an unknown slide kind "${str(r.kind)}"`;
  // A missing label is filled from the section the slide sits in (validateDeckPlan).
  const kicker = voice(str(r.part) || str(r.kicker)) || MISSING_KICKER;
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
      // Lifted from a sentence in the report: the list's own punctuation goes, the words stay.
      return { kind, kicker, title, aim: str(r.aim) || undefined, items: strs(r.items).map((t) => t.replace(/[;,.]?\s*(?:\band)?\s*$/i, "").replace(/^(?:\(?[ivx\d]+[.)]\s*)/i, "").replace(/^\p{Ll}/u, (c) => c.toUpperCase())), notes };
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
    case "table": {
      const rows = (Array.isArray(r.rows) ? r.rows : []).map((row) => (Array.isArray(row) ? row.map(str) : []));
      // A heading row sent as the first row is still the heading row.
      const header = strs(r.header).length ? strs(r.header) : rows.length > 1 ? (rows.shift() ?? []) : [];
      return { kind, kicker, title, header, rows, caption: str(r.caption), takeaway: str(r.takeaway) ? voice(str(r.takeaway)) : undefined, sourceTable: str(r.sourceTable) || undefined, notes };
    }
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
        points: (Array.isArray(r.explain) ? r.explain : Array.isArray(r.points) ? r.points : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>;
          return { heading: voice(str(o.heading)), text: voice(str(o.text)) };
        }),
        equation: str(r.equation) || undefined,
        flow: Array.isArray(r.layers) ? drawing(r) : r.flow && typeof r.flow === "object" ? drawing({ links: r.links, ...(r.flow as Record<string, unknown>) }) : undefined,
        notes,
      };
    case "diagram":
      return { kind, kicker, title, ...drawing(r), caption: str(r.caption) || undefined, notes };
  }
}

/** A photograph's search words: plain words only, so nothing about the client or the school is ever sent out. */
export function photoWords(v: unknown): string | undefined {
  const words = str(v).toLowerCase().replace(/[^a-z\s-]/g, " ").split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 4 ? words.join(" ") : undefined;
}

/** The layers of boxes and the arrows between them, as the plan gives them. */
function drawing(r: Record<string, unknown>): Pick<DiagramSlide, "layers" | "links"> {
  const rows = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (x ?? {}) as Record<string, unknown>);
  return {
    layers: rows(r.layers ?? r.columns).map((l) => ({ name: str(l.name), boxes: rows(l.boxes).map((b) => ({ id: str(b.id), label: str(b.label), detail: str(b.detail) || undefined })) })),
    links: rows(r.links).map((k) => ({ from: str(k.from), to: str(k.to), label: str(k.label) || undefined })),
  };
}

/** Arrows between boxes that are there, each drawn once. */
function soundLinks(d: Pick<DiagramSlide, "layers" | "links">): DiagramSlide["links"] {
  const ids = new Set(d.layers.flatMap((l) => l.boxes.map((b) => b.id)));
  const seen = new Set<string>();
  return d.links.filter((k) => {
    const key = `${k.from}>${k.to}`;
    if (!ids.has(k.from) || !ids.has(k.to) || k.from === k.to || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A method's drawing when it can be drawn (2 to 5 columns, at most 4 boxes each, no box named twice); the points stand without it otherwise. */
function soundFlow(f: Pick<DiagramSlide, "layers" | "links">): Pick<DiagramSlide, "layers" | "links"> | undefined {
  const layers = f.layers.filter((l) => l.boxes.length);
  const ids = layers.flatMap((l) => l.boxes.map((b) => b.id));
  if (layers.length < 2 || layers.length > 5 || layers.some((l) => l.boxes.length > 4) || new Set(ids).size !== ids.length) return undefined;
  const links = soundLinks({ layers, links: f.links });
  return links.length ? { layers, links } : undefined;
}

export interface DeckPlanCheck {
  slides: SlideSpec[];
  /** Faults that send the plan back. */
  problems: string[];
  /** Faults accepted after one refusal, kept for the specialist. */
  soft: string[];
  /** What a photograph for the cover would show. */
  coverPhotos?: string[];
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

export function styleFaults(slides: readonly SlideSpec[]): string[] {
  const out: string[] = [];
  const at = new Map<string, number[]>();
  slides.forEach((s, i) => {
    if (s.kind === "method") {
      for (const p of s.points) at.set(p.heading.toLowerCase(), [...(at.get(p.heading.toLowerCase()) ?? []), i + 1]);
      if ((s.flow || s.equation) && s.points.length > 3) out.push(`Slide ${i + 1} ("${s.title}") has ${s.points.length} points beside its ${s.flow ? "drawing" : "equation"}; keep the 3 that matter most.`);
    }
    if (s.kind === "figures" && s.images.length > 2 && s.images.some((m) => /diagram|flow ?chart|entity|schema|circuit|architecture/i.test(m.caption))) out.push(`Slide ${i + 1} ("${s.title}") sets ${s.images.length} diagrams side by side, too small to read. Give each one that matters a figure slide of its own.`);
  });
  for (const [h, on] of at) if (on.length > 2) out.push(`The heading "${h}" is on slides ${on.join(", ")}. Word each heading for what that slide says.`);
  return out;
}

/** The references of a slide, two lines at most: one too many goes whole, never cut in the middle of a name. */
export function wholeSources(t: string, max = 220): string {
  if (t.length <= max) return t.trim();
  const at = t.slice(0, max + 1).lastIndexOf(";");
  return at > 12 ? t.slice(0, at).trim() : clipChars(t, max);
}

export function validateDeckPlan(
  raw: unknown,
  ctx: { sourceText: string; pictureKeys: ReadonlySet<string>; budget: { min: number; max: number }; refusalsSoFar: number; methods?: MethodList | null; alone?: boolean; cap?: number; screens?: ReadonlySet<string> },
): DeckPlanCheck {
  const problems: string[] = [];
  const soft: string[] = [];
  const list = slideListFrom(raw);
  if (!list) return { slides: [], problems: ["The plan has no list of slides."], soft };
  let top: unknown = raw;
  if (typeof top === "string") {
    try {
      top = JSON.parse(top);
    } catch {
      top = null;
    }
  }
  const coverPhotos: string[] = top && typeof top === "object" ? strs((top as Record<string, unknown>).coverPhotos).flatMap((w) => photoWords(w) ?? []).slice(0, 3) : [];
  const slides: SlideSpec[] = [];
  const equations = reportEquations(ctx.sourceText);
  list.forEach((r, i) => {
    const s = toSlideSpec(r);
    if (typeof s === "string") problems.push(`Slide ${i + 1} is ${s}.`);
    // Cosmetic slips are fixed here rather than sending the whole plan back.
    else {
      const fixed = repairSlide(s).slide;
      const src = r && typeof r === "object" ? str((r as Record<string, unknown>).source).trim() : "";
      if (src && "kicker" in fixed) (fixed as { source?: string }).source = wholeSources(/^sources?:/i.test(src) ? src : `Source: ${src}`);
      const row = (r ?? {}) as Record<string, unknown>;
      if ("kicker" in fixed) {
        const photo = photoWords(row.photo);
        if (photo) fixed.photo = photo;
        const covers = strs(row.covers).map((x) => x.toUpperCase().match(/^M\d+/)?.[0] ?? "").filter(Boolean);
        if (covers.length) fixed.covers = [...new Set(covers)];
      }
      // An equation is shown only as the report writes it.
      if (fixed.kind === "method" && fixed.equation) {
        const own = equations.get(mathKey(fixed.equation));
        if (own) fixed.equation = own;
        else {
          soft.push(`Slide ${i + 1} ("${fixed.title}"): its equation was not as the report writes it, so it was left out. Add it by hand.`);
          fixed.equation = undefined;
        }
        if (fixed.equation) fixed.flow = undefined;
      }
      if (fixed.kind === "method" && fixed.flow) fixed.flow = soundFlow(fixed.flow);
      if (fixed.kind === "diagram") {
        fixed.links = soundLinks(fixed);
        // The panel looks for the words.
        if (ctx.methods && ctx.methods.builds !== "none" && !ctx.methods.architecturePicture && !/architecture/i.test(fixed.title) && !list.some((x) => /architecture/i.test(str((x as Record<string, unknown>)?.title)))) {
          fixed.caption = fixed.caption ?? fixed.title;
          fixed.title = "System architecture";
        }
      }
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
  if (slides.length < ctx.budget.min || slides.length > Math.min(ctx.budget.max + planOverrun(ctx.budget.max), (ctx.cap ?? 99) - 4)) problems.push(`Plan ${ctx.budget.min} to ${ctx.budget.max} slides; this plan has ${slides.length}.`);
  slides.forEach((s, i) => {
    const barred = s.kind === "figure" ? [s.imageKey] : s.kind === "figures" ? s.images.map((im) => im.imageKey) : [];
    if (barred.some((k) => ctx.screens?.has(k))) {
      problems.push(`Slide ${i + 1} shows the finished application. A defence of the work so far does not.`);
      return;
    }
    if (s.kind === "figure" && !ctx.pictureKeys.has(s.imageKey)) problems.push(`Slide ${i + 1} asks for picture "${s.imageKey}", which is not one of the report's pictures.`);
    if (s.kind === "figures") for (const im of s.images) if (!ctx.pictureKeys.has(im.imageKey)) problems.push(`Slide ${i + 1} asks for picture "${im.imageKey}", which is not one of the report's pictures.`);
  });
  // What the report did must all be there; after two refusals what is still missing is listed for a person instead.
  const missed = ctx.methods ? methodFaults(slides, ctx.methods, ctx.alone ?? false) : { block: [], note: [] };
  if (ctx.refusalsSoFar < 2) problems.push(...missed.block);
  else soft.push(...missed.block);
  soft.push(...missed.note);
  const seen = new Map<string, number>();
  slides.forEach((s, i) => {
    for (const k of s.kind === "figure" ? [s.imageKey] : s.kind === "figures" ? s.images.map((im) => im.imageKey) : []) {
      if (seen.has(k)) problems.push(`Slide ${i + 1} shows the same picture as slide ${seen.get(k)}. Show each picture once; make slide ${i + 1} another kind of slide.`);
      else seen.set(k, i + 1);
    }
  });
  // Half of these slides is a photograph; one that names none looks for another scene from the field.
  const scenes = coverPhotos.slice(1);
  let turn = 0;
  for (const s of slides) if (scenes.length && ["bullets", "cards", "objectives", "statement", "comparison", "process", "kpi"].includes(s.kind) && "kicker" in s && !s.photo) s.photo = scenes[turn++ % scenes.length];
  // The marks of a machine: one set of headings on every slide, and pictures too small to read. Asked for once; never worth a third plan.
  if (ctx.refusalsSoFar === 0) problems.push(...styleFaults(slides));
  const numberFaults: string[] = [];
  slides.forEach((s, i) => {
    const untraced = untracedNumbers(shownNumbers(s), ctx.sourceText);
    if (untraced.length) numberFaults.push(`Slide ${i + 1} ("${"title" in s ? s.title : s.kind}") shows ${untraced.slice(0, 5).join(", ")}, which the report does not state.`);
  });
  if (ctx.refusalsSoFar < 2) problems.push(...numberFaults);
  else soft.push(...numberFaults);
  return { slides, problems, soft, coverPhotos };
}

/**
 * The slides in a text that is nearly JSON (seen live: one bracket too many after a drawing). Each
 * slide is read by itself from its own opening brace to the brace that closes it, so one slip costs
 * at most one slide; what is missing then is for the checks to say.
 */
function slidesInBrokenJson(text: string): unknown[] | null {
  const start = text.indexOf("[");
  if (start < 0) return null;
  const out: unknown[] = [];
  let depth = 0;
  let from = -1;
  let quoted = false;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === "{") {
      if (depth === 0) from = i;
      depth++;
    } else if (c === "}" && depth > 0) {
      depth--;
      if (depth === 0) {
        try {
          const o = JSON.parse(text.slice(from, i + 1)) as Record<string, unknown>;
          if (typeof o.kind === "string") out.push(o);
        } catch {
          // this slide could not be read
        }
      }
    }
  }
  return out.length ? out : null;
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
      return slidesInBrokenJson(t);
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

/** The outline slide: the plan's section slides (older decks), else the parts of the talk its slides name; none under three. */
export function contentsFrom(slides: readonly SlideSpec[]): SlideSpec | null {
  const sections = slides.filter((s): s is Extract<SlideSpec, { kind: "section" }> => s.kind === "section").map((s) => s.title);
  const parts = [...new Set(slides.map((s) => ("kicker" in s ? s.kicker.trim() : "")).filter(Boolean))];
  const items = sections.length ? sections : parts;
  return items.length >= 3 ? { kind: "contents", items: items.slice(0, SLIDE_LIMITS.contents) } : null;
}
