/**
 * Correction Arm (10 Dec 2026), Phase 1: the rules for a client sending their
 * supervisor's corrections from the dashboard. Pure (no database, safe in the
 * browser): the page, the API and scripts/check-corrections.ts share them.
 *
 * Founder's decisions: corrections open on ANY chapter the client has received,
 * during writing and after delivery; only rounds after delivery count toward the
 * three-round cap (operations/corrections.ts). Nothing is read until the client
 * presses Send.
 */
import { AUDIO_EXTENSIONS, extensionOf } from "@/lib/files/policy";
import { MAX_CORRECTION_ROUNDS } from "@/lib/operations/corrections";

export type CorrectionInputKind = "VOICE" | "DOCUMENT" | "IMAGE" | "PDF" | "TEXT";
export type CorrectionSubmissionStatus = "DRAFT" | "SENT";

/** A voice note longer than this is stopped by the recorder (and refused when uploaded with a longer measured length). */
export const MAX_VOICE_SECONDS = 15 * 60;
/** Things in one submission (voice notes + files + notes). */
export const MAX_INPUTS_PER_SUBMISSION = 25;
export const MAX_NOTE_CHARS = 4000;
/** The upload ticket's target for a client's correction files is the draft submission's id. */
export const CORRECTION_FILE_CATEGORY = "supervisor_correction";

