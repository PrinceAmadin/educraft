/**
 * The client's own material: what a client uploaded at intake (their existing
 * chapters, the department's guide, a topic approval letter…), read and
 * understood BEFORE HQ drafts anything for the project (founder, 2 Dec 2026:
 * "for any client inputs or uploads, the system should first understand it
 * before trying to write or draft one on its own").
 *
 * Each file is read once by Claude (one Sonnet call, tool record_client_material),
 * which says what the file is, whether it belongs to this project, and copies
 * out what it already settles: the aim, the objectives, the research questions,
 * the chapter plan, the works cited, the guide's rules. Code then holds the
 * reading to the file: an aim, objective or research question that is not in
 * the file word for word is dropped (the client's supervisor approved the
 * wording, and Chapter One must state it exactly), and a file that does not fit
 * the project (another department's guide, another student's chapter) is set
 * aside unless the COO keeps it.
 *
 * Nothing read here is used until the founder or the COO confirms it on the
 * Report tab (founder's call, 2 Dec 2026). Precedence once confirmed: the
 * client's material beats the department standard, which beats the mode
 * default, which beats HQ's house defaults; HQ's hard rules (no invented
 * source, verified references, the voice rules) never bend to it.
 *
 * Pure (no I/O): the service, the card and `npm run check:client-material`
 * share these rules. Every sentence sent to Claude or shown on the card is in
 * CLIENT_MATERIAL_TEXT.
 */

/** The intake categories that hold the client's own material (validations/intake.ts ATTACHMENT_CATEGORIES). */
export const CLIENT_MATERIAL_CATEGORIES = ["from_client", "department_outline"] as const;

/** At most this many files are read per project (the intake takes 10). */
export const MAX_MATERIAL_FILES = 10;
/** Text sent to Claude from one Word file: the head and the tail (where the reference list sits). */
export const MAX_MATERIAL_CHARS = 60_000;
const HEAD_CHARS = 42_000;
/** A PDF sent as it is: Claude's own limits, with room to spare. */
export const MAX_MATERIAL_PDF_BYTES = 18 * 1024 * 1024;
export const MAX_MATERIAL_PDF_PAGES = 90;
/** How much a single reading may list. */
const MAX_CITATIONS = 250;
const MAX_RULES = 40;
const MAX_LIST = 12;

