/**
 * The appendix writer's rules (10 Dec 2026, founder, EC-00010: "i don't think the HQ system has any
 * prompt for writing Appendix on it's own"). Pure: no database, no Claude, no docx. `check:appendices`
 * drives every function here.
 *
 * Two kinds of appendix:
 *   CARRIED  material that already exists, printed as it is: the files sent at a verified data pause
 *            (spreadsheets, Word files, pictures, program code), the Mode 5 dataset, the approved Mode 2
 *            questionnaire. Nothing in it is written or changed.
 *   WRITTEN  one Sonnet 5 call per appendix, drawn ONLY from the approved chapters (founder's four
 *            approved kinds, plus the source code when the client sent none). Never evidence: no
 *            transcripts, responses, readings, screenshots or approval letters are ever written.
 *
 * The founder's decisions (10 Dec 2026):
 *   1. Source code: the client's own code files as they are; when none were sent, Claude writes the key
 *      modules Chapters 3-4 describe, always flagged for the specialist to check.
 *   2. Written kinds: interview guide + consent letter, user manual + test cases, sample calculations,
 *      variable definitions.
 *   3. Automatic: written with the preliminary pages, before the quality check scores the report.
 *   4. Every appendix is lettered (the questionnaire too) and listed in a List of Appendices; the
 *      founder's own uploaded supplementary pages REPLACE HQ's appendices.
 */

import type { SectionKey } from "@/lib/generation/department-map";
import { CODE_FILE_EXTENSIONS } from "@/lib/files/policy";

// ─── Kinds ───────────────────────────────────────────────────────────────────

export const APPENDIX_KINDS = [
  "QUESTIONNAIRE_CONSENT",
  "QUESTIONNAIRE",
  "CONSENT_LETTER",
  "INTERVIEW_GUIDE",
  "RAW_DATA",
  "DOCUMENT",
  "DATASET",
  "VARIABLE_DEFINITIONS",
  "SAMPLE_CALCULATIONS",
  "TEST_CASES",
  "PICTURES",
  "SOURCE_CODE",
  "USER_MANUAL",
] as const;
export type AppendixKind = (typeof APPENDIX_KINDS)[number];

/**
 * The kinds Claude may write (founder, 10 Dec 2026). Since 15 Dec 2026 a build project gets none of
 * SOURCE_CODE, USER_MANUAL or TEST_CASES (see writtenKindsFor); the kinds stay listed so appendices
 * already stored still read.
 */
export const WRITTEN_KINDS = ["CONSENT_LETTER", "INTERVIEW_GUIDE", "VARIABLE_DEFINITIONS", "SAMPLE_CALCULATIONS", "TEST_CASES", "SOURCE_CODE", "USER_MANUAL"] as const;
export type WrittenKind = (typeof WRITTEN_KINDS)[number];

/** Kinds that are evidence: only ever carried from a file, never written. */
export const NEVER_WRITTEN: ReadonlySet<AppendixKind> = new Set(["QUESTIONNAIRE_CONSENT", "QUESTIONNAIRE", "RAW_DATA", "DOCUMENT", "DATASET", "PICTURES"]);

export const isWrittenKind = (k: string): k is WrittenKind => (WRITTEN_KINDS as readonly string[]).includes(k);

/** The title each kind is printed under (upper-cased in the heading). */
export const KIND_TITLES: Record<AppendixKind, string> = {
  QUESTIONNAIRE_CONSENT: "Informed consent",
  QUESTIONNAIRE: "Questionnaire",
  CONSENT_LETTER: "Letter of informed consent",
  INTERVIEW_GUIDE: "Interview guide",
  RAW_DATA: "Raw data",
  DOCUMENT: "Supporting document",
  DATASET: "Dataset used in the analysis",
  VARIABLE_DEFINITIONS: "Definition of variables and data sources",
  SAMPLE_CALCULATIONS: "Sample calculations",
  TEST_CASES: "System test cases",
  PICTURES: "Pictures",
  SOURCE_CODE: "Source code",
  USER_MANUAL: "User manual",
};

/** Instruments first, then the data, the workings, the system: the order a supervisor reads them in. */
const ORDER: Record<AppendixKind, number> = Object.fromEntries(APPENDIX_KINDS.map((k, i) => [k, i])) as Record<AppendixKind, number>;

// ─── Blocks (what an appendix is made of) ────────────────────────────────────

export type AppendixBlock =
  | { t: "p"; text: string }
  | { t: "sub"; text: string }
  | { t: "item"; marker: string; text: string }
  | { t: "table"; caption: string | null; header: string[]; rows: string[][] }
  | { t: "code"; fileName: string | null; lines: string[] }
  | { t: "image"; caption: string; data: Uint8Array; type: "png" | "jpg"; width: number; height: number };

