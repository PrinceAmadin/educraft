/**
 * The method list: every method, model, equation, dataset, tool and test the
 * report's methodology describes, read before the slides are planned. A panel
 * rejected a Chapters 1 to 3 deck because it left methods out and had no system
 * architecture (EC-00032, Dec 2026), so a plan now has to show every item here.
 *
 * One call reads the methodology and lists it; code keeps only what the report
 * really says, gives each item an id, and later checks the plan against it.
 *
 * Pure, browser-safe. Every sentence sent to Claude is in METHOD_TEXT.
 */

import type { ReportKind } from "./deck-plan";
import { slideText, type SlideSpec } from "./slide-types";

export const METHOD_TYPES = ["research design", "development model", "architecture", "dataset", "sample", "instrument", "measurement", "data preparation", "method", "model", "algorithm", "equation", "validation", "explanation", "analysis", "materials", "tool", "ethics"] as const;
export type MethodType = (typeof METHOD_TYPES)[number];

export interface MethodItem {
  /** "M1", "M2"... given by code. */
  id: string;
  name: string;
  type: MethodType;
  /** The report's section number, "3.5.2"; "" when the report does not number it. */
  section: string;
  /** One of the methods the work stands on: it gets a slide of its own in a defence of these chapters. */
  main: boolean;
}

export interface MethodList {
  items: MethodItem[];
  /** What the student made: a running system, a physical device or structure, or neither. */
  builds: "system" | "device" | "none";
  /** The report's own architecture or block diagram (a context or use-case diagram is not one); null when it has none. */
  architecturePicture: string | null;
  /** Where the report describes its architecture ("3.2"). */
  architectureSection: string;
  /** Pictures of the finished application running. */
  screens: string[];
  /** What was listed but is not in the report's words, so was left out. */
  dropped: string[];
}

const MAX_ITEMS = 26;
/** Diagrams often taken for an architecture, by their caption. */
const OTHER_DIAGRAM = /\b(context|data flow|use[- ]case|entity|flow ?chart|sequence|class|activity|state) diagram|flow ?chart/i;

// ── Which text is the methodology ─────────────────────────────────────

/** The report's chapters as the deck source writes them ("=== CHAPTER 3 ==="). */
export function chaptersOf(sourceText: string): { number: number; text: string }[] {
  const parts = sourceText.split(/^=== CHAPTER (\d+) ===$/m);
  const out: { number: number; text: string }[] = [];
  for (let i = 1; i + 1 < parts.length; i += 2) out.push({ number: Number(parts[i]), text: parts[i + 1].trim() });
  return out;
}

const METHOD_TITLE = /\b(method|methods|methodology|methodologies|materials|system (?:analysis|design)|research design|design (?:analysis|methodology)|experimental)\b/i;

/**
 * The methodology chapter of the chosen range, found by its title; null when the
 * range has none (a doctrinal law report, a literature-only defence). A report
 * read as one document is its own methodology text, since its chapters are not marked.
 */
export function methodologyOf(sourceText: string, kind: ReportKind): { chapter: number | null; text: string } | null {
  if (kind !== "PROJECT") return null;
  const chapters = chaptersOf(sourceText);
  if (!chapters.length) return METHOD_TITLE.test(sourceText) ? { chapter: null, text: sourceText } : null;
  const titled = chapters.find((c) => c.number > 1 && METHOD_TITLE.test(c.text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 3).join(" ")));
  if (!titled) return null;
  // Some reports settle the development method in another chapter (a "Methodological approach" section).
  const elsewhere = chapters.filter((c) => c !== titled).flatMap((c) => sectionsTitled(c.text, /method|research design|development model|development approach/i));
  return { chapter: titled.number, text: [titled.text, ...elsewhere].join("\n\n") };
}