export const MATERIAL_KINDS = ["EXISTING_CHAPTERS", "GUIDELINE", "TOPIC_APPROVAL", "DATA", "OTHER"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

export const GUIDE_TOPICS = ["referencing", "structure", "length", "formatting", "preliminary_pages", "abstract", "other"] as const;
export type GuideTopic = (typeof GUIDE_TOPICS)[number];

export interface ChapterTitle {
  chapter: number;
  title: string;
  /** True when the title is copied from the file; false when Claude summarised it from a synopsis. */
  asWritten: boolean;
}

export interface GuideRule {
  topic: GuideTopic;
  rule: string;
}

/** One file as read (stored in ProjectDossier.files). */
export interface MaterialFile {
  fileId: string;
  fileName: string;
  /** read: Claude read it; skipped: we could not open it (the reason says why); failed: the call failed. */
  status: "read" | "skipped" | "failed";
  reason: string | null;
  kind: MaterialKind | null;
  /** The chapters this file contains (EXISTING_CHAPTERS). */
  chapters: number[];
  /** Belongs to this project (its topic, student, department, level). */
  fits: boolean;
  mismatch: string | null;
  summary: string | null;
  /** The COO's choice: use this file (defaults to fits). */
  use: boolean;
  /** Read from a PDF: the text could not be checked word for word, so the card says to compare it. */
  unverifiable: boolean;
  aim: string | null;
  objectives: string[];
  researchQuestions: string[];
  chapterTitles: ChapterTitle[];
  citations: string[];
  guideRules: GuideRule[];
  /** Lines Claude gave that are not in the file word for word (dropped, listed for the COO). */
  dropped: string[];
}

/** What the kept files settle, together. */
export interface DossierFacts {
  aim: string | null;
  objectives: string[];
  researchQuestions: string[];
  /** chapter number (as a string key) → title */
  chapterTitles: Record<string, { title: string; asWritten: boolean; fileId: string }>;
  citations: { text: string; fileId: string; chapters: number[] }[];
  guideRules: (GuideRule & { fileId: string })[];
  existingChapters: number[];
  notes: string[];
}

// ─── What Claude is told ─────────────────────────────────────────────────────

export const CLIENT_MATERIAL_TEXT = {
  system:
    "You read one file a university student sent to EduCraft, an academic writing service in Nigeria, together with their order. " +
    "Your job is to say what the file is and to copy out what it already settles, so that nothing the student or their supervisor has already approved is written again from scratch.\n\n" +
    "Rules:\n" +
    "1. COPY, NEVER WRITE. Every aim, objective and research question you record must be copied from the file exactly as it is written there: the same words, the same order, the same spelling. Leave out only a leading number, letter or bullet. If the file states none, record none. Never improve, merge, shorten or invent one.\n" +
    "2. The aim is the one sentence the file gives as the aim, purpose or general objective of the study. The objectives are the specific objectives listed under it. A guide's or a template's example objectives are NOT the student's: record them only if the file is the student's own work.\n" +
    "3. Chapter titles: only for the student's own work or topic form, when it lays out the student's chapters (a table of contents, a synopsis, an organisation of the study, a chapter plan, or the chapters themselves), record each chapter's title. Copy the title when the file gives one (asWritten true). When a synopsis only describes a chapter (\"Chapter three examines …\"), give a short title in the file's own words (asWritten false).\n" +
    "4. Citations: list every work the student's own text cites. When the file has a reference list or bibliography, copy each full entry; otherwise copy each footnote or in-text citation as it stands. Copy, do not tidy.\n" +
    "5. Guide rules: only for a department guide, handbook or supervisor's instructions, and only rules a finished undergraduate report can be checked against: the referencing style, the chapters and the sections each must have and their order, the length, font, size, spacing and margins, the preliminary pages and their order, the abstract's length. One rule per line, stated as an instruction (\"Use OSCOLA footnotes\", \"Chapter One has these sections in this order: ...\"). Leave out advice, explanations, examples and anything only for master's or PhD work.\n" +
    "6. Fit: say whether the file belongs to THIS order. A student's chapter fits when its topic is this order's topic (allow small wording differences). A guide fits when it is for the student's department or faculty (or the whole university) and for their level. A file for another topic, another department or another level does not fit: say plainly why.\n" +
    "7. Kind: EXISTING_CHAPTERS (the student's own chapters or full draft), GUIDELINE (a department guide, handbook, template or supervisor's instructions), TOPIC_APPROVAL (a topic approval or proposal form), DATA (questionnaires, results, datasets), OTHER.\n\n" +
    "Call record_client_material once.",
  tool: "Record what the file is, whether it fits the order, and what it already settles, copied word for word.",
  user(order: MaterialOrder, fileName: string, text: string | null): string {
    const lines = [
      "THE ORDER",
      `Project title: ${order.title || "(not given)"}`,
      `Department: ${order.department || "(not given)"}`,
      `Faculty: ${order.faculty || "(not given)"}`,
      `University: ${order.university || "(not given)"}`,
      `Level: ${order.level}`,
      `Service: ${order.service}`,
      "",
      `THE FILE: ${fileName}`,
    ];
    if (text !== null) lines.push("", text);
    else lines.push("(The file is attached above as a PDF.)");
    return lines.join("\n");
  },
} as const;

export interface MaterialOrder {
  title: string | null;
  department: string | null;
  faculty: string | null;
  university: string | null;
  level: string;
  service: string;
}

export const MATERIAL_TOOL_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: [...MATERIAL_KINDS] },
    chapters: { type: "array", items: { type: "integer" }, description: "The chapters of the student's work the file contains (EXISTING_CHAPTERS), else empty." },
    fits: { type: "boolean" },
    mismatch: { type: "string", description: "When it does not fit: why, in one plain sentence. Else empty." },
    summary: { type: "string", description: "What the file is, in one plain sentence." },
    aim: { type: "string", description: "The aim, copied word for word, or empty." },
    objectives: { type: "array", items: { type: "string" }, description: "The specific objectives, each copied word for word." },
    researchQuestions: { type: "array", items: { type: "string" }, description: "The research questions, each copied word for word." },
    chapterTitles: {
      type: "array",
      items: {
        type: "object",
        properties: { chapter: { type: "integer" }, title: { type: "string" }, asWritten: { type: "boolean" } },
        required: ["chapter", "title", "asWritten"],
      },
    },
    citations: { type: "array", items: { type: "string" } },
    guideRules: {
      type: "array",
      items: {
        type: "object",
        properties: { topic: { type: "string", enum: [...GUIDE_TOPICS] }, rule: { type: "string" } },
        required: ["topic", "rule"],
      },
    },
  },
  required: ["kind", "chapters", "fits", "mismatch", "summary", "aim", "objectives", "researchQuestions", "chapterTitles", "citations", "guideRules"],
} as const;