/** One appendix as the assembler prints it. The letter is given by `letterAppendices`. */
export interface AppendixDoc {
  /** Stable: the kind, or kind:fileId for one file carried as its own appendix. */
  key: string;
  kind: AppendixKind;
  title: string;
  blocks: AppendixBlock[];
  /** Mode 2: rendered from the approved questionnaire, not from blocks. */
  instrument?: "consent" | "questionnaire";
  /** Written by Claude without the client's material (the source code fallback): the specialist checks it. */
  needsReview?: boolean;
}

export interface LetteredAppendix extends AppendixDoc {
  letter: string;
}

/** A, B, … Z, AA, AB … */
export function appendixLetter(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** In reading order (the kind's place, then as given) and lettered A, B, C… */
export function letterAppendices(list: readonly AppendixDoc[]): LetteredAppendix[] {
  return list
    .map((a, i) => ({ a, i }))
    .sort((x, y) => ORDER[x.a.kind] - ORDER[y.a.kind] || x.i - y.i)
    .map(({ a }, i) => ({ ...a, letter: appendixLetter(i) }));
}

/** "APPENDIX A: INTERVIEW GUIDE": one line, so the List of Appendices reads it whole. */
export function appendixHeading(letter: string, title: string): string {
  return `APPENDIX ${letter}: ${title.replace(/\s+/g, " ").trim().toUpperCase()}`;
}

export const LIST_OF_APPENDICES = "LIST OF APPENDICES";

/** The style the appendix headings use (based on Heading 1) and the List of Appendices is a TOC field over. */
export const APPENDIX_STYLE = { id: "AppendixHeading", name: "Appendix Heading" } as const;

// ─── What a report gets ──────────────────────────────────────────────────────

export interface ChapterSignals {
  /** Chapter Three's text (method). */
  chapter3: string;
  /** Chapter Four's text (results / implementation / testing). */
  chapter4: string;
}

/**
 * The written appendices a report gets, from its section and mode and what its chapters hold. A
 * thematic report, a doctrinal law essay and a humanities argument get none: their supervisors expect
 * no appendix, and an appendix with nothing in the chapters to draw on would be invented.
 */
export function writtenKindsFor(input: { section: SectionKey | null; mode: number | null; clientSentCode: boolean; signals: ChapterSignals }): WrittenKind[] {
  const { section, mode, signals } = input;
  const ch3 = signals.chapter3;
  const ch4 = signals.chapter4;
  const out: WrittenKind[] = [];
  if (!mode || section === "LAW_DOCTRINAL") return out;
  if (mode === 6) out.push("CONSENT_LETTER", "INTERVIEW_GUIDE");
  if (mode === 2 && /\binterview(s|ed|ing)?\b/i.test(ch3) && /\binterview guide|semi-structured interview|key informant/i.test(ch3)) out.push("INTERVIEW_GUIDE");
  if (mode === 2 && /\b(Yamane|Taro Yamane|Cochran|sample size (was )?(determined|calculated|computed))/i.test(ch3)) out.push("SAMPLE_CALCULATIONS");
  // A build project's appendices are what the client built: their code, their screenshots, their
  // test output, carried from the data pauses. Nothing is written for them (founder, 15 Dec 2026,
  // EC-00032): a written user manual or test-case list is text a supervisor reads as padding, and
  // written source code is code the client never ran. Code that was not sent is asked for instead.
  if (mode === 3 && section === "ENGINEERING") out.push("SAMPLE_CALCULATIONS");
  if (mode === 4) out.push("SAMPLE_CALCULATIONS");
  if (mode === 5) out.push("VARIABLE_DEFINITIONS");
  return [...new Set(out)];
}

// ─── Carried files ───────────────────────────────────────────────────────────

/** Program code the client may send at a data pause and HQ prints as a listing (founder, decision 1). */
export const CODE_EXTENSIONS = CODE_FILE_EXTENSIONS;

/** A data file as the service reads it: name, text HQ already extracted, which pause it came from. */
export interface CarriedFile {
  id: string;
  fileName: string;
  /** "data_upload" (a verified data pause) or "secondary_data" (the Mode 5 dataset). */
  category: string;
  extractedText: string | null;
}

export type CarriedShape = "TABLE" | "TEXT" | "PICTURE" | "CODE" | "SKIP";

const extOf = (name: string) => /\.([a-z0-9]{1,6})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";

/** How a file is carried. A PDF cannot be laid into the report as text, so it is left out (and said so). */
export function carriedShape(fileName: string): CarriedShape {
  const ext = extOf(fileName);
  if (ext === "csv" || ext === "xlsx") return "TABLE";
  if (ext === "docx") return "TEXT";
  if (ext === "png" || ext === "jpg" || ext === "jpeg") return "PICTURE";
  if ((CODE_EXTENSIONS as readonly string[]).includes(ext)) return "CODE";
  return "SKIP";
}

/**
 * A build project (Mode 3) carries the screenshots of its latest data pause only: screenshots sent
 * later show the system as handed in, and older ones show a version that no longer exists (EC-00032
 * printed both, founder 15 Dec 2026). Its Word documents are not carried: in a build project they
 * are lists of tools and test notes that repeat the chapters. Every other mode carries everything.
 */
export function buildProjectFiles<F extends { fileName: string; pause: { afterChapter: number } | null }>(files: F[], mode: number | null): { files: F[]; dropped: string[] } {
  if (mode !== 3) return { files, dropped: [] };
  const pictures = files.filter((f) => carriedShape(f.fileName) === "PICTURE");
  const latest = Math.max(-1, ...pictures.map((f) => f.pause?.afterChapter ?? -1));
  const keep = files.filter((f) => {
    const shape = carriedShape(f.fileName);
    if (shape === "TEXT") return false;
    if (shape === "PICTURE") return (f.pause?.afterChapter ?? -1) === latest;
    return true;
  });
  return { files: keep, dropped: files.filter((f) => !keep.includes(f)).map((f) => f.fileName) };
}

/** "survey_responses-final.xlsx" -> "Survey responses final". */
export function titleFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.[a-z0-9]{1,6}$/i, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!stem) return "Supporting document";
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/** What the pictures appendix is called in this kind of report. */
export function picturesTitle(section: SectionKey | null, mode: number | null): string {
  if (mode === 3) return section === "COMPUTER_SCIENCE" ? "System screenshots" : "Photographs of the prototype";
  if (mode === 4) return "Plates";
  return "Pictures";
}

/** The word a picture is captioned with: "Plate A.1", "Figure A.1" for a screenshot. */
export function pictureLabel(mode: number | null): "Plate" | "Figure" {
  return mode === 3 ? "Figure" : "Plate";
}

export const MAX_TABLE_ROWS = 300;
export const MAX_TABLE_COLUMNS = 10;
export const MAX_CODE_LINES = 1500;
export const MAX_PICTURES = 24;

/** Splits one CSV line (quotes, doubled quotes, commas inside quotes). */
export function csvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * The tables in a spreadsheet's extracted text: one per sheet ('Sheet "Responses" (120 rows):' as
 * extract-text.ts writes it) or the whole CSV. The first row is the header. A table wider than ten
 * columns is split into parts that each repeat the first column, so it fits the page; rows past
 * MAX_TABLE_ROWS are left out and the caption says how many.
 */
