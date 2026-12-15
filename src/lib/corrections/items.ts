/**
 * Correction Arm, Phase 2: turning what the client sent into a list of
 * separate corrections (items). Pure: the reading job and
 * scripts/check-corrections.ts share it.
 *
 *   describeMaterial  everything read from the submission, as the itemiser's input,
 *                     every mark labelled (W1.c3 = Word file 1, comment 3) so an
 *                     item can say where it came from
 *   validateItems     Claude's list checked in code: known kinds and sources only,
 *                     each anchor found exactly once in OUR text (or the item
 *                     says "location needed"), the same correction said twice
 *                     merged, each item routed (patch, formatting, another arm,
 *                     a question for the client)
 *
 * Nothing here is shown to the client (CLAUDE.md: automation is internal only).
 */
import type { MarkupChange, MarkupComment, OurChapter, UntrackedDifference } from "./markup";

export const ITEM_KINDS = [
  "WORDING",
  "CONTENT_ADD",
  "CONTENT_REMOVE",
  "STRUCTURE",
  "REFERENCE",
  "FORMATTING",
  "DATA_ANALYSIS",
  "TOPIC_SCOPE",
  "QUESTION_FOR_CLIENT",
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const ITEM_SIZES = ["small", "section", "chapter"] as const;
export type ItemSize = (typeof ITEM_SIZES)[number];

/**
 * What happens to an item next.
 *   PATCH        fixed on our approved text, passage by passage (Phase 3)
 *   FORMAT       a formatting rule or a format note for the whole document
 *   DATA_ARM     new data or a new analysis: the data and Mode 2 arms, with their fees
 *   TOPIC_ARM    a change of topic, aim or objectives: the topic & scope change arm
 *   ASK_CLIENT   the supervisor said what to fix but not how: a question for the client
 */
export type ItemRoute = "PATCH" | "FORMAT" | "DATA_ARM" | "TOPIC_ARM" | "ASK_CLIENT";

export function routeFor(kind: ItemKind): ItemRoute {
  switch (kind) {
    case "FORMATTING":
      return "FORMAT";
    case "DATA_ANALYSIS":
      return "DATA_ARM";
    case "TOPIC_SCOPE":
      return "TOPIC_ARM";
    case "QUESTION_FOR_CLIENT":
      return "ASK_CLIENT";
    default:
      return "PATCH";
  }
}

/** The COO looks at an item before anyone works on it: it may be outside what a correction round covers (billable). */
export function needsCoo(kind: ItemKind, size: ItemSize): boolean {
  return kind === "TOPIC_SCOPE" || size === "chapter";
}

// ─── What was read, as stored on each input (CorrectionInput.extracted) ─────

export interface WordReading {
  type: "word";
  comments: (MarkupComment & { chapter: number | null })[];
  changes: (MarkupChange & { chapter: number | null })[];
  differences: UntrackedDifference[];
  /** Share of the file's paragraphs that matched our version word for word. */
  matchedShare: number;
  /** Marks or differences beyond the limits were left out. */
  truncated: boolean;
}

export interface Mark {
  number: number;
  /** Which photo of the batch, or which page of the PDF (1-based). */
  photo: number;
  /** A page number printed on the paper, when visible. */
  page: string | null;
  /** The printed words at the mark, as printed. */
  printed: string;
  /** The handwritten note as read, or a description of the mark. */
  note: string;
  confidence: Confidence;
}

export interface MarksReading {
  type: "marks";
  marks: Mark[];
  /** Anything on the page that could not be read. */
  unreadable: string | null;
}

/** A voice note waits for the speech-to-text service (Phase 0: the founder picks the vendor). */
export interface VoiceWaiting {
  type: "voice_waiting";
}

/** The input could not be read; the worker opens it themselves. */
export interface Skipped {
  type: "skipped";
  reason: string;
}

export type Reading = WordReading | MarksReading | VoiceWaiting | Skipped | { type: "text" };

export function asReading(value: unknown): Reading | null {
  if (!value || typeof value !== "object") return null;
  const t = (value as { type?: unknown }).type;
  return t === "word" || t === "marks" || t === "voice_waiting" || t === "skipped" || t === "text" ? (value as Reading) : null;
}

// ─── Labels: where an item came from ─────────────────────────────────────────

export interface MaterialInput {
  id: string;
  kind: "VOICE" | "DOCUMENT" | "IMAGE" | "PDF" | "TEXT";
  fileName: string | null;
  text: string | null;
  chapterHint: number | null;
  reading: Reading | null;
  /** Phase 0+: a transcript, once a speech-to-text service is chosen. */
  transcript: string | null;
}

const PREFIX: Record<MaterialInput["kind"], string> = { DOCUMENT: "W", IMAGE: "I", PDF: "F", TEXT: "N", VOICE: "V" };
const NOUN: Record<MaterialInput["kind"], string> = { DOCUMENT: "Word file", IMAGE: "Photo", PDF: "PDF", TEXT: "Note", VOICE: "Voice note" };

/** Each input's short code (W1, I2, N1, ...): numbered by kind in the order they were added. */
export function inputCodes(inputs: readonly Pick<MaterialInput, "id" | "kind">[]): Map<string, string> {
  const seen: Record<string, number> = {};
  const out = new Map<string, string>();
  for (const i of inputs) {
    seen[i.kind] = (seen[i.kind] ?? 0) + 1;
    out.set(i.id, `${PREFIX[i.kind]}${seen[i.kind]}`);
  }
  return out;
}

/** A source code in words, for the staff panel: "W1.c3" -> "Word file 1, comment 3". */
export function sourceInWords(code: string): string {
  const m = /^([WIFNV])(\d+)(?:\.([ctem])(\d+))?$/.exec(code);
  if (!m) return code;
  const kind = (Object.keys(PREFIX) as MaterialInput["kind"][]).find((k) => PREFIX[k] === m[1])!;
  const part = m[3] ? { c: "comment", t: "tracked change", e: "edited without tracking", m: "mark" }[m[3] as "c" | "t" | "e" | "m"] : null;
  return `${NOUN[kind]} ${m[2]}${part ? `, ${part} ${m[4]}` : ""}`;
}

const q = (s: string) => `"${s.replace(/"/g, "'")}"`;
const where = (chapter: number | null) => (chapter ? `[Chapter ${chapter}]` : "[chapter not found]");

/**
 * Everything read from the submission, for the itemiser, with the set of source
 * codes it may cite. Voice notes still waiting and skipped files are listed so
 * the itemiser knows they exist, with nothing to cite.
 */
export function describeMaterial(inputs: readonly MaterialInput[]): { text: string; codes: Set<string>; readable: number } {
  const codes = new Set<string>();
  const ids = inputCodes(inputs);
  const blocks: string[] = [];
  let readable = 0;
  for (const input of inputs) {
    const code = ids.get(input.id)!;
    const hint = input.chapterHint ? ` (the client said: Chapter ${input.chapterHint})` : " (the client did not say which chapter)";
    const head = `${NOUN[input.kind]} ${code}${input.fileName ? ` "${input.fileName}"` : ""}${hint}`;
    const lines: string[] = [];
    const r = input.reading;
    if (input.kind === "TEXT") {
      if (input.text?.trim()) {
        codes.add(code);
        lines.push(`${code}: ${input.text.trim()}`);
      }
    } else if (input.kind === "VOICE") {
      if (input.transcript?.trim()) {
        codes.add(code);
        lines.push(`${code} transcript: ${input.transcript.trim()}`);
      } else lines.push("Not transcribed yet: a person will listen to it. Cite nothing from it.");
    } else if (r?.type === "word") {
      for (const c of r.comments) {
        const id = `${code}.c${c.number}`;
        codes.add(id);
        lines.push(`${id} ${where(c.chapter)} comment${c.author ? ` by ${c.author}` : ""}: ${q(c.text)}${c.anchored ? ` on the text ${q(c.anchored)}` : ""}`);
      }
      for (const t of r.changes) {
        const id = `${code}.t${t.number}`;
        codes.add(id);
        const what = [t.deleted ? `struck out ${q(t.deleted)}` : "", t.inserted ? `added ${q(t.inserted)}` : ""].filter(Boolean).join(" and ");
        lines.push(`${id} ${where(t.chapter)} tracked change: ${what}; in "…${t.before} [HERE] ${t.after}…"`);
      }
      r.differences.forEach((d, k) => {
        const id = `${code}.e${k + 1}`;
        codes.add(id);
        if (d.ours && d.theirs) lines.push(`${id} ${where(d.chapter)} paragraph edited without Track Changes. Ours: ${q(d.ours)} The file: ${q(d.theirs)}`);
        else if (d.theirs) lines.push(`${id} ${where(d.chapter)} paragraph added in the file without Track Changes: ${q(d.theirs)}`);
        else lines.push(`${id} ${where(d.chapter)} paragraph of ours missing from the file: ${q(d.ours)}`);
      });
      if (r.matchedShare < 0.3) lines.push("Note: most of this file does not match our version word for word; it may be another draft. Weigh its edits with care.");
      if (r.truncated) lines.push("Note: the file had more marks than could be listed; the rest are left out.");
      if (!r.comments.length && !r.changes.length && !r.differences.length) lines.push("No comments, tracked changes or edits were found in this file.");
    } else if (r?.type === "marks") {
      for (const m of r.marks) {
        const id = `${code}.m${m.number}`;
        codes.add(id);
        const page = m.page ? `page ${m.page}` : input.kind === "PDF" ? `PDF page ${m.photo}` : "page unknown";
        lines.push(`${id} [${page}, read with ${m.confidence} confidence] at the printed text ${q(m.printed)}: ${q(m.note)}`);
      }
      if (r.unreadable) lines.push(`Could not be read: ${r.unreadable}`);
      if (!r.marks.length) lines.push("No marks were found.");
    } else if (r?.type === "skipped") {
      lines.push(`Not read: ${r.reason}. Cite nothing from it.`);
    } else lines.push("Not read. Cite nothing from it.");
    if (codes.size && lines.length) readable++;
    blocks.push([head, ...lines.map((l) => `  ${l}`)].join("\n"));
  }
  return { text: blocks.join("\n\n"), codes, readable };
}

// ─── Claude's list, checked ─────────────────────────────────────────────────

export interface RawItem {
  chapter?: unknown;
  anchor?: unknown;
  supervisor_said?: unknown;
  interpretation?: unknown;
  kind?: unknown;
  size?: unknown;
  confidence?: unknown;
  sources?: unknown;
}

export interface CheckedItem {
  chapter: number | null;
  /** Our text the item is about, exactly as it is in our version; null when none fits. */
  anchor: string | null;
  anchorFound: boolean;
  /** Why the item has no place yet ("location needed"), for the worker. */
  locationNote: string | null;
  supervisorSaid: string;
  interpretation: string;
  kind: ItemKind;
  size: ItemSize;
  route: ItemRoute;
  flagForCoo: boolean;
  confidence: Confidence;
  sources: string[];
}

/** The form an anchor is looked up in: one line, straight quotes and dashes, no style tags or emphasis marks, lower case. */
export function anchorForm(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\[(?:H[1-6]|TABLE|\/TABLE|FIG|\/FIG|EQ|\/EQ)\]/gi, " ")
    .replace(/[‘’‚′`]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\*\*|__|[*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) n++;
  return n;
}

/** Anchors shorter than this are too short to point at one place. */
export const MIN_ANCHOR_CHARS = 12;
export const MAX_ANCHOR_CHARS = 400;

/**
 * Where an anchor sits in our version: found when it occurs exactly once in the
 * chapter given (or, failing that, exactly once in the whole work).
 */
export function locateAnchor(anchor: string | null, chapter: number | null, ours: readonly OurChapter[]): { chapter: number | null; found: boolean; note: string | null } {
  if (!anchor) return { chapter, found: false, note: "No passage given: say where in the chapter this applies." };
  const needle = anchorForm(anchor);
  if (needle.length < MIN_ANCHOR_CHARS) return { chapter, found: false, note: "The passage quoted is too short to find one place." };
  const forms = ours.map((c) => ({ number: c.number, form: anchorForm(c.text) }));
  if (chapter != null) {
    const mine = forms.find((c) => c.number === chapter);
    const n = mine ? occurrences(mine.form, needle) : 0;
    if (n === 1) return { chapter, found: true, note: null };
    if (n > 1) return { chapter, found: false, note: `The passage appears ${n} times in Chapter ${chapter}: say which one.` };
  }
  const hits = forms.map((c) => ({ number: c.number, n: occurrences(c.form, needle) })).filter((c) => c.n > 0);
  if (hits.length === 1 && hits[0].n === 1) return { chapter: hits[0].number, found: true, note: null };
  if (hits.length) return { chapter, found: false, note: "The passage appears in more than one place: say which one." };
  return { chapter, found: false, note: "The passage was not found in our version: find the place by hand." };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback);
const RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

export const MAX_ITEMS = 120;

/**
 * Claude's items checked in code. Dropped: items with no words, or citing only
 * sources that do not exist. Kept but placed by hand: anchors not found once.
 * The same correction from two sources (a voice note and a photo) is one item.
 */
export function validateItems(raw: unknown, ctx: { codes: ReadonlySet<string>; ours: readonly OurChapter[] }): { items: CheckedItem[]; dropped: number } {
  const list = Array.isArray((raw as { items?: unknown })?.items) ? ((raw as { items: unknown[] }).items as RawItem[]) : [];
  const chapters = new Set(ctx.ours.map((c) => c.number));
  const out: CheckedItem[] = [];
  let dropped = 0;
  for (const r of list.slice(0, MAX_ITEMS * 2)) {
    const supervisorSaid = str(r.supervisor_said, 2000);
    const interpretation = str(r.interpretation, 2000);
    const sources = Array.isArray(r.sources) ? [...new Set(r.sources.filter((s): s is string => typeof s === "string" && ctx.codes.has(s.trim())).map((s) => s.trim()))] : [];
    if (!supervisorSaid || !interpretation || sources.length === 0) {
      dropped++;
      continue;
    }
    const kind = oneOf(r.kind, ITEM_KINDS, "WORDING");
    const size = oneOf(r.size, ITEM_SIZES, "small");
    const chapterRaw = typeof r.chapter === "number" && Number.isInteger(r.chapter) && chapters.has(r.chapter) ? r.chapter : null;
    const anchorRaw = str(r.anchor, MAX_ANCHOR_CHARS) || null;
    // Formatting, data, topic and questions need no passage; a patch does.
    const needsPlace = routeFor(kind) === "PATCH";
    const place = anchorRaw ? locateAnchor(anchorRaw, chapterRaw, ctx.ours) : { chapter: chapterRaw, found: false, note: needsPlace ? "No passage given: say where in the chapter this applies." : null };
    out.push({
      chapter: place.chapter,
      anchor: anchorRaw,
      anchorFound: place.found,
      locationNote: needsPlace ? place.note : null,
      supervisorSaid,
      interpretation,
      kind,
      size,
      route: routeFor(kind),
      flagForCoo: needsCoo(kind, size),
      confidence: oneOf(r.confidence, CONFIDENCES, "medium"),
      sources,
    });
  }
  const merged = mergeDuplicates(out);
  return { items: merged.slice(0, MAX_ITEMS), dropped: dropped + Math.max(0, merged.length - MAX_ITEMS) };
}

/** Same kind, same chapter, same passage found: one item, every source kept, the higher confidence. */
export function mergeDuplicates(items: readonly CheckedItem[]): CheckedItem[] {
  const out: CheckedItem[] = [];
  const byKey = new Map<string, CheckedItem>();
  // The same request also shows as the same kind, chapter and exactly the same sources (seen live on
  // EC-00068, 15 Dec 2026: "add a fourth objective" from a comment and a note, anchored on two lines).
  const sourceKey = (i: CheckedItem) => `${i.kind}|${i.chapter}|${[...i.sources].sort().join(",")}`;
  const bySources = new Map<string, CheckedItem>();
  for (const item of items) {
    const key = item.anchorFound && item.anchor ? `${item.kind}|${item.chapter}|${anchorForm(item.anchor)}` : null;
    const prior = (key ? byKey.get(key) : undefined) ?? (item.sources.length ? bySources.get(sourceKey(item)) : undefined);
    if (!prior) {
      const copy = { ...item, sources: [...item.sources] };
      out.push(copy);
      if (key) byKey.set(key, copy);
      if (copy.sources.length) bySources.set(sourceKey(copy), copy);
      continue;
    }
    for (const s of item.sources) if (!prior.sources.includes(s)) prior.sources.push(s);
    if (RANK[item.confidence] > RANK[prior.confidence]) prior.confidence = item.confidence;
    if (item.supervisorSaid !== prior.supervisorSaid && !prior.supervisorSaid.includes(item.supervisorSaid)) prior.supervisorSaid = `${prior.supervisorSaid} / ${item.supervisorSaid}`.slice(0, 4000);
    if (item.flagForCoo) prior.flagForCoo = true;
  }
  // Chapter order (no chapter last), keeping Claude's order inside a chapter.
  return out
    .map((item, at) => ({ item, at }))
    .sort((a, b) => (a.item.chapter ?? 999) - (b.item.chapter ?? 999) || a.at - b.at)
    .map((x) => x.item);
}

// ─── The marks reader's reply (photos and PDF scans) ───────────────────────

export const MAX_MARKS_PER_CALL = 150;

export function validateMarks(raw: unknown, photos: number): MarksReading {
  const list = Array.isArray((raw as { marks?: unknown })?.marks) ? ((raw as { marks: unknown[] }).marks as Record<string, unknown>[]) : [];
  const marks: Mark[] = [];
  for (const m of list.slice(0, MAX_MARKS_PER_CALL)) {
    const note = str(m.note, 1500);
    const printed = str(m.printed, 600);
    if (!note && !printed) continue;
    const photo = typeof m.photo === "number" && Number.isInteger(m.photo) && m.photo >= 1 && m.photo <= photos ? m.photo : 1;
    marks.push({ number: marks.length + 1, photo, page: str(m.page, 20) || null, printed, note: note || "(a mark with no words)", confidence: oneOf(m.confidence, CONFIDENCES, "low") });
  }
  return { type: "marks", marks, unreadable: str((raw as { unreadable?: unknown })?.unreadable, 1000) || null };
}

// ─── What Claude is told ─────────────────────────────────────────────────────

const ourVersion = (ours: readonly OurChapter[]) =>
  ours.length ? ours.map((c) => `=== CHAPTER ${c.number} ===\n${c.text}`).join("\n\n") : "(We hold no approved chapter text for this project.)";

export const CORRECTION_PROMPTS = {
  /** Shared by every call on one submission (sent with the prompt cache), so it holds our version and nothing call-specific. */
  system: (project: { title: string; department: string | null; level: string | null }, ours: readonly OurChapter[]) =>
    [
      "You help EduCraft's writing team act on a university supervisor's corrections to a student's project. The student sent us what their supervisor asked for: a Word file the supervisor marked, photos or scans of printed pages marked by hand, typed notes, or voice-note transcripts.",
      "Work only from what is in front of you. Never invent a correction, a source, a page number or a quotation. When you cannot read or understand something, say so instead of guessing.",
      `THE PROJECT: ${project.title}${project.department ? ` (${project.department})` : ""}${project.level ? `, ${project.level}` : ""}.`,
      "OUR VERSION: the chapters as we delivered them. Quote from here, word for word, whenever you point at a passage.",
      ourVersion(ours),
      "Always answer by calling the tool you are given.",
    ].join("\n\n"),

  marks: (kind: "IMAGE" | "PDF", count: number) =>
    [
      kind === "PDF"
        ? "The attached PDF is a scan of printed pages the supervisor marked by hand."
        : `The ${count} attached photo${count === 1 ? " shows" : "s show"} printed pages the supervisor marked by hand. Photos are numbered 1 to ${count} in the order attached.`,
      "List every mark: a note in the margin or between lines, an underline, a crossing out, a circled word, an arrow, a question mark, a tick next to text.",
      `For each mark give: ${kind === "PDF" ? "the PDF page (1-based) as \"photo\"" : "which photo"}; the page number printed on the paper if you can see one; the printed words right at the mark, copied exactly as printed (5 to 25 words, enough to find the place); the handwritten note as you read it, or a short description of the mark when it has no words; and your confidence.`,
      "If you cannot read a handwritten word, write [unclear] in its place and give low confidence. Never fill a gap with a guess.",
      "Do not list printed text that has no mark on it. Do not correct or judge the supervisor's notes; just read them.",
    ].join("\n"),

  itemise: (material: string) =>
    [
      "THE CORRECTIONS THE STUDENT SENT (each mark has a code in front of it):",
      material,
      "YOUR TASK: turn this into a list of separate corrections, one item per thing to change.",
      "- One item per change. A comment that asks for three things is three items. The same request said twice (a note and a photo, two comments) is ONE item citing every source.",
      "- Never list one request twice under two kinds: give it the one kind that fits best. Adding, removing or rewording an objective, the aim or a research question is always TOPIC_SCOPE.",
      "- sources: the codes of the marks the item comes from (for example W1.c3, I2.m1, N1). Cite only codes listed above.",
      "- supervisor_said: the supervisor's own words as given (quote the comment, the note or the transcript).",
      "- interpretation: one or two plain sentences saying exactly what must change in our version. Never put the codes (W1.c3, N1) in it: they go in sources.",
      "- chapter: the chapter number of our version the item is about, or null when it is about the whole work or you cannot tell.",
      "- anchor: a passage of OUR VERSION copied word for word (12 to 200 characters) that the change is about, chosen so it occurs only once in that chapter. Null when the item is about the whole work, or when you cannot find the place: never paraphrase an anchor.",
      "- kind: WORDING (rephrase, grammar, tone, a word choice), CONTENT_ADD (explain more, add a paragraph or section), CONTENT_REMOVE (cut or shorten), STRUCTURE (move, merge or rename sections or headings), REFERENCE (citations or the reference list), FORMATTING (layout, fonts, spacing, numbering, the look of tables or figures), DATA_ANALYSIS (new data, a new test, re-run an analysis, change the questionnaire), TOPIC_SCOPE (change the topic, aim, objectives or research questions), QUESTION_FOR_CLIENT (the supervisor asks for a change but it is not clear what: we must ask the student).",
      "- size: small (a sentence or two), section (a section or several paragraphs), chapter (most of a chapter or more).",
      "- confidence: high when the request and its place are clear; low when the handwriting was unclear, the request is vague, or you are unsure where it applies.",
      "- A tracked change is itself the correction: make it an item (usually WORDING) whose anchor is our text around it.",
      "- A paragraph edited without Track Changes may be the supervisor's or the student's own change: make it an item only when it changes the meaning, with medium confidence.",
      "- A request for new sources or citations is REFERENCE: name what is asked for, never suggest a source yourself.",
      "- Skip praise, ticks and marks that ask for nothing.",
    ].join("\n"),

  marksTool: {
    name: "record_marks",
    description: "Record every mark the supervisor made on the pages.",
    schema: {
      type: "object",
      properties: {
        marks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              photo: { type: "integer", description: "Which photo (or PDF page), 1-based." },
              page: { type: ["string", "null"], description: "The page number printed on the paper, if visible." },
              printed: { type: "string", description: "The printed words at the mark, exactly as printed." },
              note: { type: "string", description: "The handwritten note as read, [unclear] for words you cannot read, or a description of a mark with no words." },
              confidence: { type: "string", enum: [...CONFIDENCES] },
            },
            required: ["photo", "page", "printed", "note", "confidence"],
          },
        },
        unreadable: { type: ["string", "null"], description: "Anything that could not be read at all (a blurred page, a cut-off margin)." },
      },
      required: ["marks", "unreadable"],
    },
  },

  itemsTool: {
    name: "record_corrections",
    description: "Record the supervisor's corrections as separate items.",
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              chapter: { type: ["integer", "null"] },
              anchor: { type: ["string", "null"] },
              supervisor_said: { type: "string" },
              interpretation: { type: "string" },
              kind: { type: "string", enum: [...ITEM_KINDS] },
              size: { type: "string", enum: [...ITEM_SIZES] },
              confidence: { type: "string", enum: [...CONFIDENCES] },
              sources: { type: "array", items: { type: "string" } },
            },
            required: ["chapter", "anchor", "supervisor_said", "interpretation", "kind", "size", "confidence", "sources"],
          },
        },
      },
      required: ["items"],
    },
  },
} as const;

/** The staff panel's words for each kind and route. */
export const ITEM_TEXT = {
  kind: {
    WORDING: "Wording",
    CONTENT_ADD: "Add content",
    CONTENT_REMOVE: "Cut or shorten",
    STRUCTURE: "Structure",
    REFERENCE: "References",
    FORMATTING: "Formatting",
    DATA_ANALYSIS: "Data or analysis",
    TOPIC_SCOPE: "Topic or scope",
    QUESTION_FOR_CLIENT: "Unclear: ask the client",
  } satisfies Record<ItemKind, string>,
  route: {
    PATCH: "Fix in the text",
    FORMAT: "Formatting",
    DATA_ARM: "Goes to the data arm",
    TOPIC_ARM: "Goes to topic & scope change",
    ASK_CLIENT: "Ask the client",
  } satisfies Record<ItemRoute, string>,
} as const;
