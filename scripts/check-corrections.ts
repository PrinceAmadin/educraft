/**
 * Correction Arm (10 Dec 2026): the rules in src/lib/corrections/rules.ts and
 * the upload policy they open (src/lib/files/policy.ts, paths.ts). No database,
 * no Claude, no speech-to-text. Later phases add the markup reader, items,
 * triage and sign-off checks here.
 *
 *   npm run check:corrections
 */
import {
  CORRECTION_TEXT,
  MAX_INPUTS_PER_SUBMISSION,
  addRefusal,
  chapterOptions,
  cleanChapterHint,
  clock,
  correctionWindow,
  inputKindForFile,
  pickRecorderFormat,
  sendRefusal,
  type CorrectionWindowInput,
} from "../src/lib/corrections/rules";
import { acceptAttribute, canUpload, contentTypeFor, magicMatches, maxBytesFor } from "../src/lib/files/policy";
import { parsePrivatePath } from "../src/lib/files/paths";
import { MAX_CORRECTION_ROUNDS } from "../src/lib/operations/corrections";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ── When corrections are open ───────────────────────────────
const writing: CorrectionWindowInput = { status: "IN_PROGRESS", topicStage: false, receivedChapters: [1, 2, 3], receivedComplete: false, roundsSoFar: 0 };
const w1 = correctionWindow(writing);
check("open during writing once a chapter is received", w1.open && !w1.afterDelivery && !w1.opensRound, w1);
check("not open before any chapter is received", correctionWindow({ ...writing, receivedChapters: [] }).open === false);
check("…with the reason nothing_received", (correctionWindow({ ...writing, receivedChapters: [] }) as { reason?: string }).reason === "nothing_received");
check("the complete work alone opens it", correctionWindow({ ...writing, receivedChapters: [], receivedComplete: true }).open);
check("a topic package is closed", correctionWindow({ ...writing, topicStage: true }).open === false);
for (const s of ["NEW", "CANCELLED", "REFUNDED", "COMPLETED", "DISPUTED"]) {
  check(`closed when ${s}`, correctionWindow({ ...writing, status: s }).open === false);
}
for (const s of ["ASSIGNED", "IN_PROGRESS", "AWAITING_CLIENT_INPUT", "SUBMITTED", "IN_QA_REVIEW", "REVISION_NEEDED", "APPROVED", "BALANCE_VERIFIED"]) {
  const w = correctionWindow({ ...writing, status: s });
  check(`open during the work (${s}), not a counted round`, w.open && !w.afterDelivery, w);
}
const delivered = correctionWindow({ ...writing, status: "DELIVERED", roundsSoFar: 0 });
check("after delivery: sending opens round 1", delivered.open && delivered.afterDelivery && delivered.opensRound && delivered.roundNumber === 1, delivered);
const second = correctionWindow({ ...writing, status: "DELIVERED", roundsSoFar: 1 });
check("…the next one is round 2", second.open && second.roundNumber === 2, second);
const capped = correctionWindow({ ...writing, status: "DELIVERED", roundsSoFar: MAX_CORRECTION_ROUNDS });
check(`no round ${MAX_CORRECTION_ROUNDS + 1} (the cap)`, !capped.open && (capped as { reason: string }).reason === "round_limit", capped);
const inRound = correctionWindow({ ...writing, status: "SUPERVISOR_CORRECTIONS", roundsSoFar: MAX_CORRECTION_ROUNDS });
check("during an open round more can be sent (it joins the round, even the last)", inRound.open && !inRound.opensRound && inRound.roundNumber === MAX_CORRECTION_ROUNDS, inRound);

// ── Chapter picker ──────────────────────────────────────────
const opts = chapterOptions([3, 1, 2, 2]);
check("the picker starts with the whole work", opts[0].value === null && opts[0].label === CORRECTION_TEXT.wholeWork);
check("…then each received chapter once, in order", opts.slice(1).map((o) => o.value).join(",") === "1,2,3", opts);
check("a hint for a received chapter is kept", cleanChapterHint(2, [1, 2, 3]) === 2);
check("a hint for a chapter not received becomes the whole work", cleanChapterHint(5, [1, 2, 3]) === null);
check("no hint stays no hint", cleanChapterHint(null, [1]) === null && cleanChapterHint(undefined, [1]) === null);

// ── What a file is ──────────────────────────────────────────
for (const [name, kind] of [
  ["note.ogg", "VOICE"], ["WhatsApp Ptt 2026-12-09.opus", "VOICE"], ["rec.webm", "VOICE"], ["rec.m4a", "VOICE"], ["a.mp3", "VOICE"], ["a.wav", "VOICE"], ["a.aac", "VOICE"],
  ["Chapter 3 corrected.docx", "DOCUMENT"], ["scan.pdf", "PDF"], ["page 23.jpg", "IMAGE"], ["IMG_001.JPEG", "IMAGE"], ["p.png", "IMAGE"], ["p.webp", "IMAGE"],
] as const) {
  check(`${name} is ${kind}`, inputKindForFile(name) === kind, inputKindForFile(name));
}
for (const name of ["old.doc", "video.mp4", "page.html", "a.exe", "noext"]) check(`${name} is refused`, inputKindForFile(name) === null);