export function tablesFromExtractedText(text: string, baseCaption: string): Extract<AppendixBlock, { t: "table" }>[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
  const sheets: { name: string | null; lines: string[] }[] = [];
  const sheetHead = /^Sheet "([^"]*)" \((\d+) rows\):$/;
  let current: { name: string | null; lines: string[] } | null = null;
  for (const raw of clean.split("\n")) {
    const line = raw.trimEnd();
    const head = sheetHead.exec(line);
    if (head) {
      current = { name: head[1], lines: [] };
      sheets.push(current);
      continue;
    }
    if (/^\[… .* not included\]$/.test(line.trim())) continue;
    if (!line.trim()) continue;
    if (!current) {
      current = { name: null, lines: [] };
      sheets.push(current);
    }
    current.lines.push(line);
  }
  const out: Extract<AppendixBlock, { t: "table" }>[] = [];
  for (const sheet of sheets) {
    const rows = sheet.lines.map(csvLine).filter((r) => r.some((c) => c !== ""));
    if (rows.length === 0) continue;
    const width = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
    const header = padded[0];
    const body = padded.slice(1);
    const kept = body.slice(0, MAX_TABLE_ROWS);
    const dropped = body.length - kept.length;
    const name = sheet.name && sheets.length > 1 ? `${baseCaption} (${sheet.name})` : baseCaption;
    const parts = width <= MAX_TABLE_COLUMNS ? [[...Array(width).keys()]] : columnParts(width);
    parts.forEach((cols, p) => {
      const caption = `${name}${parts.length > 1 ? `, part ${p + 1} of ${parts.length}` : ""}${dropped > 0 && p === 0 ? ` (first ${kept.length} of ${body.length} rows)` : ""}`;
      out.push({ t: "table", caption, header: cols.map((c) => header[c]), rows: kept.map((r) => cols.map((c) => r[c])) });
    });
  }
  return out;
}