// ─── Reading the reply against the file ──────────────────────────────────────

/** Lower case, one space, straight quotes and dashes, no leading number or bullet, no closing stop. */
export function normaliseForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/​/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(\(?[0-9ivxlc]{1,4}[.)]|\(?[a-h][.)]|[-*•●▪])\s+/i, "")
    .replace(/[.;:,]+$/, "")
    .toLowerCase()
    .trim();
}

/** True when `line` appears in `source` word for word (after normaliseForMatch on both). */
export function isVerbatim(line: string, source: string): boolean {
  const needle = normaliseForMatch(line);
  if (needle.length < 8) return false;
  return normaliseForMatch(source).includes(needle);
}

/** A leading list marker is never part of the wording kept. */
function stripMarker(s: string): string {
  return s.replace(/\s+/g, " ").trim().replace(/^(\(?[0-9ivxlc]{1,4}[.)]|\(?[a-h][.)]|[-*•●▪])\s+/i, "").trim();
}

const asString = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const asList = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  // The model sometimes sends a list as a JSON string (seen on other tools): read it.
  if (typeof v === "string" && v.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

/**
 * Turns Claude's reply into a stored reading. With the file's text, every aim,
 * objective and research question must be in it word for word (else dropped
 * and listed); without it (a PDF), they are kept and marked unverifiable.
 */
export function readingFromReply(
  file: { fileId: string; fileName: string },
  reply: Record<string, unknown>,
  sourceText: string | null,
): MaterialFile {
  const dropped: string[] = [];
  const keep = (line: string): boolean => {
    if (!line) return false;
    if (sourceText === null) return true;
    if (isVerbatim(line, sourceText)) return true;
    dropped.push(line);
    return false;
  };
  const kindRaw = asString(reply.kind).toUpperCase();
  const kind = (MATERIAL_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as MaterialKind) : "OTHER";
  const chapters = [...new Set(asList(reply.chapters).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 8))].sort((a, b) => a - b);
  const fits = reply.fits !== false;
  const aimRaw = stripMarker(asString(reply.aim));
  const aim = aimRaw && keep(aimRaw) ? aimRaw : null;
  const objectives = asList(reply.objectives).map((o) => stripMarker(asString(o))).filter(keep).slice(0, MAX_LIST);
  const researchQuestions = asList(reply.researchQuestions).map((o) => stripMarker(asString(o))).filter(keep).slice(0, MAX_LIST);
  const chapterTitles: ChapterTitle[] = [];
  for (const raw of asList(reply.chapterTitles)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const chapter = Number(r.chapter);
    const title = asString(r.title).replace(/^chapter\s+[a-z0-9]+\s*[:.\-–—]?\s*/i, "").trim();
    if (!Number.isInteger(chapter) || chapter < 1 || chapter > 8 || !title || title.length > 200) continue;
    if (chapterTitles.some((t) => t.chapter === chapter)) continue;
    // "As written" is believed only when the file really has it.
    const asWritten = r.asWritten === true && (sourceText === null || isVerbatim(title, sourceText));
    chapterTitles.push({ chapter, title, asWritten });
  }
  chapterTitles.sort((a, b) => a.chapter - b.chapter);
  const citations = [...new Set(asList(reply.citations).map((c) => asString(c).replace(/\s+/g, " ")).filter((c) => c.length >= 6 && c.length <= 600))].slice(0, MAX_CITATIONS);
  const guideRules: GuideRule[] = [];
  for (const raw of asList(reply.guideRules)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const topic = asString(r.topic) as GuideTopic;
    const rule = asString(r.rule).replace(/\s+/g, " ");
    if (!rule || rule.length > 400) continue;
    guideRules.push({ topic: (GUIDE_TOPICS as readonly string[]).includes(topic) ? topic : "other", rule });
    if (guideRules.length >= MAX_RULES) break;
  }
  return {
    fileId: file.fileId,
    fileName: file.fileName,
    status: "read",
    reason: null,
    kind,
    chapters: kind === "EXISTING_CHAPTERS" ? chapters : [],
    fits,
    mismatch: fits ? null : asString(reply.mismatch) || "It does not appear to belong to this order.",
    summary: asString(reply.summary) || null,
    use: fits,
    unverifiable: sourceText === null,
    aim,
    objectives,
    researchQuestions,
    chapterTitles,
    citations,
    guideRules: kind === "GUIDELINE" ? guideRules : [],
    dropped,
  };
}