/** The sections of a chapter whose heading matches, each up to the next heading. */
function sectionsTitled(text: string, title: RegExp): string[] {
  const out: string[] = [];
  let open: string[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(\[H\d\]|#{1,4})\s*/.test(line)) {
      if (open) out.push(open.join("\n"));
      open = title.test(line) ? [line] : null;
    } else if (open) open.push(line);
  }
  if (open) out.push(open.join("\n"));
  return out;
}

// ── What Claude is told ───────────────────────────────────────────────

export const METHOD_TEXT = {
  system: [
    "You read the methodology of a Nigerian university student's report and list everything in it that a defence panel will expect to see explained.",
    "List every one: the research design, the system development model, the architecture, each dataset and where it came from, the population and sample, the instruments, each thing measured, each data preparation step, each model or algorithm compared, each equation or rule that is applied, how the models or results were validated, how results are explained or analysed, the materials, the tools, and ethics where the report treats it.",
    "Name each the way the report names it, in up to eight words. Give each its own entry: three classifiers are three entries, not one. Do not list the same thing twice under two names; tools that were used together are one entry ('Python, pandas and scikit-learn').",
    "Copy into 'words' a run of 4 to 12 consecutive words from the report where that item is described, exactly as written. An item whose words are not in the report is thrown away.",
    "Go section by section: each section that says how something was done gives at least one entry.",
    "Mark as main the few the work could not stand without: the development model, the architecture, each model compared, the main calculation or design method, the validation. Between 3 and 10 are main. Tools, software and ethics are not main.",
    "Then say what the student made: 'system' for software, an app, a website, a platform or a trained model put into use; 'device' for a machine, circuit, structure, plant or product; 'none' for a study.",
    "Look at the list of pictures. architecturePicture is the key of a picture showing how the parts of the system or device are arranged and connected (an architecture or block diagram). A context diagram, data flow diagram, use-case diagram, flowchart or entity-relationship diagram is not an architecture diagram. Leave it empty when there is none.",
    "screens are the keys of pictures showing the finished application running: its pages, forms, dashboards or outputs on a screen. A diagram, plot, photograph or wireframe is not one.",
    "Call the record_methods tool once.",
  ].join("\n"),
  user: (p: { title: string; text: string; pictures: { key: string; caption: string | null }[] }) =>
    [`REPORT: ${p.title}`, "", "THE METHODOLOGY, as written:", p.text, "", p.pictures.length ? `PICTURES in the chapters being defended:\n${p.pictures.map((x) => `- ${x.key}${x.caption ? `: ${x.caption}` : ""}`).join("\n")}` : "There are no pictures in the chapters being defended."].join("\n"),
} as const;

const STR = { type: "string" };

export const METHOD_TOOL = {
  name: "record_methods",
  description: "Record everything the methodology describes.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { ...STR, description: "What the report calls it, up to 8 words." },
            type: { type: "string", enum: [...METHOD_TYPES] },
            section: { ...STR, description: "The report's section number, e.g. '3.5.2'. Empty when it has none." },
            words: { ...STR, description: "4 to 12 consecutive words from the report describing it, exactly as written." },
            main: { type: "boolean" },
          },
          required: ["name", "type", "section", "words", "main"],
        },
      },
      builds: { type: "string", enum: ["system", "device", "none"] },
      architecturePicture: { ...STR, description: "A picture key, or empty." },
      architectureSection: { ...STR, description: "The section that describes the architecture or overall design, e.g. '3.2'. Empty when none does." },
      screens: { type: "array", items: STR, description: "Picture keys of the finished application running." },
    },
    required: ["items", "builds", "architecturePicture", "architectureSection", "screens"],
  },
} as const;

// ── Reading the reply ─────────────────────────────────────────────────