/** Column groups of at most ten, each starting with the first column (the case or respondent number). */
function columnParts(width: number): number[][] {
  const per = MAX_TABLE_COLUMNS - 1;
  const parts: number[][] = [];
  for (let start = 1; start < width; start += per) {
    const cols = [0];
    for (let c = start; c < Math.min(width, start + per); c++) cols.push(c);
    parts.push(cols);
  }
  return parts;
}

/** A Word file's extracted text as paragraphs (blank lines and single line ends both split). */
export function paragraphsFromText(text: string): AppendixBlock[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p && !/^\[… .* not included\]$/.test(p))
    .map((p) => ({ t: "p" as const, text: p }));
}

/** A code file as a listing: tabs to spaces, trailing blanks dropped, capped. */
export function codeBlock(fileName: string, text: string): Extract<AppendixBlock, { t: "code" }> {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const kept = lines.slice(0, MAX_CODE_LINES);
  if (lines.length > kept.length) kept.push(`/* … ${lines.length - kept.length} more lines in ${fileName} */`);
  return { t: "code", fileName, lines: kept };
}

/** Width and height of a PNG or JPEG from its bytes; null when they cannot be read. */
export function imageSize(bytes: Uint8Array): { type: "png" | "jpg"; width: number; height: number } | null {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { type: "png", width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      // SOF0-SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: "jpg", width: (bytes[i + 7] << 8) | bytes[i + 8], height: (bytes[i + 5] << 8) | bytes[i + 6] };
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      i += 2 + len;
    }
  }
  return null;
}

/** A picture's printed size in pixels (docx's unit): at most the text width (6 in) and 8 in tall. */
export function fitPicture(width: number, height: number, maxWidth = 576, maxHeight = 768): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: maxWidth, height: Math.round(maxWidth * 0.75) };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// ─── The written appendices' text format ─────────────────────────────────────

/**
 * The plain format Claude writes an appendix body in, the founder or the COO corrects it in, and the
 * assembler reads (one format for all three):
 *
 *   A paragraph is text; a blank line ends it.
 *   ## A sub-heading
 *   - a bullet          1. a numbered item
 *   Table: the caption        (the line before a table, optional)
 *   | Header | Header |
 *   | cell   | cell   |
 *   ```python main.py         (a code listing: language, then the file name, both optional)
 *   code
 *   ```
 */
export function parseAppendixMarkup(text: string): AppendixBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: AppendixBlock[] = [];
  let para: string[] = [];
  let caption: string | null = null;
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join(" ").replace(/\s+/g, " ").trim() });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const fence = /^```\s*([A-Za-z0-9+#._-]*)?\s*(.*)$/.exec(trimmed);
    if (fence && trimmed.startsWith("```")) {
      flush();
      const fileName = fence[2]?.trim() || null;
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++].replace(/\t/g, "    ").replace(/\s+$/, ""));
      while (code.length && !code[code.length - 1]) code.pop();
      out.push({ t: "code", fileName, lines: code });
      continue;
    }
    if (trimmed.startsWith("|")) {
      flush();
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = lines[i].trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) rows.push(cells);
        i++;
      }
      i--;
      if (rows.length) {
        const width = Math.max(...rows.map((r) => r.length));
        const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
        out.push({ t: "table", caption, header: pad(rows[0]), rows: rows.slice(1).map(pad) });
      }
      caption = null;
      continue;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    const cap = /^Table:\s*(.+)$/i.exec(trimmed);
    if (cap && lines[i + 1]?.trim().startsWith("|")) {
      flush();
      caption = cap[1].trim();
      continue;
    }
    const sub = /^#{2,4}\s+(.+)$/.exec(trimmed);
    if (sub) {
      flush();
      out.push({ t: "sub", text: sub[1].trim() });
      continue;
    }
    const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bullet) {
      flush();
      out.push({ t: "item", marker: "•", text: bullet[1].trim() });
      continue;
    }
    const numbered = /^(\d{1,3}[.)]|[a-z][.)]|\([a-z0-9]{1,3}\))\s+(.+)$/i.exec(trimmed);
    if (numbered) {
      flush();
      out.push({ t: "item", marker: numbered[1], text: numbered[2].trim() });
      continue;
    }
    para.push(trimmed);
  }
  flush();
  return out;
}

// ─── Checking what Claude wrote ──────────────────────────────────────────────