/** A file we could not read, kept on the list so the card says why. */
export function unreadFile(file: { fileId: string; fileName: string }, status: "skipped" | "failed", reason: string): MaterialFile {
  return {
    fileId: file.fileId,
    fileName: file.fileName,
    status,
    reason,
    kind: null,
    chapters: [],
    fits: false,
    mismatch: null,
    summary: null,
    use: false,
    unverifiable: false,
    aim: null,
    objectives: [],
    researchQuestions: [],
    chapterTitles: [],
    citations: [],
    guideRules: [],
    dropped: [],
  };
}

/** The text sent to Claude: the whole file when it fits, else its head and its tail (the reference list). */
export function textForReading(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= MAX_MATERIAL_CHARS) return clean;
  const tail = MAX_MATERIAL_CHARS - HEAD_CHARS;
  return `${clean.slice(0, HEAD_CHARS)}\n\n[… ${clean.length - MAX_MATERIAL_CHARS} characters of the middle not included …]\n\n${clean.slice(-tail)}`;
}

// ─── Putting the files together ──────────────────────────────────────────────

/** Where the aim and objectives may come from, best first: the student's own work, then a topic form. A guide's examples never. */
const AIM_SOURCES: MaterialKind[] = ["EXISTING_CHAPTERS", "TOPIC_APPROVAL"];

/** Only what the COO keeps counts. */
export function usableFiles(files: readonly MaterialFile[]): MaterialFile[] {
  return files.filter((f) => f.status === "read" && f.use);
}

/**
 * What the kept files settle together. The aim, objectives and research
 * questions come from ONE file (the student's Chapter One first), never a mix
 * of two, so the set stays the one the supervisor approved; chapter titles from
 * the student's own work first, then a topic form (never a guide).
 */
