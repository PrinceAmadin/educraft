/**
 * The slide catalogue: every kind of slide a deck may use, and the limits each
 * holds. Mined from the template library's recurring slide types (cover,
 * contents, section divider, big-number stats, comparison, timeline, figure,
 * thank-you) and built to the house standard instead of copied.
 *
 * The plan Claude writes is only ever a list of these specs; the layout and
 * the PowerPoint builder are code, so a deck cannot drift from the standard.
 *
 * Pure, browser-safe.
 */

export const SLIDE_KINDS = [
  "cover",
  "contents",
  "section",
  "bullets",
  "objectives",
  "kpi",
  "chart",
  "table",
  "figure",
  "figures",
  "statement",
  "cards",
  "comparison",
  "process",
  "method",
  "diagram",
  "closing",
] as const;
export type SlideKind = (typeof SLIDE_KINDS)[number];

export const CHART_TYPES = ["column", "bar", "line", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

interface Base {
  /** The speaker's script for this slide (PowerPoint's notes pane). */
  notes?: string;
}
interface Titled extends Base {
  /** Small uppercase label above the title ("METHODOLOGY"). */
  kicker: string;
  title: string;
  /** References for what the slide reports, set at its foot ("Source: Okafor (2021); WHO (2023)"). */
  source?: string;
  /** A continuation slide carries on the numbering (03, 04 after 01, 02). */
  startAt?: number;
  /** What a photograph for this slide would show, in a few general words ("laboratory mouse"). */
  photo?: string;
  /** Ids from the method list that this slide explains. */
  covers?: string[];
}

export interface CoverSlide extends Base {
  kind: "cover";
  title: string;
  subtitle?: string;
  presenter?: string;
  supervisor?: string;
  institution?: string;
  date?: string;
}
export interface ContentsSlide extends Base {
  kind: "contents";
  items: string[];
}
export interface SectionSlide extends Base {
  kind: "section";
  number: string;
  title: string;
  line?: string;
}
export interface BulletsSlide extends Titled {
  kind: "bullets";
  lead?: string;
  bullets: string[];
}
export interface ObjectivesSlide extends Titled {
  kind: "objectives";
  aim?: string;
  items: string[];
}
export interface KpiSlide extends Titled {
  kind: "kpi";
  stats: { value: string; label: string }[];
  note?: string;
}
export interface ChartSlide extends Titled {
  kind: "chart";
  chartType: ChartType;
  categories: string[];
  series: { name: string; values: number[] }[];
  /** "Table 4.3 · Respondents by age group" — what the chart shows. */
  caption: string;
  /** One sentence: what the audience should take from it. */
  takeaway?: string;
  /** Which report table the numbers come from (checked against the report). */
  sourceTable?: string;
}
export interface TableSlide extends Titled {
  kind: "table";
  header: string[];
  rows: string[][];
  caption: string;
  /** One sentence: what the audience should take from it. */
  takeaway?: string;
  sourceTable?: string;
}
export interface FigureSlide extends Titled {
  kind: "figure";
  /** A picture key from the report ("media/image3.png"). */
  imageKey: string;
  caption: string;
  points: string[];
}
/** Two to four of the report's pictures side by side, each with its own (a), (b) caption. */
export interface FiguresSlide extends Titled {
  kind: "figures";
  images: { imageKey: string; caption: string }[];
  /** One line on what the pictures show together. */
  takeaway?: string;
}
/** One key sentence, set large: a problem, a gap, a finding. */
export interface StatementSlide extends Titled {
  kind: "statement";
  statement: string;
  /** A supporting line under it (a figure, a source). */
  support?: string;
}
/** Two to four numbered cards, each a short heading and a line or two. */
export interface CardsSlide extends Titled {
  kind: "cards";
  cards: { heading: string; text: string }[];
}
export interface ComparisonSlide extends Titled {
  kind: "comparison";
  left: { heading: string; points: string[] };
  right: { heading: string; points: string[] };
}
export interface ProcessSlide extends Titled {
  kind: "process";
  steps: { label: string; detail?: string }[];
}
/** One method, model or calculation explained: how it works, why it was chosen, how it was set up. */
export interface MethodSlide extends Titled {
  kind: "method";
  points: { heading: string; text: string }[];
  /** The report's own equation, as written between [EQ] and the bar. */
  equation?: string;
  /** The method drawn as it runs, from left to right: columns of boxes joined by arrows. */
  flow?: Pick<DiagramSlide, "layers" | "links">;
}
/** A system or process drawn as layers of boxes joined by arrows: editable shapes, not a picture. */
export interface DiagramSlide extends Titled {
  kind: "diagram";
  layers: { name: string; boxes: { id: string; label: string; detail?: string }[] }[];
  links: { from: string; to: string; label?: string }[];
  caption?: string;
}
export interface ClosingSlide extends Base {
  kind: "closing";
  title: string;
  line?: string;
}

export type SlideSpec =
  | CoverSlide
  | ContentsSlide
  | SectionSlide
  | BulletsSlide
  | ObjectivesSlide
  | KpiSlide
  | ChartSlide
  | TableSlide
  | FigureSlide
  | FiguresSlide
  | StatementSlide
  | CardsSlide
  | ComparisonSlide
  | ProcessSlide
  | MethodSlide
  | DiagramSlide
  | ClosingSlide;

/** How many plan attempts a deck run gets before it stops for a person (shown on the card). */
export const MAX_PLAN_ATTEMPTS = 3;

/** The limits a slide must keep, so the room can read it. */
export const SLIDE_LIMITS = {
  titleChars: 70,
  kickerChars: 32,
  bulletWords: 28,
  bullets: 5,
  objectives: 6,
  contents: 8,
  stats: { min: 2, max: 4 },
  statValueChars: 10,
  statLabelChars: 110,
  chartCategories: 12,
  chartSeries: 2,
  tableColumns: 6,
  tableRows: 8,
  figurePoints: 3,
  figures: { min: 2, max: 4 },
  cards: { min: 2, max: 4 },
  cardWords: 30, // two cards; three take 22 and four 16 (cardWordsFor), so 20 pt text fits a narrow column
  statementWords: 40,
  comparisonPoints: 4,
  steps: { min: 3, max: 6 },
  methodPoints: { min: 2, max: 4 },
  methodWords: 34,
  layers: { min: 1, max: 4 },
  layerBoxes: 6,
  notesWords: 160,
} as const;

/** Words a card may carry: the more cards side by side, the narrower each column (founder: large type). */
export function cardWordsFor(cards: number): number {
  return cards >= 4 ? 16 : cards === 3 ? 22 : SLIDE_LIMITS.cardWords;
}

export function isSlideKind(v: unknown): v is SlideKind {
  return typeof v === "string" && (SLIDE_KINDS as readonly string[]).includes(v);
}

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** The plain text a slide shows, for checks (voice scan, number tracing). */
export function slideText(s: SlideSpec): string[] {
  switch (s.kind) {
    case "cover":
      return [s.title, s.subtitle ?? ""].filter(Boolean);
    case "contents":
      return s.items;
    case "section":
      return [s.title, s.line ?? ""].filter(Boolean);
    case "bullets":
      return [s.title, s.lead ?? "", ...s.bullets].filter(Boolean);
    case "objectives":
      return [s.title, s.aim ?? "", ...s.items].filter(Boolean);
    case "kpi":
      return [s.title, ...s.stats.map((x) => `${x.value} ${x.label}`), s.note ?? ""].filter(Boolean);
    case "chart":
      return [s.title, s.caption, s.takeaway ?? ""].filter(Boolean);
    case "table":
      return [s.title, s.caption, ...s.header, ...s.rows.flat()];
    case "figure":
      return [s.title, s.caption, ...s.points];
    case "figures":
      return [s.title, ...s.images.map((i) => i.caption), s.takeaway ?? ""].filter(Boolean);
    case "statement":
      return [s.title, s.statement, s.support ?? ""].filter(Boolean);
    case "cards":
      return [s.title, ...s.cards.flatMap((c) => [c.heading, c.text])];
    case "comparison":
      return [s.title, s.left.heading, ...s.left.points, s.right.heading, ...s.right.points];
    case "process":
      return [s.title, ...s.steps.flatMap((x) => [x.label, x.detail ?? ""])].filter(Boolean);
    case "method":
      return [s.title, ...s.points.flatMap((x) => [x.heading, x.text])].filter(Boolean);
    case "diagram":
      return [s.title, ...s.layers.flatMap((l) => [l.name, ...l.boxes.flatMap((b) => [b.label, b.detail ?? ""])]), ...s.links.map((l) => l.label ?? ""), s.caption ?? ""].filter(Boolean);
    case "closing":
      return [s.title, s.line ?? ""].filter(Boolean);
  }
}

/** Shape problems with a slide spec, in plain words; [] when it is sound. */
export function slideShapeProblems(s: SlideSpec, n: number): string[] {
  const at = `Slide ${n} (${s.kind})`;
  const out: string[] = [];
  const L = SLIDE_LIMITS;
  const titled = "title" in s ? s.title : "";
  if ("title" in s && !s.title.trim()) out.push(`${at} has no title.`);
  if (titled.length > L.titleChars) out.push(`${at}: the title is longer than ${L.titleChars} characters.`);
  if ("kicker" in s && s.kicker.length > L.kickerChars) out.push(`${at}: the label above the title is longer than ${L.kickerChars} characters.`);
  if (s.notes && wordCount(s.notes) > L.notesWords) out.push(`${at}: the speaker notes run past ${L.notesWords} words.`);
  const long = (arr: string[], what: string) => {
    arr.forEach((b, i) => {
      if (wordCount(b) > L.bulletWords) out.push(`${at}: ${what} ${i + 1} is longer than ${L.bulletWords} words.`);
    });
  };
  switch (s.kind) {
    case "contents":
      if (!s.items.length || s.items.length > L.contents) out.push(`${at}: list 1 to ${L.contents} items.`);
      break;
    case "bullets":
      if (!s.bullets.length) out.push(`${at} has no points.`);
      long(s.bullets, "point");
      break;
    case "objectives":
      if (!s.items.length || s.items.length > L.objectives) out.push(`${at}: list 1 to ${L.objectives} objectives.`);
      break;
    case "kpi":
      if (s.stats.length < L.stats.min || s.stats.length > L.stats.max) out.push(`${at}: use ${L.stats.min} to ${L.stats.max} figures.`);
      s.stats.forEach((x, i) => {
        if (x.value.length > L.statValueChars) out.push(`${at}: figure ${i + 1} ("${x.value}") is too long to show large.`);
        if (x.label.length > L.statLabelChars) out.push(`${at}: the label of figure ${i + 1} is longer than ${L.statLabelChars} characters.`);
      });
      break;
    case "chart": {
      if (!s.categories.length || s.categories.length > L.chartCategories) out.push(`${at}: use 1 to ${L.chartCategories} categories.`);
      if (!s.series.length || s.series.length > L.chartSeries) out.push(`${at}: use 1 or ${L.chartSeries} series.`);
      if (s.chartType === "pie" && s.series.length > 1) out.push(`${at}: a pie chart takes one series.`);
      for (const ser of s.series) {
        if (ser.values.length !== s.categories.length) out.push(`${at}: series "${ser.name}" has ${ser.values.length} values for ${s.categories.length} categories.`);
        if (ser.values.some((v) => !Number.isFinite(v))) out.push(`${at}: series "${ser.name}" has a value that is not a number.`);
      }
      if (!s.caption.trim()) out.push(`${at} has no caption saying what the chart shows.`);
      break;
    }
    case "table":
      if (!s.header.length || s.header.length > L.tableColumns) out.push(`${at}: use 1 to ${L.tableColumns} columns.`);
      if (!s.rows.length) out.push(`${at} has no rows.`);
      s.rows.forEach((r, i) => {
        if (r.length !== s.header.length) out.push(`${at}: row ${i + 1} has ${r.length} cells for ${s.header.length} columns.`);
      });
      if (!s.caption.trim()) out.push(`${at} has no caption.`);
      break;
    case "figure":
      if (!s.imageKey.trim()) out.push(`${at} names no picture.`);
      if (!s.caption.trim()) out.push(`${at} has no caption describing the picture.`);
      if (s.points.length > L.figurePoints) out.push(`${at}: keep to ${L.figurePoints} points beside a figure.`);
      long(s.points, "point");
      break;
    case "figures":
      if (s.images.length < L.figures.min || s.images.length > L.figures.max) out.push(`${at}: show ${L.figures.min} to ${L.figures.max} pictures.`);
      s.images.forEach((im, i) => {
        if (!im.imageKey.trim()) out.push(`${at}: picture ${i + 1} names no picture.`);
      });
      break;
    case "statement":
      if (!s.statement.trim()) out.push(`${at} has no statement.`);
      if (wordCount(s.statement) > L.statementWords) out.push(`${at}: the statement is longer than ${L.statementWords} words.`);
      break;
    case "cards":
      if (s.cards.length < L.cards.min || s.cards.length > L.cards.max) out.push(`${at}: use ${L.cards.min} to ${L.cards.max} cards.`);
      break;
    case "comparison":
      if (s.left.points.length > L.comparisonPoints || s.right.points.length > L.comparisonPoints) out.push(`${at}: keep each side to ${L.comparisonPoints} points.`);
      long([...s.left.points, ...s.right.points], "point");
      break;
    case "process":
      if (s.steps.length < L.steps.min || s.steps.length > L.steps.max) out.push(`${at}: use ${L.steps.min} to ${L.steps.max} steps.`);
      break;
    case "method":
      if (s.points.length < L.methodPoints.min || s.points.length > L.methodPoints.max) out.push(`${at}: explain the method in ${L.methodPoints.min} to ${L.methodPoints.max} points.`);
      break;
    case "diagram": {
      if (s.layers.length < L.layers.min || s.layers.length > L.layers.max) out.push(`${at}: use ${L.layers.min} to ${L.layers.max} layers.`);
      const ids = s.layers.flatMap((l) => l.boxes.map((b) => b.id));
      if (ids.length < 3) out.push(`${at}: a diagram needs at least 3 boxes.`);
      if (new Set(ids).size !== ids.length) out.push(`${at}: two boxes share an id.`);
      if (s.layers.some((l) => !l.boxes.length || l.boxes.length > L.layerBoxes)) out.push(`${at}: keep each layer to ${L.layerBoxes} boxes.`);
      for (const k of s.links) if (!ids.includes(k.from) || !ids.includes(k.to)) out.push(`${at}: an arrow joins a box that is not there ("${k.from}" to "${k.to}").`);
      break;
    }
    default:
      break;
  }
  return out;
}

// ── Repairs ───────────────────────────────────────────────────────────

/** Cuts text to at most `max` characters at a word boundary (no ellipsis: a slide reads as written). */
export function clipChars(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:\-–—]+$/, "");
}