/** Kinds whose figures must already be in the chapters (as PQ13 traces a paper's numbers to its report). */
export const TRACED_KINDS: ReadonlySet<WrittenKind> = new Set(["SAMPLE_CALCULATIONS", "TEST_CASES", "VARIABLE_DEFINITIONS"]);

const normaliseNumber = (s: string) => s.replace(/,/g, "").replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

/** The figures worth tracing in a text: decimals, and whole numbers above 20 (step and item numbers are not). */
export function figuresIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.])\d+(?:\.\d+)?(?![\w])/g)) {
    const n = normaliseNumber(m[0]);
    if (!n) continue;
    if (!n.includes(".") && Number(n) <= 20) continue;
    out.add(n);
  }
  return [...out];
}

/** Figures in an appendix that appear nowhere in the chapters. Code listings are not traced. */
export function untracedFigures(body: string, chapterText: string): string[] {
  const prose = body.replace(/```[\s\S]*?```/g, " ");
  const known = new Set(figuresIn(chapterText));
  // The chapters may give a decimal to fewer places than the working does (0.8 vs 0.80 is the same).
  return figuresIn(prose).filter((n) => !known.has(n));
}

/** Phrases that would make a written appendix evidence the study does not have. */
const INVENTED_EVIDENCE = [
  /\b(respondent|participant|interviewee)\s*(\d+|[A-Z])\s*(said|stated|noted|explained|reported)\b/i,
  /\bapproval (number|no\.?|reference)\s*[:#]?\s*[A-Z0-9/-]{3,}/i,
  /\bethical clearance (was )?granted\b/i,
];

export interface WrittenCheck {
  ok: boolean;
  problems: string[];
  /** Figures not found in the chapters (traced kinds only): the specialist checks them. */
  untraced: string[];
}

/** What Claude wrote for one appendix, checked. A problem means it is not stored; untraced figures only flag it. */
export function checkWritten(kind: WrittenKind, body: string, chapterText: string): WrittenCheck {
  const problems: string[] = [];
  const blocks = parseAppendixMarkup(body);
  const words = body.replace(/```[\s\S]*?```/g, " ").split(/\s+/).filter(Boolean).length;
  if (!blocks.length) problems.push("It is empty.");
  if (kind === "SOURCE_CODE") {
    if (!blocks.some((b) => b.t === "code" && b.lines.length >= 5)) problems.push("It holds no code listing.");
  } else if (words < 80) problems.push(`It is ${words} words; an appendix needs more than 80.`);
  if ((kind === "TEST_CASES" || kind === "VARIABLE_DEFINITIONS") && !blocks.some((b) => b.t === "table" && b.rows.length >= 2)) problems.push("It needs a table.");
  if (kind === "INTERVIEW_GUIDE" && blocks.filter((b) => b.t === "item" || (b.t === "p" && b.text.trim().endsWith("?"))).length < 5) problems.push("An interview guide needs at least five questions.");
  for (const re of INVENTED_EVIDENCE) if (re.test(body)) problems.push("It reports evidence the study does not have (a participant's words or an approval reference).");
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(body)) problems.push("It has emoji in it.");
  const untraced = TRACED_KINDS.has(kind) ? untracedFigures(body, chapterText) : [];
  return { ok: problems.length === 0, problems, untraced };
}

// ─── Wording ─────────────────────────────────────────────────────────────────

export const APPENDIX_TEXT = {
  sourceCarried: "From the files sent at a data pause, as they are",
  sourceWritten: "Written by HQ from the approved chapters",
  codeWritten:
    "The client sent no program code, so HQ wrote the key modules Chapters 3 and 4 describe. Check it against the system before the report goes out.",
  untraced: (figures: string[]) => `These figures are not in the chapters: ${figures.slice(0, 12).join(", ")}${figures.length > 12 ? "…" : ""}. Check them.`,
  pdfSkipped: (names: string[]) => `${names.length === 1 ? "This PDF was" : "These PDFs were"} not put in as an appendix (a PDF cannot be laid into the report): ${names.join(", ")}. Add ${names.length === 1 ? "it" : "them"} with Our supplementary pages if the report needs ${names.length === 1 ? "it" : "them"}.`,
  replacedByOwn: "Your own supplementary pages are uploaded, so they are the report's appendices and HQ adds none of its own.",
  noneForReport: "This report gets no appendices: nothing in its department and mode calls for one, and no data files were sent.",
} as const;

/** The prompt's version: a change here writes every report's appendices again on its next quality check. */
export const APPENDIX_PROMPT_VERSION = "appendix-v1";