export function combineFacts(files: readonly MaterialFile[]): DossierFacts {
  const kept = usableFiles(files);
  const notes: string[] = [];
  const rank = (f: MaterialFile) => {
    const k = AIM_SOURCES.indexOf(f.kind ?? "OTHER");
    return (k < 0 ? 9 : k) * 10 + (f.chapters.includes(1) ? 0 : 1);
  };
  const aimFrom = kept.filter((f) => AIM_SOURCES.includes(f.kind ?? "OTHER") && (f.objectives.length || f.aim)).sort((a, b) => rank(a) - rank(b))[0];
  const rqFrom = kept.filter((f) => AIM_SOURCES.includes(f.kind ?? "OTHER") && f.researchQuestions.length).sort((a, b) => rank(a) - rank(b))[0];

  // The plan is the STUDENT's: their own chapters first, then a topic form. A guide's
  // headings are the guide's own chapters (seen live: the NALT guide's "Writing a PhD
  // Proposal"), never the student's plan, so a guide gives no titles.
  const titleRank = (f: MaterialFile) => (f.kind === "EXISTING_CHAPTERS" ? 0 : 1);
  const chapterTitles: DossierFacts["chapterTitles"] = {};
  for (const f of kept.filter((x) => AIM_SOURCES.includes(x.kind ?? "OTHER")).sort((a, b) => titleRank(a) - titleRank(b))) {
    for (const t of f.chapterTitles) {
      const key = String(t.chapter);
      if (!chapterTitles[key]) chapterTitles[key] = { title: t.title, asWritten: t.asWritten, fileId: f.fileId };
    }
  }

  const seen = new Set<string>();
  const citations: DossierFacts["citations"] = [];
  for (const f of kept.filter((x) => x.kind === "EXISTING_CHAPTERS")) {
    for (const c of f.citations) {
      const key = normaliseForMatch(c);
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({ text: c, fileId: f.fileId, chapters: f.chapters });
    }
  }
  const guideRules = kept.filter((f) => f.kind === "GUIDELINE").flatMap((f) => f.guideRules.map((r) => ({ ...r, fileId: f.fileId })));
  const existingChapters = [...new Set(kept.filter((f) => f.kind === "EXISTING_CHAPTERS").flatMap((f) => f.chapters))].sort((a, b) => a - b);

  for (const f of files) {
    if (f.status !== "read") notes.push(`${f.fileName}: ${f.reason ?? "not read"}.`);
    else if (!f.fits) notes.push(`${f.fileName} does not seem to belong to this order: ${f.mismatch ?? "check it"}${f.use ? " (kept by hand)" : " (set aside)"}.`);
    if (f.dropped.length) notes.push(`${f.fileName}: ${f.dropped.length} line${f.dropped.length === 1 ? " was" : "s were"} not in the file word for word and ${f.dropped.length === 1 ? "was" : "were"} left out.`);
    if (f.status === "read" && f.use && f.unverifiable && (f.aim || f.objectives.length)) notes.push(`${f.fileName} is a PDF: compare the aim and objectives with the file before confirming.`);
  }
  if (aimFrom && aimFrom.objectives.length && !aimFrom.aim) notes.push("The client's material gives objectives but no aim: one aim will be drafted for them.");

  return {
    aim: aimFrom?.aim ?? null,
    objectives: aimFrom?.objectives ?? [],
    researchQuestions: rqFrom?.researchQuestions ?? [],
    chapterTitles,
    citations,
    guideRules,
    existingChapters,
    notes,
  };
}

/** Applies the COO's keep / set aside choices (unknown ids are ignored). */
export function applyUseChoices(files: readonly MaterialFile[], use: Record<string, boolean> | undefined): MaterialFile[] {
  if (!use) return [...files];
  return files.map((f) => (f.status === "read" && typeof use[f.fileId] === "boolean" ? { ...f, use: use[f.fileId] } : f));
}

/** Reads the stored files column back (anything malformed is skipped). */
export function readStoredFiles(raw: unknown): MaterialFile[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is MaterialFile => Boolean(f && typeof f === "object" && typeof (f as MaterialFile).fileId === "string" && typeof (f as MaterialFile).fileName === "string"));
}

// ─── The Mode 1 chapter titles ───────────────────────────────────────────────

export interface ThematicSuggestion {
  chapter3: string;
  chapter4: string;
  /** client: from the client's chapter plan; drafted: proposed by HQ with the objectives. */
  from: "client" | "drafted";
}

/** The Chapter 3 and 4 titles the client's confirmed material gives, else null (both are needed). */
export function thematicFromFacts(facts: Pick<DossierFacts, "chapterTitles"> | null): ThematicSuggestion | null {
  const t3 = facts?.chapterTitles["3"]?.title?.trim();
  const t4 = facts?.chapterTitles["4"]?.title?.trim();
  return t3 && t4 ? { chapter3: t3, chapter4: t4, from: "client" } : null;
}

/** Reads ProjectBrief.draftedThematicTitles back. */
export function readThematicSuggestion(raw: unknown): ThematicSuggestion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const chapter3 = asString(r.chapter3);
  const chapter4 = asString(r.chapter4);
  if (!chapter3 || !chapter4) return null;
  return { chapter3, chapter4, from: r.from === "client" ? "client" : "drafted" };
}

// ─── The card ────────────────────────────────────────────────────────────────