/** What kind of correction input a file is, from its extension (null: not a file we take). */
export function inputKindForFile(fileName: string): Exclude<CorrectionInputKind, "TEXT"> | null {
  const ext = extensionOf(fileName);
  if ((AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return "VOICE";
  if (ext === "docx") return "DOCUMENT";
  if (ext === "pdf") return "PDF";
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp") return "IMAGE";
  return null;
}

/** Statuses after delivery: corrections there are a counted round. */
const AFTER_DELIVERY = new Set(["DELIVERED", "SUPERVISOR_CORRECTIONS"]);
/** Statuses where nothing more can be sent. */
const CLOSED = new Set(["NEW", "CANCELLED", "REFUNDED", "COMPLETED", "DISPUTED"]);

export interface CorrectionWindowInput {
  status: string;
  /** A topic package (the topic stage) has no chapters to correct yet. */
  topicStage: boolean;
  /** Chapters the client can open in their Documents tab now. */
  receivedChapters: number[];
  /** The complete work (final document) is open to the client. */
  receivedComplete: boolean;
  /** Supervisor-correction rounds the project has had (operations/supervisor-corrections.ts countRounds). */
  roundsSoFar: number;
}

export type CorrectionWindow =
  | { open: true; afterDelivery: boolean; /** Sending opens a new counted round (DELIVERED) rather than joining the open one. */ opensRound: boolean; roundNumber: number | null }
  | { open: false; reason: "nothing_received" | "closed" | "round_limit" };

/** Whether this client may send supervisor corrections now, and what sending does. */
export function correctionWindow(p: CorrectionWindowInput): CorrectionWindow {
  if (CLOSED.has(p.status) || p.topicStage) return { open: false, reason: "closed" };
  if (p.receivedChapters.length === 0 && !p.receivedComplete) return { open: false, reason: "nothing_received" };
  if (!AFTER_DELIVERY.has(p.status)) return { open: true, afterDelivery: false, opensRound: false, roundNumber: null };
  if (p.status === "SUPERVISOR_CORRECTIONS") return { open: true, afterDelivery: true, opensRound: false, roundNumber: Math.max(1, p.roundsSoFar) };
  if (p.roundsSoFar >= MAX_CORRECTION_ROUNDS) return { open: false, reason: "round_limit" };
  return { open: true, afterDelivery: true, opensRound: true, roundNumber: p.roundsSoFar + 1 };
}

export interface ChapterOption {
  value: number | null;
  label: string;
}

/** The chapter picker: "The whole work / not sure" first, then each chapter the client has received. */
export function chapterOptions(receivedChapters: number[]): ChapterOption[] {
  const chapters = [...new Set(receivedChapters)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  return [{ value: null, label: CORRECTION_TEXT.wholeWork }, ...chapters.map((n) => ({ value: n, label: `Chapter ${n}` }))];
}

/** A chapter hint is kept only when the client actually has that chapter (else: the whole work). */
export function cleanChapterHint(hint: number | null | undefined, receivedChapters: number[]): number | null {
  return hint != null && receivedChapters.includes(hint) ? hint : null;
}

export interface DraftInputLike {
  kind: CorrectionInputKind;
  text?: string | null;
}

/** Null when the draft can be sent, else the reason in the client's words. */
export function sendRefusal(inputs: DraftInputLike[], pendingNote: string): string | null {
  const hasSomething = inputs.length > 0 || pendingNote.trim().length > 0;
  if (!hasSomething) return CORRECTION_TEXT.nothingToSend;
  return null;
}

/** Null when one more input fits the draft, else why not. */
export function addRefusal(inputCount: number): string | null {
  return inputCount >= MAX_INPUTS_PER_SUBMISSION ? CORRECTION_TEXT.tooMany : null;
}

/**
 * The recorder's format: the first one this browser can record. Chrome and
 * Android record WebM/Opus, Safari on iPhone records MP4/AAC (saved as .m4a),
 * Firefox records Ogg/Opus. Null: this browser cannot record (upload a voice note instead).
 */
export function pickRecorderFormat(isSupported: (mime: string) => boolean): { mimeType: string; ext: "webm" | "m4a" | "ogg" } | null {
  const order: { mimeType: string; ext: "webm" | "m4a" | "ogg" }[] = [
    { mimeType: "audio/webm;codecs=opus", ext: "webm" },
    { mimeType: "audio/webm", ext: "webm" },
    { mimeType: "audio/mp4", ext: "m4a" },
    { mimeType: "audio/ogg;codecs=opus", ext: "ogg" },
  ];
  return order.find((f) => isSupported(f.mimeType)) ?? null;
}

/** mm:ss for a recording timer and a voice note's length. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** What the client reads. Never mentions AI or automation (CLAUDE.md: internal only). */
export const CORRECTION_TEXT = {
  title: "Your supervisor's corrections",
  intro:
    "Send us what your supervisor asked you to change, in whatever form you have it: a voice note explaining the corrections, the Word file your supervisor marked, photos of the marked pages, or a typed note. Add as many as you need, then press Send.",
  wholeWork: "The whole work / not sure",
  aboutLabel: "Which part is this about?",
  record: "Record a voice note",
  recording: "Recording… tap to stop",
  recordHint: "Tap once to start and tap again to stop. You don't need to hold the button.",
  keep: "Add this voice note",
  again: "Record again",
  uploadVoice: "Upload a voice note",
  uploadVoiceHint: "Forward a WhatsApp voice note to yourself, save it, then upload it here.",
  uploadFiles: "Add the marked Word file, photos or a PDF",
  noteLabel: "Or type what your supervisor said",
  addNote: "Add this note",
  send: "Send to EduCraft",
  sentTitle: "Sent. Thank you.",
  sentBody: "Your team has your supervisor's corrections and will start on them. We'll keep you updated here.",
  nothingToSend: "Add a voice note, a file or a note first.",
  tooMany: `You can send up to ${MAX_INPUTS_PER_SUBMISSION} things at once. Send these, then add the rest.`,
  noMic: "Your browser did not let us use the microphone. Allow it in your browser settings, or upload a voice note instead.",
  cannotRecord: "This browser can't record here. Upload a voice note from your phone instead.",
  tooLong: `A voice note can be up to ${MAX_VOICE_SECONDS / 60} minutes. Send the rest as a second note.`,
  wrongFile: "That kind of file can't be sent here. Send a voice note, a Word file (.docx), a PDF or photos.",
  closed: {
    nothing_received: "Once you receive your first chapter, you can send your supervisor's corrections here.",
    closed: "This project is closed for corrections. Message us on the Messages tab if you need help.",
    round_limit: `Your project has had its ${MAX_CORRECTION_ROUNDS} rounds of corrections. Message us on the Messages tab and we'll help.`,
  },
  afterDelivery: (round: number) => `This will be correction round ${round} of ${MAX_CORRECTION_ROUNDS}.`,
  history: "Sent before",
  questionsTitle: "Questions from your team",
  questionsIntro: "Your team needs a little more detail on these corrections. Ask your supervisor if you're not sure.",
  answerLabel: "Your answer",
  answerSend: "Send answer",
  answered: "Your answer",
} as const;