/** Cuts text to at most `max` words, ending at a sentence where one closes in the last third. */
export function clipWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= max) return text.trim();
  const kept = words.slice(0, max).join(" ");
  const stop = Math.max(kept.lastIndexOf(". "), kept.lastIndexOf("? "), kept.lastIndexOf("! "));
  // A point a little over is set smaller by the slide; a sentence is never cut off in the middle for it.
  if (stop <= kept.length * 0.66 && words.length <= max * 1.5) return text.trim();
  return stop > kept.length * 0.66 ? kept.slice(0, stop + 1) : kept.replace(/[,;:]+$/, "") + ".";
}

/**
 * Fixes what is cosmetic, so a whole plan is never sent back for it: a missing
 * caption takes the table's own name or the slide title; an over-long title,
 * label, figure label, point or speaker note is cut at a word; extra figures,
 * points or steps are dropped; a table row is padded or cut to its header.
 * What it cannot fix (a number the report does not state, a picture it does
 * not have, chart data that does not add up) is still for slideShapeProblems
 * and the plan checks. Returns the repaired slide and a line per repair.
 */
export function repairSlide(s: SlideSpec): { slide: SlideSpec; repairs: string[] } {
  const L = SLIDE_LIMITS;
  const repairs: string[] = [];
  const x = { ...s } as SlideSpec;
  const fix = <T,>(what: string, before: T, after: T): T => {
    if (JSON.stringify(before) !== JSON.stringify(after)) repairs.push(what);
    return after;
  };
  const points = (arr: string[], max: number, what: string) => fix(what, arr, arr.slice(0, max).map((p) => clipWords(p, L.bulletWords)));
  if ("title" in x && typeof x.title === "string") x.title = fix("title shortened", x.title, clipChars(x.title, L.titleChars));
  if ("kicker" in x && typeof x.kicker === "string") x.kicker = fix("label shortened", x.kicker, clipChars(x.kicker, L.kickerChars));
  if (x.notes) x.notes = fix("speaker notes shortened", x.notes, clipWords(x.notes, L.notesWords));
  switch (x.kind) {
    case "bullets":
      x.bullets = points(x.bullets, Number.MAX_SAFE_INTEGER, "points shortened");
      break;
    case "objectives":
      x.items = fix("objectives cut to the limit", x.items, x.items.slice(0, L.objectives));
      break;
    case "contents":
      x.items = fix("contents cut to the limit", x.items, x.items.slice(0, L.contents));
      break;
    case "kpi":
      x.stats = fix("figures tidied", x.stats, x.stats.slice(0, L.stats.max).map((st) => ({ value: st.value.trim(), label: clipChars(st.label, L.statLabelChars) })));
      break;
    case "chart":
      if (!x.caption.trim()) x.caption = fix("caption added", x.caption, x.sourceTable?.trim() || x.title);
      break;
    case "table": {
      if (!x.caption.trim()) x.caption = fix("caption added", x.caption, x.sourceTable?.trim() || x.title);
      const width = Math.min(x.header.length, L.tableColumns);
      if (width) {
        x.header = fix("columns cut to the limit", x.header, x.header.slice(0, width));
        x.rows = fix("rows fitted to the header", x.rows, x.rows.map((r) => (r.length >= width ? r.slice(0, width) : [...r, ...Array.from({ length: width - r.length }, () => "")])));
      }
      break;
    }
    case "figure":
      if (!x.caption.trim()) x.caption = fix("caption added", x.caption, x.title);
      x.points = points(x.points, L.figurePoints, "points beside the figure trimmed");
      break;
    case "figures":
      x.images = fix("pictures trimmed", x.images, x.images.slice(0, L.figures.max).map((im, i) => ({ imageKey: im.imageKey.trim(), caption: im.caption.trim() || `(${"abcd"[i]})` })));
      break;
    case "statement":
      x.statement = fix("statement shortened", x.statement, clipWords(x.statement, L.statementWords));
      break;
    case "cards":
      x.cards = fix("cards tidied", x.cards, x.cards.slice(0, L.cards.max).map((c, _, all) => ({ heading: clipChars(c.heading, 40), text: clipWords(c.text, cardWordsFor(Math.min(all.length, L.cards.max))) })));
      break;
    case "comparison":
      x.left = { ...x.left, points: points(x.left.points, L.comparisonPoints, "comparison points trimmed") };
      x.right = { ...x.right, points: points(x.right.points, L.comparisonPoints, "comparison points trimmed") };
      break;
    case "process":
      x.steps = fix("steps cut to the limit", x.steps, x.steps.slice(0, L.steps.max));
      break;
    case "method":
      x.points = fix("method points tidied", x.points, x.points.slice(0, L.methodPoints.max).map((p) => ({ heading: clipChars(p.heading, 44), text: clipWords(p.text, L.methodWords) })));
      break;
    default:
      break;
  }
  return { slide: x, repairs };
}

/** The stages of making a deck, in order, and how much of the usual time each one takes (for the progress bar). */
export const DECK_STAGES = ["methods", "plan", "photos"] as const;
export type DeckStage = (typeof DECK_STAGES)[number];
export const DECK_STAGE_SHARE: Record<DeckStage, number> = { methods: 25, plan: 60, photos: 15 };