// ── Upload policy ───────────────────────────────────────────
check("the client uploads corrections on their own project while open", canUpload("CLIENT", "correction", { ownsProject: true, correctionsOpen: true }));
check("…not while closed", !canUpload("CLIENT", "correction", { ownsProject: true, correctionsOpen: false }));
check("…not on someone else's project", !canUpload("CLIENT", "correction", { ownsProject: false, correctionsOpen: true }));
check("a worker cannot upload as the client's corrections", !canUpload("WORKER", "correction", { correctionsOpen: true }));
check("the correction kind takes every file the rules call an input",
  ["a.ogg", "a.opus", "a.webm", "a.m4a", "a.mp3", "a.wav", "a.aac", "a.docx", "a.pdf", "a.png", "a.jpg", "a.jpeg", "a.webp"].every((f) => contentTypeFor("correction", f) !== null));
check("…and nothing the rules refuse", ["a.doc", "a.mp4", "a.html", "a.svg", "a.zip"].every((f) => contentTypeFor("correction", f) === null));
check("voice notes are served as audio", contentTypeFor("correction", "a.ogg") === "audio/ogg" && contentTypeFor("correction", "a.m4a") === "audio/mp4" && contentTypeFor("correction", "a.webm") === "audio/webm");
check("message attachments still take no audio", contentTypeFor("message", "a.ogg") === null);
check("25 MB per correction file", maxBytesFor("correction") === 25 * 1024 * 1024);
check("the picker accepts .ogg and .docx", acceptAttribute("correction").includes(".ogg") && acceptAttribute("correction").includes(".docx"));
check("a correction path parses", parsePrivatePath("projects/cmabc12345/correction/cmsub12345/0123456789abcdef01234567.ogg")?.purpose === "correction");

// First bytes: real headers pass, a renamed HTML page fails.
const bytes = (...b: number[]) => {
  const out = new Uint8Array(16);
  b.forEach((x, i) => (out[i] = x));
  return out;
};
const ascii = (s: string) => bytes(...[...s].map((c) => c.charCodeAt(0)));
check("Ogg header", magicMatches("a.ogg", ascii("OggS")) && magicMatches("a.opus", ascii("OggS")));
check("WebM header", magicMatches("a.webm", bytes(0x1a, 0x45, 0xdf, 0xa3)));
check("M4A header (....ftypM4A)", magicMatches("a.m4a", ascii("\u0000\u0000\u0000\u001cftypM4A ")));
check("MP3 with ID3 or a frame sync", magicMatches("a.mp3", ascii("ID3")) && magicMatches("a.mp3", bytes(0xff, 0xfb)));
check("WAV header", magicMatches("a.wav", ascii("RIFF\u0000\u0000\u0000\u0000WAVE")));
check("AAC (ADTS) header", magicMatches("a.aac", bytes(0xff, 0xf1)));
check("an HTML page renamed to .ogg is refused", !magicMatches("a.ogg", ascii("<html>")));
check("an Ogg file renamed to .m4a is refused", !magicMatches("a.m4a", ascii("OggS")));

// ── Drafts ──────────────────────────────────────────────────
check("an empty draft cannot be sent", sendRefusal([], "  ") === CORRECTION_TEXT.nothingToSend);
check("a typed note alone can be sent", sendRefusal([], "Make the title broader") === null);
check("a voice note alone can be sent", sendRefusal([{ kind: "VOICE" }], "") === null);
check(`up to ${MAX_INPUTS_PER_SUBMISSION} things in one submission`, addRefusal(MAX_INPUTS_PER_SUBMISSION - 1) === null && addRefusal(MAX_INPUTS_PER_SUBMISSION) === CORRECTION_TEXT.tooMany);

// ── Recorder ────────────────────────────────────────────────
check("Chrome / Android records WebM", pickRecorderFormat((m) => m.startsWith("audio/webm"))?.ext === "webm");
check("iPhone Safari records MP4 (.m4a)", pickRecorderFormat((m) => m === "audio/mp4")?.ext === "m4a");
check("Firefox records Ogg", pickRecorderFormat((m) => m.startsWith("audio/ogg"))?.ext === "ogg");
check("no recorder: null (upload instead)", pickRecorderFormat(() => false) === null);
check("the timer reads mm:ss", clock(0) === "00:00" && clock(65.9) === "01:05" && clock(900) === "15:00");

// ── Client wording never mentions AI ────────────────────────
const words = JSON.stringify(CORRECTION_TEXT) + CORRECTION_TEXT.afterDelivery(2);
check("client wording says nothing about AI or automation", !/\b(AI|artificial|automat|Claude|GPT|transcri|model)\b/i.test(words), words.match(/\b(AI|artificial|automat|Claude|GPT|transcri|model)\b/i)?.[0]);

if (failures.length) {
  console.log(`${failures.length} check(s) failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`Correction Arm rules: ${passed} checks passed.`);