/** Letters and digits only, so markup, dashes and line breaks never hide a match. */
export function plain(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A quotation counts when the report has it, or any four words of it in a row (a symbol or a dash may differ). */
function quoted(words: string, source: string): boolean {
  const w = words.split(" ");
  if (w.length < 3) return false;
  if (source.includes(` ${words} `)) return true;
  for (let i = 0; i + 4 <= w.length; i++) if (source.includes(` ${w.slice(i, i + 4).join(" ")} `)) return true;
  return false;
}

/** The list as the report supports it, or why the reply cannot be used. */
export function readMethodList(raw: unknown, methodText: string, pictures: readonly { key: string; caption: string | null }[]): MethodList | { problem: string } {
  const pictureKeys = new Map(pictures.map((p) => [p.key, p.caption ?? ""]));
  const o = (raw ?? {}) as Record<string, unknown>;
  const given = Array.isArray(o.items) ? o.items : [];
  const source = ` ${plain(methodText)} `;
  const dropped: string[] = [];
  const seen = new Set<string>();
  const kept: Omit<MethodItem, "id">[] = [];
  for (const x of given) {
    const r = (x ?? {}) as Record<string, unknown>;
    const name = str(r.name).replace(/\s+/g, " ").slice(0, 90);
    const key = plain(name);
    if (!key || seen.has(key)) continue;
    const words = plain(str(r.words));
    const real = quoted(words, source) || source.includes(` ${key} `);
    if (!real) {
      dropped.push(name);
      continue;
    }
    seen.add(key);
    const type = (METHOD_TYPES as readonly string[]).includes(str(r.type)) ? (str(r.type) as MethodType) : "method";
    kept.push({ name, type, section: /^\d+(\.\d+)*$/.test(str(r.section)) ? str(r.section) : "", main: r.main === true && type !== "tool" && type !== "ethics" });
  }
  if (kept.length < 3) return { problem: `Only ${kept.length} of the ${given.length} methods listed could be found in the report.` };
  // Past the limit the smaller items go first, never a main one.
  const room = kept.length > MAX_ITEMS ? [...kept.filter((k) => k.main), ...kept.filter((k) => !k.main)].slice(0, MAX_ITEMS) : kept;
  const items = kept.filter((k) => room.includes(k)).map((k, i) => ({ id: `M${i + 1}`, ...k }));
  const builds = o.builds === "system" || o.builds === "device" ? o.builds : "none";
  const named = str(o.architecturePicture);
  const picture = OTHER_DIAGRAM.test(pictureKeys.get(named) ?? "") && !/architect|block diagram/i.test(pictureKeys.get(named) ?? "") ? "" : named;
  const section = str(o.architectureSection);
  return {
    items,
    builds,
    architecturePicture: pictureKeys.has(picture) ? picture : null,
    architectureSection: /^\d+(\.\d+)*$/.test(section) ? section : (items.find((i) => i.type === "architecture")?.section ?? ""),
    screens: (Array.isArray(o.screens) ? o.screens : []).map(str).filter((k) => pictureKeys.has(k) && k !== picture),
    dropped,
  };
}

// ── Holding a plan to it ──────────────────────────────────────────────

const SMALL = new Set(["the", "and", "for", "with", "from", "into", "data", "model", "method", "methods", "analysis", "system", "design", "study", "approach", "process", "using", "based"]);

/** The words of a name that would show it is really on a slide; every word when all are common ones. */
function tellingWords(name: string): string[] {
  const words = plain(name).split(" ").filter(Boolean);
  const telling = words.filter((w) => (w.length >= 3 || /\d/.test(w)) && !SMALL.has(w));
  return telling.length ? telling : words;
}

const root = (w: string) => (w.length > 6 ? w.slice(0, w.length - 3) : w);

/** True when a slide's own words name the item, not just its list of ids. */
export function slideNames(s: SlideSpec, item: Pick<MethodItem, "name"> & { main?: boolean }): boolean {
  const text = plain([...slideText(s), "equation" in s && s.equation ? s.equation : ""].join(" ")).split(" ").map(root);
  const words = tellingWords(item.name).map(root);
  const hit = words.filter((w) => text.includes(w)).length;
  return hit >= ("main" in item && item.main ? Math.max(1, Math.ceil(words.length / 2)) : 1);
}

/** True for a slide that explains how the work was done. */
export function isMethodSlide(s: SlideSpec): boolean {
  return s.kind === "method" || s.kind === "diagram" || Boolean("covers" in s && s.covers?.length);
}

export interface MethodFaults {
  /** Sent back to be fixed. */
  block: string[];
  /** Small things, listed for the specialist. */
  note: string[];
}

/**
 * What a plan leaves out. A tool that is not named is only noted. `alone`: a defence of the first chapters, where each
 * main method has its own slide and the methodology is the largest part.
 */
export function methodFaults(slides: readonly SlideSpec[], list: MethodList, alone: boolean): MethodFaults {
  const out: string[] = [];
  const note: string[] = [];
  const claims = (s: SlideSpec, id: string) => "covers" in s && Boolean(s.covers?.includes(id));
  let unseen: MethodItem[] = [];
  let unnamed: MethodItem[] = [];
  for (const item of list.items) {
    const on = slides.filter((s) => claims(s, item.id));
    if (on.some((s) => slideNames(s, item))) continue;
    // It is claimed, and one of its telling words is there: named in other words, which is the student's right.
    if (on.some((s) => s.kind === "diagram" ? item.type === "architecture" : slideNames(s, { name: item.name }))) continue;
    (on.length ? unnamed : unseen).push(item);
  }
  const say = (items: MethodItem[]) => items.map((i) => `${i.id} ${i.name}${i.section ? ` (section ${i.section})` : ""}`).join("; ");
  const small = (i: MethodItem) => i.type === "tool" || i.type === "ethics";
  const loose = [...unseen, ...unnamed].filter(small);
  if (loose.length) note.push(`Not named on any slide: ${say(loose)}.`);
  unseen = unseen.filter((i) => !small(i));
  unnamed = unnamed.filter((i) => !small(i));
  if (unseen.length) out.push(`No slide covers these methods of the report: ${say(unseen)}. Put each on a slide and name its id in 'covers'.`);
  if (unnamed.length) out.push(`A slide lists these methods in 'covers' but its words never name them: ${say(unnamed)}.`);
  if (alone) {
    const main = new Set(list.items.filter((i) => i.main).map((i) => i.id));
    for (const s of slides) {
      const held = ("covers" in s ? (s.covers ?? []) : []).filter((id) => main.has(id));
      if (held.length > 2) out.push(`The slide "${"title" in s ? s.title : s.kind}" carries ${held.length} main methods (${held.join(", ")}). Give each main method its own slide.`);
    }
    const models = list.items.filter((i) => i.main && (i.type === "model" || i.type === "algorithm"));
    for (const m of models) {
      const on = slides.filter((s) => claims(s, m.id));
      if (on.length && !on.some((s) => s.kind === "diagram" || s.kind === "figure" || (s.kind === "method" && (s.flow || s.equation)))) out.push(`The slide on ${m.id} ${m.name} tells but does not show: give it 'layers' and 'links' that draw how it works, or the report's equation.`);
    }
    const share = slides.filter(isMethodSlide).length / Math.max(1, slides.length);
    if (share < 0.4) out.push(`Only ${Math.round(share * 100)}% of the slides explain how the work was done. In this defence at least 40% must.`);
  }
  if (list.builds !== "none") {
    const shown = slides.some((s) => s.kind === "diagram" || (list.architecturePicture && ((s.kind === "figure" && s.imageKey === list.architecturePicture) || (s.kind === "figures" && s.images.some((i) => i.imageKey === list.architecturePicture)))));
    if (!shown) out.push(list.architecturePicture ? `Show the report's architecture diagram (picture ${list.architecturePicture}) on its own slide.` : "The work is a system or a device and no slide shows its architecture. Draw it on a diagram slide from the report's own description.");
  }
  return { block: out, note };
}
