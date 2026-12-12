/**
 * Merged chapter downloads: the range rules (no DB) and a real merged Word file
 * built from the assembly fixture (cover + title page + Chapters 1-2, no other
 * preliminary pages, Arabic numbering from 1, only the works those chapters cite).
 *
 *   npm run check:merge
 */
import JSZip from "jszip";
import { packReport } from "../src/lib/assembly/assemble";
import { chapterRangeFileName } from "../src/lib/assembly/assemble";
import { checkRange, mergeChoices, mergeRuns, parseRange, MERGE_TEXT, type MergeChapter } from "../src/lib/chapter-merge";
import { reviewedRuns, type ReviewedChapterItem } from "../src/lib/chapter-merge-staff";
import { assemblyInput } from "./fixtures/assembly-fixture";

let failed = 0;
let passed = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${label}`, detail ?? "");
  }
}
const eq = (label: string, a: unknown, b: unknown) => check(label, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b });

const ch = (number: number, open = true, wordReady = true): MergeChapter => ({ number, open, wordReady });

// A full report after the downpayment: 1-2 open, 3-5 come with the complete project.
const downpaid = [ch(1), ch(2), ch(3, false), ch(4, false), ch(5, false)];
eq("downpayment: only 1-2 offered", mergeRuns(downpaid), [[1, 2]]);
eq("downpayment: 1-2 ok", checkRange(downpaid, 1, 2), { ok: true, chapters: [1, 2] });
const r13 = checkRange(downpaid, 1, 3);
check("downpayment: 1-3 refused 403 naming Chapter 3", !r13.ok && r13.status === 403 && r13.code === "NOT_OPEN" && JSON.stringify(r13.chapters) === "[3]");
check("refusal wording names the chapter", !r13.ok && r13.error === "Chapter 3 is not available to download yet.");

// Release early on Ch 3 opens 1-3.
eq("release early on 3: 1-3 offered", mergeRuns([ch(1), ch(2), ch(3), ch(4, false)]), [[1, 2, 3]]);

// A locked chapter in the middle splits the runs.
const gap = [ch(1), ch(2), ch(3, false), ch(4), ch(5)];
eq("locked middle: two runs", mergeRuns(gap), [[1, 2], [4, 5]]);
check("locked middle: 2-4 refused", !checkRange(gap, 2, 4).ok);

// Single chapters never make a run.
eq("lone open chapters: nothing offered", mergeRuns([ch(1), ch(2, false), ch(3)]), []);
eq("choices", mergeChoices([ch(3), ch(1), ch(2, false)]), [1, 3]);

// A PDF / unreadable chapter cannot be rebuilt.
const pdf = [ch(1), ch(2, true, false), ch(3)];
eq("non-Word chapter: no run", mergeRuns(pdf), []);
const r = checkRange(pdf, 1, 3);
check("non-Word chapter: 409 NOT_READY", !r.ok && r.status === 409 && r.code === "NOT_READY");

// Staff and the specialist: only chapters that are written can be picked (12 Dec 2026).
type V = ReviewedChapterItem["versions"][number];
const ver = (version: number, over: Partial<V> = {}): V => ({ version, status: "SUBMITTED", submittedByRole: "SYSTEM", releaseNo: null, fileName: "c.docx", readback: null, ...over });
const it = (chapter: number, versions: V[], over: Partial<ReviewedChapterItem> = {}): ReviewedChapterItem => ({ kind: "CHAPTER", chapter, review: {}, versions, ...over });
eq("EC-00063: drafts of 1-3, 4 and 5 not written", reviewedRuns([it(1, [ver(1)]), it(2, [ver(1)]), it(3, [ver(1)]), it(4, []), it(5, [])]), { latest: [[1, 2, 3]], approved: [] });
eq("a replaced draft only (being rewritten) is not offered", reviewedRuns([it(1, [ver(1)]), it(2, [ver(1)]), it(3, [ver(1, { status: "SUPERSEDED" })])]).latest, [[1, 2]]);
eq("approved and waiting chapters join in the newest list", reviewedRuns([it(1, [ver(1, { status: "RELEASED", releaseNo: 1 })]), it(2, [ver(1, { status: "RELEASED", releaseNo: 1 })]), it(3, [ver(2, { submittedByRole: "WORKER" }), ver(1, { status: "SUPERSEDED" })])]), { latest: [[1, 2, 3]], approved: [[1, 2]] });
eq("an upload that could not be read is left out, its approved version stays", reviewedRuns([it(1, [ver(1, { status: "RELEASED", releaseNo: 1 })]), it(2, [ver(2, { submittedByRole: "WORKER", readback: { blocking: ["x"] } }), ver(1, { status: "RELEASED", releaseNo: 1 })])]), { latest: [], approved: [[1, 2]] });
eq("archived, complete document and unreviewed items never join", reviewedRuns([it(1, [ver(1)]), it(2, [ver(1)], { archived: true }), it(3, [ver(1)], { review: null }), it(4, [ver(1)], { kind: "FINAL" })]).latest, []);
check("unwritten wording", MERGE_TEXT.refusal.notWritten([4, 5]) === "Chapters 4 and 5 are not written yet.");

// Bad ranges.
check("too few", (() => { const x = checkRange(downpaid, 2, 2); return !x.ok && x.code === "TOO_FEW"; })());
check("reversed", (() => { const x = checkRange(downpaid, 2, 1); return !x.ok && x.code === "BAD_RANGE"; })());
check("unknown chapter", !checkRange(downpaid, 5, 6).ok);
eq("parse ok", parseRange("1", "3"), { from: 1, to: 3 });
for (const [f, t] of [["", "2"], ["1", "x"], ["0", "2"], ["1.5", "2"], ["10", "11"], [null, "2"]] as const) {
  check(`parse refuses ${f}/${t}`, parseRange(f, t) === null);
}
eq("button", MERGE_TEXT.button(1, 3), "Download Chapters 1 to 3");
check("file name", /Chapters 1-3/.test(chapterRangeFileName("My Title", "EC-1", 1, 3)) && /working copy/.test(chapterRangeFileName("T", "EC-1", 1, 3, true)));

async function merged() {
  const base = assemblyInput(false);
  const input = { ...base, chapters: base.chapters.filter((c) => c.number <= 2) };
  const { buffer, report } = await packReport(input, { front: "cover-title" });
  const zip = await JSZip.loadAsync(buffer);
  const doc = await zip.file("word/document.xml")!.async("string");
  const text = (doc.match(/<w:t[^>]*>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join(" ");
  check("merged: cover/title topic", text.includes(base.title.toUpperCase()));
  check("merged: title page submission statement", /SUBMITTED/i.test(text));
  check("merged: no declaration/abstract/dedication", !/DECLARATION|ABSTRACT|DEDICATION/.test(text));
  check("merged: a table of contents after the title page (founder, 7 Dec)", /TABLE OF CONTENTS/.test(text) && text.indexOf("TABLE OF CONTENTS") < text.indexOf("CHAPTER ONE"));
  check("merged: the contents field covers headings 1-3 and is pre-filled", /TOC [^<]*\o &quot;1-3&quot;/.test(doc) && /1\.1 Background of the Study/.test(text));
  check("merged: chapters one and two, not three", text.includes("CHAPTER ONE") && text.includes("CHAPTER TWO") && !text.includes("CHAPTER THREE"));
  check("merged: references present", text.includes("REFERENCES"));
  check("merged: Yamane (cited only in Ch 3) left out", !text.includes("Statistics: An introductory analysis"));
  const sects = doc.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/g) ?? [];
  eq("merged: four sections (cover, title, contents, body)", sects.length, 4);
  check("merged: front pages lower Roman, body decimal from 1", /lowerRoman/.test(sects[0] ?? "") && /lowerRoman/.test(sects[1] ?? "") && /lowerRoman/.test(sects[2] ?? "") && /w:fmt="decimal"/.test(sects[3] ?? "") && /w:start="1"/.test(sects[3] ?? ""));
  eq("merged: assembly report covers two chapters", report.chapters.length, 2);

  // Default unchanged: the full report still has its preliminary pages.
  const full = await packReport(base);
  const fullDoc = await (await JSZip.loadAsync(full.buffer)).file("word/document.xml")!.async("string");
  check("full report: still has the declaration", /DECLARATION/.test(fullDoc));
}

merged()
  .then(() => {
    console.log(`check:merge ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
