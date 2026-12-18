/**
 * Editing a range of chapters as one Word file (founder, 18 Dec 2026): the range is cut back into one file
 * per chapter, each read by the chapter reader as any upload is, and only the chapters whose text changed
 * are saved. No database, no Claude, no Word.
 *
 *   npm run check:range-edit
 */
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { packReport, type AssemblyInput } from "../src/lib/assembly/assemble";
import { parseChapter } from "../src/lib/assembly/parse-chapter";
import { readChapterDocx } from "../src/lib/assembly/read-chapter-docx";
import {
  changedChapters,
  chapterNumberOf,
  checkChapters,
  hasDocumentEndnotes,
  RANGE_EDIT_TEXT,
  splitRange,
  staleChapters,
} from "../src/lib/documents/range-edit";
import { documentAccess } from "../src/lib/documents/edit-rules";
import { assemblyInput } from "./fixtures/assembly-fixture";
import { fixtureChapters, FIXTURE_REFERENCES, FIXTURE_TITLE } from "./fixtures/quality-fixture";
import { E_REFERENCES, E_THEMATIC, E_TITLE, endnotesChapters } from "./fixtures/endnotes-fixture";

const failures: string[] = [];
let passed = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}
const eq = (label: string, got: unknown, want: unknown) => check(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function qualityInput(): AssemblyInput {
  const base = assemblyInput(false);
  return { ...base, title: FIXTURE_TITLE, chapters: fixtureChapters().map((c) => ({ number: c.number, text: c.text })), references: FIXTURE_REFERENCES };
}

function endnotesInput(): AssemblyInput {
  return {
    ...assemblyInput(false),
    title: E_TITLE,
    department: "History",
    faculty: "Arts",
    mode: 1,
    section: "HUMANITIES",
    referencingStyle: "CHICAGO_NOTES_BIBLIOGRAPHY",
    citationPlacement: "MODE_B",
    thematicTitles: E_THEMATIC,
    chapters: endnotesChapters(),
    references: E_REFERENCES,
  };
}

const range = (input: AssemblyInput, from: number, to: number): AssemblyInput => ({ ...input, chapters: input.chapters.filter((c) => c.number >= from && c.number <= to) });

async function build(input: AssemblyInput): Promise<Uint8Array> {
  const { buffer } = await packReport(input, { front: "cover-title" });
  return new Uint8Array(buffer);
}

/** Changes one word in the body paragraph `skip` paragraphs after Chapter n's heading. */
async function editChapter(bytes: Uint8Array, n: number, skip = 3, mutate: (t: string) => string = (t) => `${t} (edited)`): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")!.async("string");
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const paras = doc.getElementsByTagNameNS(W, "p");
  let seen = -1;
  for (let i = 0; i < paras.length; i++) {
    const p = paras.item(i)!;
    const ts = p.getElementsByTagNameNS(W, "t");
    const text = Array.from({ length: ts.length }, (_, k) => ts.item(k)!.textContent).join(" ");
    const heading = /w:val="Heading1"/.test(new XMLSerializer().serializeToString(p.getElementsByTagNameNS(W, "pPr").item(0) ?? p));
    if (seen < 0 && heading && chapterNumberOf(text) === n) seen = 0;
    else if (seen >= 0 && text.trim().length > 25) {
      seen++;
      if (seen === skip) {
        const t = p.getElementsByTagNameNS(W, "t").item(0)!;
        t.textContent = mutate(t.textContent ?? "");
        break;
      }
    }
  }
  zip.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
}

async function hashes(bytes: Uint8Array, code: string) {
  const split = await splitRange(bytes);
  const out = new Map<number, string>();
  const reads = new Map<number, Awaited<ReturnType<typeof readChapterDocx>>>();
  for (const [n, file] of split.files) {
    const read = await readChapterDocx(file, { chapter: n, projectCode: code });
    out.set(n, read.hash);
    reads.set(n, read);
  }
  return { split, out, reads };
}

const kinds = (t: string, n: number) => {
  const b = parseChapter(t, n).blocks;
  return ["heading", "table", "figure", "equation"].map((k) => b.filter((x) => x.kind === k).length);
};

async function ranges() {
  const fixtures: { name: string; input: AssemblyInput }[] = [
    { name: "business", input: assemblyInput(false) },
    { name: "engineering", input: assemblyInput(true) },
    { name: "quality fixture", input: qualityInput() },
  ];
  for (const { name, input } of fixtures) {
    const numbers = input.chapters.map((c) => c.number).sort((a, b) => a - b);
    const from = numbers[0];
    const to = numbers[Math.min(numbers.length - 1, 2)];
    const r = range(input, from, to);
    const original = await build(r);
    const base = await hashes(original, input.projectCode);
    eq(`${name}: every chapter of ${from}-${to} found`, [...base.split.files.keys()], numbers.filter((n) => n >= from && n <= to));
    eq(`${name}: the chapter check accepts the range`, checkChapters([...base.split.files.keys()], from, to), null);
    check(`${name}: per-chapter notes are not a document list`, !hasDocumentEndnotes(base.split.layout));
    for (const [n, read] of base.reads) {
      eq(`${name} ch${n}: nothing blocks the cut-out chapter`, read.blocking, []);
      const text = input.chapters.find((c) => c.number === n)!.text;
      eq(`${name} ch${n}: headings, tables, figures and equations kept`, kinds(read.markup, n), kinds(text, n));
      eq(`${name} ch${n}: the file is that chapter`, chapterNumberOf(read.summary.chapterLine ?? ""), n);
    }
    // The same file, packed again (as the editor re-saves it): nothing counts as changed.
    const repacked = new Uint8Array(await (await JSZip.loadAsync(original)).generateAsync({ type: "uint8array" }));
    const same = await hashes(repacked, input.projectCode);
    eq(`${name}: an unchanged range changes nothing`, changedChapters(base.out, same.out).changed, []);

    // One word in the middle chapter: only it changes.
    const middle = numbers.filter((n) => n >= from && n <= to)[1];
    const edited = await hashes(await editChapter(original, middle), input.projectCode);
    const diff = changedChapters(base.out, edited.out);
    eq(`${name}: editing Chapter ${middle} changes only Chapter ${middle}`, diff.changed, [middle]);
    check(`${name}: the edit is in Chapter ${middle}'s text`, Boolean(edited.reads.get(middle)?.markup.includes("(edited)")), `found ${[...edited.reads.keys()]}, middle ${middle}`);

    // The first and last chapters edited: both saved, the middle one left alone.
    const both = await hashes(await editChapter(await editChapter(original, from), to, 1), input.projectCode);
    eq(`${name}: editing Chapters ${from} and ${to} saves just those`, changedChapters(base.out, both.out), { changed: [from, to], unchanged: [middle] });
  }
}