export type DossierStatus = "NONE" | "NOT_READ" | "READING" | "READ" | "FAILED" | "CONFIRMED";

export interface DossierView {
  status: DossierStatus;
  /** Client files on the project that hold material (what a read would cover). */
  fileCount: number;
  files: MaterialFile[];
  facts: DossierFacts | null;
  running: boolean;
  /** READING, but the run went quiet: Read again. */
  stopped: boolean;
  error: string | null;
  readAt: string | null;
  confirmedAt: string | null;
  canRead: boolean;
  canConfirm: boolean;
  /** Drafting the objectives waits for this: files exist and the reading is not confirmed. */
  blocksDrafting: boolean;
  /** The confirmed material already gives the aim and objectives: Draft uses them. */
  givesObjectives: boolean;
}

export const DOSSIER_QUIET_MS = 3 * 60_000;

export function buildDossierView(
  d: {
    status: string;
    files: unknown;
    aim: string | null;
    objectives: string[];
    researchQuestions: string[];
    chapterTitles: unknown;
    citations: unknown;
    guideRules: unknown;
    existingChapters: number[];
    notes: string[];
    lockedUntil: Date | null;
    lastError: string | null;
    readAt: Date | null;
    confirmedAt: Date | null;
    updatedAt: Date;
  } | null,
  opts: { fileCount: number; locked: boolean; now?: number },
): DossierView | null {
  if (!d && opts.fileCount === 0) return null;
  const now = opts.now ?? Date.now();
  const status = (d?.status ?? "NONE") as DossierStatus;
  const files = readStoredFiles(d?.files);
  const reading = status === "READING";
  const leaseLive = Boolean(d?.lockedUntil && d.lockedUntil.getTime() > now);
  const stopped = reading && !leaseLive && now - (d?.updatedAt.getTime() ?? 0) >= DOSSIER_QUIET_MS;
  const facts = d && (status === "READ" || status === "CONFIRMED") ? combineFacts(files) : null;
  const settled = status === "CONFIRMED";
  return {
    status,
    fileCount: opts.fileCount,
    files,
    facts,
    running: reading && !stopped,
    stopped,
    error: status === "FAILED" || stopped ? (d?.lastError ?? "The reading stopped before it finished.") : null,
    readAt: d?.readAt?.toISOString() ?? null,
    confirmedAt: d?.confirmedAt?.toISOString() ?? null,
    canRead: !opts.locked && opts.fileCount > 0 && (!reading || stopped),
    canConfirm: !opts.locked && (status === "READ" || status === "CONFIRMED"),
    blocksDrafting: opts.fileCount > 0 && !settled,
    givesObjectives: settled && Boolean(facts && facts.objectives.length),
  };
}

/** Why drafting waits (one line for the card's blockers and the server's refusal). */
export const DOSSIER_BLOCK_LINE = "Read and confirm the client's files first: they may already hold the aim, objectives and chapter plan.";

export const KIND_LABEL: Record<MaterialKind, string> = {
  EXISTING_CHAPTERS: "Client's own chapters",
  GUIDELINE: "Department guide",
  TOPIC_APPROVAL: "Topic approval",
  DATA: "Data",
  OTHER: "Other",
};

// ─── Step 3: the client's citations (2 Dec 2026) ────────────────────────────
//
// The works the client's own chapters cite are seeded into the project's
// references BEFORE the search, and pinned, so a chapter already written is
// never re-based on new papers. Each citation is sorted once (one Claude call
// per batch): a WORK is matched in OpenAlex (by DOI, else by title) and kept
// as verified, or kept as the client gave it and flagged for the specialist
// (founder: never swapped); a CASE becomes an approved source for a law
// report; statutes and treaties are cited by name (the chapters may already).

export const CITATION_KINDS = ["WORK", "CASE", "STATUTE", "TREATY", "OTHER"] as const;
export type CitationKind = (typeof CITATION_KINDS)[number];

export interface ParsedCitation {
  text: string;
  kind: CitationKind;
  /** Surnames, in order ("Achebe" / "Falola; Ezekwem"); empty when none. */
  authors: string;
  year: number | null;
  title: string | null;
  doi: string | null;
}

