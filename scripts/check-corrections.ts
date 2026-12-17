/**
 * Correction Arm (10 Dec 2026): the rules in src/lib/corrections/rules.ts and
 * the upload policy they open (src/lib/files/policy.ts, paths.ts). No database,
 * no Claude, no speech-to-text. Phase 2 (14 Dec 2026) adds the Word markup
 * reader (comments, tracked changes, edits without tracking), the comparison
 * with our version, and the item rules (sources, anchors, merging, routing).
 * Phase 3 (15 Dec 2026) adds the proposals (each item's edits checked alone
 * against our chapter), the before/after span, and the decision rules.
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
import JSZip from "jszip";
import {
  DECIDED,
  MAX_EDITS_PER_ITEM,
  PROPOSAL_TEXT,
  asProposal,
  checkOps,
  editSpan,
  isDecided,
  judgeProposals,
  parseProposals,
  plainLine,
  proposable,
  type ItemForProposal,
} from "../src/lib/corrections/proposals";
import { correctionDecisionSchema, clientCorrectionSchema } from "../src/lib/validations/corrections";
import { MarkupError, compareWithOurs, readSupervisorMarkup, type OurChapter } from "../src/lib/corrections/markup";
import {
  CORRECTION_PROMPTS,
  ITEM_KINDS,
  anchorForm,
  describeMaterial,
  inputCodes,
  locateAnchor,
  mergeDuplicates,
  routeFor,
  sourceInWords,
  validateItems,
  validateMarks,
  type MaterialInput,
  type WordReading,
} from "../src/lib/corrections/items";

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
check("chat attachments take voice notes too (17 Dec 2026: WhatsApp-style chat)", contentTypeFor("message", "a.ogg") === "audio/ogg");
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

// ══ Phase 2: the Word markup reader ═════════════════════════
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (t: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const para = (...parts: string[]) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>${parts.join("")}</w:p>`;
const OURS_CH2 = [
  "[H1] CHAPTER TWO",
  "[H2] 2.1 Conceptual Review",
  "Customer satisfaction is widely studied in service marketing research across Nigerian banks and other institutions.",
  "This study adopts the theory of planned behaviour as its main lens for explaining how students choose banks.",
  "The literature shows a very strong link between service quality and loyalty among young customers in Lagos.",
  "Several studies used surveys of undergraduates, although few examined private universities in the south west.",
  "The gap this study fills is the absence of evidence on fintech adoption among students in Edo State today.",
];
const OURS_CH3 = [
  "[H1] CHAPTER THREE",
  "The study used a descriptive survey design with a structured questionnaire given to four hundred students.",
  "Data were analysed with descriptive statistics and multiple regression in SPSS version twenty six for the test.",
];
const ours: OurChapter[] = [
  { number: 2, text: OURS_CH2.join("\n\n") },
  { number: 3, text: OURS_CH3.join("\n\n") },
];
const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>
${para(run("DEDICATION"))}
${para(run("This work is dedicated to my parents for their love, support and prayers through all my years of study."))}
${para(run("CHAPTER TWO"))}
${para(run("Customer satisfaction is widely studied in service marketing research across Nigerian banks and other institutions."))}
${para(run("This study adopts "), '<w:commentRangeStart w:id="0"/>', run("the theory of planned behaviour"), '<w:commentRangeEnd w:id="0"/>', '<w:r><w:commentReference w:id="0"/></w:r>', run(" as its main lens for explaining how students choose banks."))}
${para(run("The literature shows a "), '<w:del w:id="5" w:author="Dr Okafor"><w:r><w:delText xml:space="preserve">very </w:delText></w:r></w:del>', '<w:ins w:id="6" w:author="Dr Okafor"><w:r><w:t xml:space="preserve">clearly documented </w:t></w:r></w:ins>', run("strong link between service quality and loyalty among young customers in Lagos."))}
${para(run("Several studies used surveys of postgraduate students, although few examined private universities in the south west region."))}
${para(run("A new paragraph the student typed in without tracking, explaining the choice of the theory in more depth."))}
${para(run("The gap this study fills is the absence of evidence on fintech adoption among students in Edo State today."))}
<w:tbl><w:tblPr/><w:tr><w:tc><w:tcPr/>${para('<w:commentRangeStart w:id="1"/>', run("Table cell text"), '<w:commentRangeEnd w:id="1"/>', '<w:r><w:commentReference w:id="1"/></w:r>')}</w:tc></w:tr></w:tbl>
${para(run("The study used a descriptive survey design with a structured questionnaire given to four hundred students."))}
${para(run("Data were analysed with descriptive statistics and multiple regression in SPSS version twenty six for the test."), '<w:r><w:commentReference w:id="2"/></w:r>')}
<w:sectPr/></w:body></w:document>`;
const commentsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments ${W}>
<w:comment w:id="0" w:author="Dr Okafor"><w:p>${run("Cite Ajzen (1991) here and explain the three constructs.")}</w:p></w:comment>
<w:comment w:id="1" w:author="Dr Okafor"><w:p>${run("Label this table.")}</w:p></w:comment>
<w:comment w:id="2" w:author="Dr Okafor"><w:p>${run("Which version of SPSS?")}</w:p><w:p>${run("State the test of normality.")}</w:p></w:comment>
<w:comment w:id="9" w:author="Dr Okafor"><w:p>${run("A comment the body never points to.")}</w:p></w:comment>
</w:comments>`;

async function phase2() {
  const zip = new JSZip();
  zip.file("word/document.xml", docXml);
  zip.file("word/comments.xml", commentsXml);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const m = await readSupervisorMarkup(bytes);

  check("every comment is read, the orphan one last", m.comments.length === 4, m.comments.length);
  const c1 = m.comments[0];
  check("a comment keeps its author and words", c1.author === "Dr Okafor" && c1.text.startsWith("Cite Ajzen (1991)"), c1);
  check("a comment keeps the text it is anchored to", c1.anchored === "the theory of planned behaviour", c1.anchored);
  check("a comment knows its paragraph", m.paragraphs[c1.paragraph ?? -1]?.startsWith("This study adopts"), c1.paragraph);
  check("a comment in a table cell is read", m.comments[1].anchored === "Table cell text" && m.comments[1].text === "Label this table.", m.comments[1]);
  check("a comment marking a point (no span) is kept with no anchored text", m.comments[2].anchored === "" && m.comments[2].text === "Which version of SPSS?\nState the test of normality.", m.comments[2]);
  check("an orphan comment has no paragraph", m.comments[3].paragraph === null);
  check("one replacement is one tracked change", m.changes.length === 1, m.changes);
  const t1 = m.changes[0];
  check("the change has what was struck out and what was added", t1?.deleted === "very" && t1?.inserted === "clearly documented", t1);
  check("the change has the words around it", t1?.before === "The literature shows a" && t1?.after.startsWith("strong link"), t1);
  check("the change keeps the reviewer", t1?.author === "Dr Okafor");
  check("paragraphs read as they were BEFORE the tracked changes", m.paragraphs.some((p) => p.startsWith("The literature shows a very strong link")) && !m.paragraphs.some((p) => p.includes("clearly documented")));
  check("properties are never text (no stray w:pPr / w:rPr content)", m.paragraphs.every((p) => !/both/.test(p)));

  let refused = false;
  try {
    await readSupervisorMarkup(new TextEncoder().encode("not a zip"));
  } catch (e) {
    refused = e instanceof MarkupError;
  }
  check("a file that is not a .docx is refused with a MarkupError", refused);

  // ── Lining the file up with our version ──
  const cmp = compareWithOurs(m.paragraphs, ours);
  check("most of the file matches our version", cmp.matchedShare > 0.5, cmp.matchedShare);
  check("the comment's paragraph sits in Chapter 2", cmp.chapterOf[c1.paragraph!] === 2, cmp.chapterOf);
  check("the SPSS comment sits in Chapter 3", cmp.chapterOf[m.comments[2].paragraph!] === 3, cmp.chapterOf);
  check("the preliminary pages are outside any chapter", cmp.chapterOf[1] === null, cmp.chapterOf.slice(0, 3));
  check("the chapter's own heading just before it belongs to it", cmp.chapterOf[2] === 2, cmp.chapterOf.slice(0, 3));
  const changed = cmp.differences.find((d) => d.ours && d.theirs);
  check("a paragraph edited without tracking is found, with ours and theirs", changed?.ours.startsWith("Several studies used surveys of undergraduates") === true && changed?.theirs.includes("postgraduate") === true, cmp.differences);
  check("…in the right chapter", changed?.chapter === 2);
  const added = cmp.differences.find((d) => !d.ours);
  check("a paragraph added without tracking is found", added?.theirs.startsWith("A new paragraph the student typed") === true, cmp.differences);
  check("the dedication (before the first match) is not a difference", !cmp.differences.some((d) => d.theirs.includes("dedicated")));
  check("only the real differences are reported", cmp.differences.length === 2, cmp.differences);

  // A file holding only Chapter 3, against ours with Chapters 2 and 3: Chapter 2 is left out, not deleted.
  const only3 = compareWithOurs(OURS_CH3.slice(1), ours);
  check("a chapter missing from the file is not reported as deleted", only3.differences.length === 0, only3.differences);
  const many = Array.from({ length: 12 }, (_, k) => `Paragraph number ${k} of a long chapter that the student did not include in the file at all.`);
  const gapOurs: OurChapter[] = [{ number: 1, text: [OURS_CH2[2], ...many, OURS_CH2[3]].join("\n") }];
  check("a long run of ours missing between two matches is a part left out", compareWithOurs([OURS_CH2[2], OURS_CH2[3]], gapOurs).differences.length === 0);
  check("nothing to compare: no differences, no chapters", compareWithOurs([], ours).differences.length === 0 && compareWithOurs(["x"], []).matchedShare === 0);

  // ══ Phase 2: items ══════════════════════════════════════════
  const word: WordReading = {
    type: "word",
    comments: m.comments.map((c) => ({ ...c, chapter: c.paragraph == null ? null : cmp.chapterOf[c.paragraph] ?? null })),
    changes: m.changes.map((c) => ({ ...c, chapter: cmp.chapterOf[c.paragraph] ?? null })),
    differences: cmp.differences,
    matchedShare: cmp.matchedShare,
    truncated: false,
  };
  const material: MaterialInput[] = [
    { id: "a", kind: "DOCUMENT", fileName: "marked.docx", text: null, chapterHint: null, reading: word, transcript: null },
    { id: "b", kind: "IMAGE", fileName: "p23.jpg", text: null, chapterHint: 2, reading: { type: "marks", marks: [{ number: 1, photo: 1, page: "23", printed: "the theory of planned behaviour", note: "cite Ajzen", confidence: "high" }], unreadable: null }, transcript: null },
    { id: "c", kind: "VOICE", fileName: "note.ogg", text: null, chapterHint: null, reading: { type: "voice_waiting" }, transcript: null },
    { id: "d", kind: "TEXT", fileName: null, text: "My supervisor said Chapter 3 needs the test of normality.", chapterHint: 3, reading: { type: "text" }, transcript: null },
    { id: "e", kind: "IMAGE", fileName: "blurry.jpg", text: null, chapterHint: null, reading: { type: "skipped", reason: "The photo could not be opened" }, transcript: null },
  ];
  const codes = inputCodes(material);
  check("inputs are numbered by kind in order", codes.get("a") === "W1" && codes.get("b") === "I1" && codes.get("e") === "I2" && codes.get("c") === "V1" && codes.get("d") === "N1", [...codes]);
  check("a source code reads in words", sourceInWords("W1.c3") === "Word file 1, comment 3" && sourceInWords("I2.m1") === "Photo 2, mark 1" && sourceInWords("N1") === "Note 1" && sourceInWords("W2.e4") === "Word file 2, edited without tracking 4");
  const described = describeMaterial(material);
  check("every comment, change, edit, mark and note can be cited", ["W1.c1", "W1.c2", "W1.c3", "W1.c4", "W1.t1", "W1.e1", "W1.e2", "I1.m1", "N1"].every((c) => described.codes.has(c)), [...described.codes]);
  check("a voice note still waiting and a skipped photo cite nothing", !described.codes.has("V1") && !described.codes.has("I2"));
  check("the itemiser is told the voice note is not transcribed", described.text.includes("Not transcribed yet"));
  check("the itemiser sees each mark's chapter", described.text.includes("W1.c1 [Chapter 2]") && described.text.includes("W1.c3 [Chapter 3]"), described.text.slice(0, 400));
  check("the itemiser sees the client's chapter hint", described.text.includes("the client said: Chapter 3"));
  const withVoice = describeMaterial([{ ...material[2], transcript: "Page twenty three, cite Ajzen." }]);
  check("a transcribed voice note can be cited", withVoice.codes.has("V1") && withVoice.text.includes("cite Ajzen"));

  // Anchors
  check("anchor form straightens quotes and drops emphasis and style tags", anchorForm("[H2] **The “theory”**  of–planned") === 'the "theory" of-planned');
  check("an anchor found once in its chapter", locateAnchor("the theory of planned behaviour", 2, ours).found);
  check("an anchor given the wrong chapter is found in the right one", (() => { const r = locateAnchor("descriptive survey design", 2, ours); return r.found && r.chapter === 3; })());
  check("an anchor with curly quotes and extra spaces still matches", locateAnchor("the  theory of planned behaviour", 2, ours).found);
  const twice: OurChapter[] = [{ number: 1, text: "the same sentence appears here. And the same sentence appears here." }];
  check("an anchor found twice needs a location", (() => { const r = locateAnchor("the same sentence appears", 1, twice); return !r.found && /2 times/.test(r.note ?? ""); })());
  check("an anchor not in our version needs a location", !locateAnchor("words that are nowhere in the text", 2, ours).found);
  check("an anchor too short to point at one place is refused", !locateAnchor("theory", 2, ours).found);

  // Claude's list, checked
  const reply = {
    items: [
      { chapter: 2, anchor: "the theory of planned behaviour", supervisor_said: "Cite Ajzen (1991) here", interpretation: "Add the Ajzen (1991) citation.", kind: "REFERENCE", size: "small", confidence: "medium", sources: ["W1.c1"] },
      { chapter: 2, anchor: "the theory of planned behaviour", supervisor_said: "cite Ajzen", interpretation: "Cite Ajzen.", kind: "REFERENCE", size: "small", confidence: "high", sources: ["I1.m1"] },
      { chapter: 3, anchor: null, supervisor_said: "State the test of normality.", interpretation: "Add the normality test.", kind: "DATA_ANALYSIS", size: "section", confidence: "high", sources: ["W1.c3", "N1"] },
      { chapter: 2, anchor: "a paraphrase that is not in our text", supervisor_said: "Rewrite this", interpretation: "Rewrite.", kind: "WORDING", size: "small", confidence: "low", sources: ["W1.t1"] },
      { chapter: null, anchor: null, supervisor_said: "Change the topic to fintech.", interpretation: "New topic.", kind: "TOPIC_SCOPE", size: "chapter", confidence: "high", sources: ["N1"] },
      { chapter: 2, anchor: null, supervisor_said: "Invented", interpretation: "From nowhere.", kind: "WORDING", size: "small", confidence: "high", sources: ["V1", "Z9"] },
      { chapter: 2, anchor: null, supervisor_said: "", interpretation: "No words.", kind: "WORDING", size: "small", confidence: "high", sources: ["W1.c2"] },
      { chapter: 7, anchor: null, supervisor_said: "Odd kind", interpretation: "Unknown kind and chapter.", kind: "BANANAS", size: "huge", confidence: "sure", sources: ["W1.c2"] },
    ],
  };
  const checked = validateItems(reply, { codes: described.codes, ours });
  check("items citing nothing real, or with no words, are dropped", checked.dropped === 2, checked.dropped);
  check("the same correction from a comment and a photo is one item", checked.items.filter((i) => i.kind === "REFERENCE").length === 1);
  const ref = checked.items.find((i) => i.kind === "REFERENCE");
  check("…citing both sources, at the higher confidence", ref?.sources.join(",") === "W1.c1,I1.m1" && ref?.confidence === "high", ref);
  check("…with both of the supervisor's wordings", ref?.supervisorSaid.includes("Cite Ajzen (1991)") === true && ref?.supervisorSaid.includes("cite Ajzen") === true);
  const data = checked.items.find((i) => i.kind === "DATA_ANALYSIS");
  check("a data request goes to the data arm and needs no passage", data?.route === "DATA_ARM" && data.locationNote === null, data);
  const para2 = checked.items.find((i) => i.kind === "WORDING" && i.sources.includes("W1.t1"));
  check("a paraphrased anchor is kept but marked location needed", para2?.anchorFound === false && /not found/.test(para2?.locationNote ?? ""), para2);
  const topic = checked.items.find((i) => i.kind === "TOPIC_SCOPE");
  check("a topic change goes to the topic arm and to the COO first", topic?.route === "TOPIC_ARM" && topic.flagForCoo, topic);
  const odd = checked.items.find((i) => i.supervisorSaid === "Odd kind");
  check("an unknown kind, size or confidence falls back safely; an unknown chapter is dropped", odd?.kind === "WORDING" && odd.size === "small" && odd.confidence === "medium" && odd.chapter === null, odd);
  check("items come in chapter order, whole-work last", checked.items.map((i) => i.chapter ?? 99).every((n, k, a) => k === 0 || a[k - 1] <= n), checked.items.map((i) => i.chapter));
  check("a reply with no items gives none", validateItems({}, { codes: described.codes, ours }).items.length === 0);
  check("merging leaves items with no found passage apart", mergeDuplicates([para2!, { ...para2!, sources: ["N1"] }]).length === 2);
  const tA = { ...topic!, anchor: "objective one", sources: ["W1.c1", "N1"] };
  const tB = { ...topic!, anchor: "the specific objectives are", sources: ["N1", "W1.c1"], supervisorSaid: "four objectives, not three" };
  const tm = mergeDuplicates([tA, tB]);
  check("the same request on two anchors from the same sources is one item (EC-00068)", tm.length === 1 && tm[0].supervisorSaid.includes("four objectives"), tm);
  check("same sources but another kind stay apart", mergeDuplicates([tA, { ...tB, kind: "WORDING" }]).length === 2);

  // Routing and the COO flag
  check("every kind has a route", ITEM_KINDS.every((k) => routeFor(k)));
  check("wording, content, structure and references are patched", (["WORDING", "CONTENT_ADD", "CONTENT_REMOVE", "STRUCTURE", "REFERENCE"] as const).every((k) => routeFor(k) === "PATCH"));
  check("formatting and questions have their own routes", routeFor("FORMATTING") === "FORMAT" && routeFor("QUESTION_FOR_CLIENT") === "ASK_CLIENT");
  const big = validateItems({ items: [{ chapter: 2, anchor: null, supervisor_said: "Rewrite the whole chapter", interpretation: "Rewrite Chapter 2.", kind: "CONTENT_ADD", size: "chapter", confidence: "high", sources: ["N1"] }] }, { codes: described.codes, ours });
  check("most of a chapter goes to the COO first (maybe billable)", big.items[0]?.flagForCoo === true);

  // Photos and scans
  const marks = validateMarks({ marks: [{ photo: 9, page: "23", printed: "x y z", note: "", confidence: "high" }, { photo: 2, page: null, printed: "", note: "" }, { photo: 2, printed: "a", note: "why?", confidence: "maybe" }], unreadable: "" }, 2);
  check("a mark with no words at all is dropped", marks.marks.length === 2, marks.marks);
  check("a photo number out of range falls back to 1", marks.marks[0].photo === 1);
  check("a mark with no note is described, not invented", marks.marks[0].note === "(a mark with no words)");
  check("an unknown confidence on a mark is low", marks.marks[1].confidence === "low");
  check("marks are renumbered", marks.marks.map((x) => x.number).join() === "1,2");

  // What Claude is told
  const sys = CORRECTION_PROMPTS.system({ title: "Fintech adoption", department: "Banking and Finance", level: "B.Sc" }, ours);
  check("the system prompt holds our version, chapter by chapter", sys.includes("=== CHAPTER 2 ===") && sys.includes("descriptive survey design"));
  check("one request is never listed under two kinds; objectives are a topic change", /never list one request twice/i.test(CORRECTION_PROMPTS.itemise("")) && /objective.*always TOPIC_SCOPE/i.test(CORRECTION_PROMPTS.itemise("")));
  check("Claude is told never to invent", /never invent/i.test(sys) && /never suggest a source/i.test(CORRECTION_PROMPTS.itemise("")));
  check("the marks reader must not guess handwriting", /\[unclear\]/.test(CORRECTION_PROMPTS.marks("IMAGE", 3)) && /never fill a gap with a guess/i.test(CORRECTION_PROMPTS.marks("IMAGE", 3)));
  check("the item tool's kinds match the code's", JSON.stringify(CORRECTION_PROMPTS.itemsTool.schema.properties.items.items.properties.kind.enum) === JSON.stringify(ITEM_KINDS));
}

function phase3() {
  const ch2 = ours[0].text;
  const s1 = "This study adopts the theory of planned behaviour as its main lens for explaining how students choose banks.";
  const s2 = "The literature shows a very strong link between service quality and loyalty among young customers in Lagos.";

  // Each item's edits are checked alone against the chapter
  const good = checkOps(ch2, { edits: [{ find: s1, replace: s1.replace("theory of planned behaviour", "technology acceptance model") }], sections: [] }, 2, "WORDING");
  check("an exact, unique edit is accepted", good.ok, good.reasons);
  const missing = checkOps(ch2, { edits: [{ find: "This study adopts the theory of reasoned action", replace: "x y z" }], sections: [] }, 2, "WORDING");
  check("an edit whose passage is not in our chapter is refused", !missing.ok && /not in the chapter/.test(missing.reasons.join()), missing.reasons);
  const twice = checkOps(ch2 + "\n\n" + s1, { edits: [{ find: s1, replace: "Changed." + s1 }], sections: [] }, 2, "WORDING");
  check("an edit whose passage occurs twice is refused", !twice.ok && /appears 2 times/.test(twice.reasons.join()), twice.reasons);
  const half = checkOps(ch2, { edits: [{ find: s1, replace: s1 + " Extra." }, { find: "not in the chapter at all here", replace: "y" }], sections: [] }, 2, "WORDING");
  check("a half-applicable set is refused whole (never half a correction)", !half.ok);
  const rewrite = checkOps(ch2, { edits: [{ find: "students choose banks.", replace: "x".repeat(3000) }], sections: [] }, 2, "CONTENT_ADD");
  check("a rewrite disguised as an edit is refused", !rewrite.ok && /edit, not a rewrite|far too long/.test(rewrite.reasons.join()), rewrite.reasons);
  const tooMany = checkOps(ch2, { edits: Array.from({ length: MAX_EDITS_PER_ITEM + 1 }, (_, i) => ({ find: `a${i}`, replace: `b${i}` })), sections: [] }, 2, "WORDING");
  check("more than the edit limit for one correction is refused", !tooMany.ok && /more than 8 edits/.test(tooMany.reasons.join()));
  const section = { under: "Conceptual Review", heading: "Theoretical Framework", paragraphs: ["The study rests on the technology acceptance model, which links perceived usefulness and ease of use to the intention to adopt."] };
  const secOk = checkOps(ch2, { edits: [], sections: [section] }, 2, "CONTENT_ADD");
  check("a new section is accepted for a correction that asks for more", secOk.ok, secOk.reasons);
  const numbered = checkOps(ch2, { edits: [], sections: [{ ...section, heading: "2.3 Theoretical Framework" }] }, 2, "STRUCTURE");
  check("a number Claude wrote on a new heading is taken off, not refused (EC-00068)", numbered.ok && numbered.ops.sections[0].heading === "Theoretical Framework", numbered.reasons);
  const secNo = checkOps(ch2, { edits: [], sections: [section] }, 2, "WORDING");
  check("a new section is refused for a wording correction", !secNo.ok && /only added for a correction that asks for more/.test(secNo.reasons.join()));
  const nothing = checkOps(ch2, { edits: [{ find: s1, replace: s1 }], sections: [] }, 2, "WORDING");
  check("an edit that changes nothing is not a fix", !nothing.ok);

  // Claude's answer, judged item by item
  const items: ItemForProposal[] = [
    { number: 1, kind: "WORDING", interpretation: "Use TAM instead of TPB.", supervisorSaid: "use TAM", anchor: s1, hint: null, question: null, answer: null },
    { number: 2, kind: "WORDING", interpretation: "Soften the claim.", supervisorSaid: "too strong", anchor: s2, hint: null, question: null, answer: null },
    { number: 3, kind: "REFERENCE", interpretation: "Add recent sources.", supervisorSaid: "add 2024 sources", anchor: null, hint: null, question: null, answer: null },
    { number: 4, kind: "WORDING", interpretation: "Tidy the gap statement.", supervisorSaid: "fix this", anchor: null, hint: null, question: null, answer: null },
  ];
  const reply = {
    proposals: [
      { item: 1, edits: [{ find: s1, replace: s1.replace("theory of planned behaviour", "technology acceptance model") }], sections: [], rationale: "Swapped the theory as asked.", cannot: null },
      { item: 2, edits: [{ find: "The literature shows a very strong link", replace: "The literature suggests a link" }], sections: [], rationale: "Softened.", cannot: null },
      { item: 3, edits: [], sections: [], rationale: "", cannot: "It needs new sources that are not on the verified list." },
      { item: "4", edits: [{ find: "The gap this study fills is the abscence", replace: "z" }], sections: [], rationale: "", cannot: null },
    ],
  };
  const outcomes = judgeProposals(reply, ch2, 2, items);
  check("a proposal that applies is ok", outcomes[0].status === "ok" && outcomes[1].status === "ok", outcomes);
  check("'cannot' with no edits leaves it to the worker, with the reason", outcomes[2].status === "cannot" && /new sources/.test((outcomes[2] as { reason: string }).reason));
  check("a misquoted passage is refused with the reason (for the second call)", outcomes[3].status === "refused" && /not in the chapter/.test((outcomes[3] as { reasons: string[] }).reasons.join()));
  check("an item Claude skipped is 'cannot'", judgeProposals({ proposals: [] }, ch2, 2, items.slice(0, 1))[0].status === "cannot");
  check("a reply wrapped in a JSON string is read", parseProposals(JSON.stringify(reply)).length === 4);
  check("an answer for a number we did not ask about is ignored", judgeProposals({ proposals: [{ item: 9, edits: [], sections: [], rationale: "", cannot: null }] }, ch2, 2, items.slice(0, 1))[0].status === "cannot");

  // The prompt
  const prompt = PROPOSAL_TEXT.user({ chapter: 2, items, references: null, retry: null });
  check("proposals must agree with each other (a replaced theory is never used in a new section)", /must agree with each other/.test(prompt));
  check("the rationale never mentions earlier attempts", /never mention earlier attempts/.test(prompt));
  const withSettled = PROPOSAL_TEXT.user({ chapter: 2, items: items.slice(3), references: null, retry: new Map([[4, ["x"]]]), settled: ["Replace the theory of planned behaviour with the technology acceptance model."] });
  check("a retry is told what the chapter's other corrections already settled (EC-00068)", /ALREADY SETTLED FOR THIS CHAPTER/.test(withSettled) && /technology acceptance model/.test(withSettled));
  check("no settled list when there is none", !/ALREADY SETTLED/.test(prompt));
  check("the prompt asks for edits copied character for character", /CHARACTER FOR CHARACTER/.test(prompt));
  check("without a verified list, no citation may be added", /Do not add any citation/.test(prompt));
  check("new data, results or sources are 'cannot', never invented", /new data, new results, new sources/.test(prompt) && /Never invent/.test(prompt));
  check("the supervisor's exact wording is used when given", /tracked change/.test(prompt));
  const retry = PROPOSAL_TEXT.user({ chapter: 2, items: items.slice(3), references: ["Davis (1989). Perceived usefulness"], retry: new Map([[4, ["not in the chapter"]]]) });
  check("the second call carries the reasons and the verified list", /Why the last edits were refused: not in the chapter/.test(retry) && /VERIFIED REFERENCES/.test(retry));
  const answered = PROPOSAL_TEXT.user({ chapter: 2, items: [{ ...items[3], question: "Which part?", answer: "The first sentence.", hint: "Keep it short." }], references: null, retry: null });
  check("the client's answer and the worker's steer reach the prompt", /They answered: "The first sentence\."/.test(answered) && /Our writer's instruction: Keep it short\./.test(answered));
  check("the proposal tool requires a reason field for 'cannot'", PROPOSAL_TEXT.tool.schema.properties.proposals.items.required.includes("cannot"));

  // What is proposed, and what counts as decided
  check("an open text item in a chapter is proposed", proposable({ status: "OPEN", route: "PATCH", chapterNumber: 2, clientAnswer: null }));
  check("a topic change is never proposed as a text fix", !proposable({ status: "OPEN", route: "TOPIC_ARM", chapterNumber: 1, clientAnswer: null }));
  check("an item with no chapter is not proposed", !proposable({ status: "OPEN", route: "PATCH", chapterNumber: null, clientAnswer: null }));
  check("a question the client answered can be proposed", proposable({ status: "OPEN", route: "ASK_CLIENT", chapterNumber: 2, clientAnswer: "the first one" }));
  check("an approved item is not proposed again", !proposable({ status: "APPROVED", route: "PATCH", chapterNumber: 2, clientAnswer: null }));
  check("decided statuses block 'Read again'", isDecided("APPROVED") && isDecided("ASKED") && isDecided("ROUTED") && !isDecided("PROPOSED") && !isDecided("NEEDS_WRITING") && DECIDED.includes("APPLIED"));

  // The stored proposal
  const stored = asProposal({ edits: [{ find: s1, replace: "x" }], sections: [], rationale: "r", baseVersionId: "v1" });
  check("a stored proposal reads back", stored?.edits.length === 1 && stored.baseVersionId === "v1");
  check("a proposal with no base version is not trusted", asProposal({ edits: [], sections: [], rationale: "" }) === null);

  // The before/after span
  const span = editSpan(ch2, "very strong link");
  check("the span is the whole paragraph the edit is in", span?.before === s2 && span.prefix === "The literature shows a " && span.suffix.startsWith(" between service quality"));
  check("prefix + replacement + suffix is the paragraph after", span ? span.prefix + "clear link" + span.suffix === s2.replace("very strong link", "clear link") : false);
  check("no span for a passage that is not there exactly once", editSpan(ch2, "not here at all") === null && editSpan(ch2 + "\n" + s2, "very strong link") === null);
  check("heading markers are hidden in the panel", plainLine("[H2] 2.1 Conceptual Review") === "2.1 Conceptual Review");

  // The decision requests
  const id = "cmxitem0001abc";
  check("an approval is a valid request", correctionDecisionSchema.safeParse({ action: "approve", itemId: id }).success);
  check("a rejection needs a reason", !correctionDecisionSchema.safeParse({ action: "reject", itemId: id, note: "" }).success && correctionDecisionSchema.safeParse({ action: "reject", itemId: id, note: "The supervisor withdrew it" }).success);
  check("a question needs words", !correctionDecisionSchema.safeParse({ action: "ask", itemId: id, question: "?" }).success);
  check("an edit is limited to the edit count", !correctionDecisionSchema.safeParse({ action: "edit", itemId: id, edits: Array.from({ length: 9 }, () => ({ find: "a", replace: "b" })) }).success);
  check("an edit may place an unplaced item in a chapter", correctionDecisionSchema.safeParse({ action: "edit", itemId: id, chapter: 2, edits: [{ find: s1, replace: "x" }] }).success);
  check("an unknown action is refused", !correctionDecisionSchema.safeParse({ action: "apply", itemId: id }).success);
  check("the client can answer a question", clientCorrectionSchema.safeParse({ action: "answer", itemId: id, answer: "The first paragraph." }).success && !clientCorrectionSchema.safeParse({ action: "answer", itemId: id, answer: "" }).success);
}

phase2()
  .then(() => phase3())
  .catch((e) => failures.push(`phase 2/3 threw: ${e instanceof Error ? e.stack : e}`))
  .finally(() => {
    if (failures.length) {
      console.log(`${failures.length} check(s) failed:\n  ${failures.join("\n  ")}`);
      process.exit(1);
    }
    console.log(`Correction Arm rules: ${passed} checks passed.`);
  });