async function refusals() {
  const input = qualityInput();
  const original = await build(range(input, 1, 3));
  // A lost heading: Chapter 2's heading text no longer says CHAPTER TWO.
  const zip = await JSZip.loadAsync(original);
  const xml = (await zip.file("word/document.xml")!.async("string")).replace(/CHAPTER TWO/g, "PART TWO");
  zip.file("word/document.xml", xml);
  const lost = await splitRange(new Uint8Array(await zip.generateAsync({ type: "uint8array" })));
  eq("a lost heading is refused by name", checkChapters([...lost.files.keys()], 1, 3), RANGE_EDIT_TEXT.missing([2]));
  eq("a chapter from outside the range is refused", checkChapters([1, 2, 3, 4], 1, 3), RANGE_EDIT_TEXT.extra([4]));
  eq("no chapters at all is refused", checkChapters([], 1, 3), RANGE_EDIT_TEXT.noChapters);

  // MODE_B: one list of notes for the whole document.
  const e = endnotesInput();
  const en = e.chapters.map((c) => c.number).sort((a, b) => a - b);
  const notes = await splitRange(await build(range(e, en[0], en[1])));
  check("a document-wide endnote list is recognised (range editing refused)", hasDocumentEndnotes(notes.layout), JSON.stringify(notes.layout.after));

  // All or nothing: any chapter saved meanwhile stops the whole save.
  const bases = new Map<number, string | null>([[1, "v1"], [2, "v7"], [3, null]]);
  eq("nothing stale when every chapter is still at its base", staleChapters(bases, new Map([[1, "v1"], [2, "v7"], [3, null]]), [1, 2, 3]), []);
  eq("a newer version of one chapter is named", staleChapters(bases, new Map([[1, "v1"], [2, "v8"], [3, null]]), [1, 2, 3]), [2]);
  eq("a first version where there was none is named", staleChapters(bases, new Map([[1, "v1"], [2, "v7"], [3, "v9"]]), [1, 3]), [3]);
  eq("only the changed chapters are judged", staleChapters(bases, new Map([[1, "v1"], [2, "v8"], [3, null]]), [1, 3]), []);

  eq("chapter words read", [chapterNumberOf("CHAPTER ONE"), chapterNumberOf("CHAPTER TEN"), chapterNumberOf("Chapter 12 Results"), chapterNumberOf("REFERENCES")], [1, 10, 12, null]);
  eq("the saved line names both lists", RANGE_EDIT_TEXT.saved([2, 4], [1, 3]), "Chapters 2 and 4 saved as new versions. Chapters 1 and 3 had no changes.");
}

function access() {
  const v = (o: Partial<Parameters<typeof documentAccess>[0]>) =>
    documentAccess({ side: "ADMIN", source: "version", fileName: "c.docx", isCurrent: true, workerMaySubmit: true, ...o });
  eq("client upload: view for everyone", ["ADMIN", "WORKER", "CLIENT"].map((side) => v({ side: side as "ADMIN", source: "client-upload" })), ["view", "view", "view"]);
  eq("current version: admin edits", v({}), "view-edit");
  eq("current version: worker edits while they may send", v({ side: "WORKER" }), "view-edit");
  eq("current version: worker views when closed", v({ side: "WORKER", workerMaySubmit: false }), "view");
  eq("current version: client views", v({ side: "CLIENT" }), "view");
  eq("older version: view only", v({ isCurrent: false }), "view");
  eq("range: admin and worker edit, client views", (["ADMIN", "WORKER", "CLIENT"] as const).map((side) => v({ side, source: "range" })), ["view-edit", "view-edit", "view"]);
  eq("built report: edit chapters for staff", v({ source: "built-report" }), "view-edit");
  eq("HQ draft: admin edits, client never", [v({ source: "hq-draft" }), v({ side: "CLIENT", source: "hq-draft" })], ["view-edit", "view"]);
  eq("built from data: view only", v({ source: "built-from-data" }), "view");
  eq("PDF / spreadsheet: view only", [v({ fileName: "a.pdf" }), v({ fileName: "a.xlsx" })], ["view", "view"]);
  eq("PowerPoint current version: edit", v({ fileName: "deck.pptx" }), "view-edit");
}

(async () => {
  await ranges();
  await refusals();
  access();
  if (failures.length) {
    console.error(`check:range-edit — ${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`  FAIL ${f}`);
    process.exit(1);
  }
  console.log(`check:range-edit — all ${passed} checks passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