export const CITATION_PARSE_BATCH = 60;

export const CITATION_PARSE_TEXT = {
  system:
    "You sort the citations a university student's chapter makes. For each numbered citation say what it cites and pull out its parts, copied from the citation itself.\n\n" +
    "kind: WORK (a book, chapter, article, report, thesis or web page by an author or body), CASE (a court decision: parties joined by \"v\"), STATUTE (an Act, Decree, Law, Constitution or regulation), TREATY (a convention, protocol, charter, covenant or declaration), OTHER (anything else, or ibid / op. cit. / a cross-reference).\n" +
    "authors: the surnames of the author(s) or the body's name, in order, joined with \"; \" (empty when none).\n" +
    "year: the year of publication or decision, else null.\n" +
    "title: the work's title (for a CASE the case name; for a STATUTE or TREATY its short title), without quotation marks, else null.\n" +
    "doi: a DOI written in the citation (10.xxxx/...), else null.\n" +
    "Never invent a part that is not in the citation. Call record_citations once with every numbered citation.",
  tool: "Record each citation's kind and parts.",
  user(items: string[]): string {
    return items.map((t, i) => `${i + 1}. ${t}`).join("\n");
  },
} as const;

export const CITATION_TOOL_SCHEMA = {
  type: "object",
  properties: {
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          kind: { type: "string", enum: [...CITATION_KINDS] },
          authors: { type: "string" },
          year: { type: ["integer", "null"] },
          title: { type: ["string", "null"] },
          doi: { type: ["string", "null"] },
        },
        required: ["index", "kind", "authors", "year", "title", "doi"],
      },
    },
  },
  required: ["citations"],
} as const;

/** The kind, from the citation alone, when the model's reply misses one. */
export function guessCitationKind(text: string): CitationKind {
  const t = text.trim();
  if (/^(ibid|ibidem|id\.|op\.? cit|loc\.? cit|supra)\b/i.test(t)) return "OTHER";
  if (/\s+v\.?\s+[A-Z]/.test(t) && /\b(1[89]|20)\d{2}\b|NWLR|LPELR|All ER|WLR/.test(t)) return "CASE";
  if (/\b(convention|protocol|charter|covenant|declaration)\b/i.test(t) && !/\(\d{4}\)\.\s/.test(t)) return "TREATY";
  if (/\b(act|decree|constitution|regulations?|edict)\b/i.test(t) && /\b(1[89]|20)\d{2}\b/.test(t) && !/\(\d{4}\)\.\s/.test(t)) return "STATUTE";
  return "WORK";
}

const DOI_RE = /\b10\.\d{4,9}\/[^\s"<>]+/i;

/** Holds one model row to its citation: a DOI must be in the text, a year sane, the kind known. */
export function parsedFromReply(text: string, raw: Record<string, unknown> | undefined): ParsedCitation {
  const r = raw ?? {};
  const kindRaw = typeof r.kind === "string" ? r.kind.toUpperCase() : "";
  const kind = (CITATION_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as CitationKind) : guessCitationKind(text);
  const year = Number(r.year);
  const doiInText = DOI_RE.exec(text)?.[0]?.replace(/[.,;)\]]+$/, "").toLowerCase() ?? null;
  const title = typeof r.title === "string" && r.title.trim().length >= 3 ? r.title.replace(/^["“'‘]|["”'’]$/g, "").trim() : null;
  return {
    text,
    kind,
    authors: typeof r.authors === "string" ? r.authors.trim().slice(0, 300) : "",
    year: r.year !== null && Number.isInteger(year) && year >= 1500 && year <= 2100 ? year : null,
    title: title ? title.slice(0, 400) : null,
    doi: doiInText,
  };
}

export function readParsedCitations(raw: unknown): ParsedCitation[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is ParsedCitation => Boolean(c && typeof c === "object" && typeof (c as ParsedCitation).text === "string" && typeof (c as ParsedCitation).kind === "string"));
}

const STOP = new Set(["the", "a", "an", "of", "and", "in", "on", "for", "to", "with", "its", "their", "at", "by", "from"]);
function titleTokens(s: string): Set<string> {
  return new Set(
    normaliseForMatch(s)
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** Token overlap of two titles (0 to 1): Jaccard over their content words. */
export function titleSimilarity(a: string, b: string): number {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/**
 * Whether an OpenAlex work IS the cited work (never just a similar one): the
 * same DOI; or a near-identical title (0.85) with a matching year when both
 * have one; or a close title (0.7) with the same year. Either way the cited
 * author's surname must be among the work's authors (with no author, the year
 * must agree), or a review of the book would pass as the book.
 */
export function workMatches(c: ParsedCitation, w: { doi: string; title: string; year: number | null; authors: string }): boolean {
  if (c.doi && w.doi && c.doi.toLowerCase() === w.doi.toLowerCase()) return true;
  if (!c.title) return false;
  const sim = titleSimilarity(c.title, w.title);
  // The cited author must be the work's author: a title alone matches the book's REVIEWS too (seen live:
  // "There Was a Country" matched a CHOICE review, the Universal Declaration someone's chapter on it).
  const surnames = c.authors
    .toLowerCase()
    .split(/[;,&]|\band\b/)
    .map((s) => s.trim().split(/\s+/)[0])
    .filter((s) => s && s.length > 2);
  const shared = surnames.some((s) => w.authors.toLowerCase().includes(s));
  if (surnames.length && !shared) return false;
  // With no author to compare (a body, a report), the year must agree as well.
  if (!surnames.length && (c.year === null || w.year === null || Math.abs(c.year - w.year) > 1)) return false;
  const yearOk = c.year === null || w.year === null || Math.abs(c.year - w.year) <= 1;
  if (sim >= 0.85 && yearOk) return true;
  return sim >= 0.7 && c.year !== null && w.year === c.year;
}

// ─── Step 4: the client's chapters as starting versions ─────────────────────

/** A client chapter whose free voice scan finds this many banned constructions per 1,000 words reads as AI-written: Rework is suggested to the COO. */
export const REWORK_SUGGEST_RATE = 3;

export function voiceRate(findings: number, words: number): number {
  return words > 0 ? Math.round((findings / words) * 1000 * 10) / 10 : 0;
}

/**
 * Which confirmed client file starts which chapter: a kept file of the
 * student's own work holding exactly ONE chapter, in Word. A file holding
 * several chapters is not split (its headings are not reliable enough to cut
 * on): a note asks for one file per chapter.
 */
export function clientChapterFiles(files: readonly MaterialFile[]): { byChapter: Map<number, string>; notes: string[] } {
  const byChapter = new Map<number, string>();
  const notes: string[] = [];
  for (const f of usableFiles(files)) {
    if (f.kind !== "EXISTING_CHAPTERS" || !f.chapters.length) continue;
    if (f.chapters.length > 1) {
      notes.push(`${f.fileName} holds Chapters ${f.chapters.join(", ")}: ask the client for one Word file per chapter to start from them.`);
      continue;
    }
    if (!/\.docx$/i.test(f.fileName)) {
      notes.push(`${f.fileName} is not a Word file, so Chapter ${f.chapters[0]} cannot start from it: ask the client for the .docx.`);
      continue;
    }
    if (!byChapter.has(f.chapters[0])) byChapter.set(f.chapters[0], f.fileId);
  }
  return { byChapter, notes };
}

// ─── Step 5: the client's guide in the chapters ─────────────────────────────

export const GUIDE_BRIEF_TEXT = {
  heading: "The client's department guide (confirmed by EduCraft):",
  precedence:
    "Where these rules differ from the general instructions above on structure, headings, length or citation, follow these rules: they are the student's own department's. They never override the rules on verified sources, no invented citations and the voice of the writing.",
} as const;

/** The lines a chapter's brief carries from the confirmed guide (empty when there is no guide). */
export function guideBriefLines(rules: readonly { topic: string; rule: string }[]): string[] {
  const kept = rules.filter((r) => r.rule.trim().length > 0 && r.rule.length <= 400).slice(0, 30);
  if (!kept.length) return [];
  return [GUIDE_BRIEF_TEXT.heading, ...kept.map((r) => `- ${r.rule}`), GUIDE_BRIEF_TEXT.precedence];
}
