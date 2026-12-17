/**
 * Viewing documents in HQ (16 Dec 2026): which reader opens which file, what is editable, and that the viewer
 * reads the same addresses Download does (so a client sees exactly what they may download). No database.
 *   npm run check:doc-viewer
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { isEditable, noReaderText, viewerKind } from "../src/lib/documents/viewer-kinds";
import { fileNameFrom } from "../src/lib/files/fetch-file";

let passed = 0;
const failures: string[] = [];
const check = (label: string, ok: boolean, detail = "") => (ok ? passed++ : failures.push(detail ? `${label} — ${detail}` : label));

const KINDS: [string, string | null][] = [
  ["Chapter 3.docx", "word"], ["DECK.PPTX", "slides"], ["scan.pdf", "pdf"], ["data.xlsx", "sheet"], ["data.csv", "sheet"],
  ["photo.JPG", "image"], ["photo.jpeg", "image"], ["shot.png", "image"], ["shot.webp", "image"], ["voice.opus", "audio"], ["voice.m4a", "audio"],
  ["main.py", "text"], ["App.java", "text"], ["old.doc", null], ["old.ppt", null], ["old.xls", null], ["bundle.zip", null], ["page.html", null], ["drawing.svg", null], ["noextension", null],
];
for (const [name, kind] of KINDS) check(`${name} opens in the ${kind ?? "no"} reader`, viewerKind(name) === kind, String(viewerKind(name)));
for (const [name, editable] of [["a.docx", true], ["a.pptx", true], ["a.pdf", false], ["a.xlsx", false], ["a.csv", false], ["a.png", false]] as const)
  check(`${name} ${editable ? "can" : "cannot"} be edited`, isEditable(name) === editable);
check("an old Office file is told to download", /older Office file \(\.doc\)/.test(noReaderText("x.doc")));
check("a ZIP is told to download", /ZIP/.test(noReaderText("x.zip")));
check("HTML and SVG never get a reader (nothing a browser would run)", viewerKind("x.html") === null && viewerKind("x.svg") === null);

check("the file name comes from filename*", fileNameFrom(`attachment; filename="a.docx"; filename*=UTF-8''EC-00001%20Chapter%201.docx`) === "EC-00001 Chapter 1.docx");
check("or from filename", fileNameFrom('attachment; filename="Receipt.pdf"') === "Receipt.pdf");
check("no header gives no name", fileNameFrom(null) === null);

// Every View in HQ reads a download route; none builds a file address of its own, and none points at storage.
const files: string[] = [];
const walk = (dir: string) => readdirSync(dir).forEach((f) => (statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : /\.tsx$/.test(f) && files.push(path.join(dir, f))));
walk("src");
let views = 0;
for (const f of files) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/<(?:ViewLink|FileRow|QaReadingSplit)\b[^>]*?href=\{([^}]+(?:\}[^}]*)?)\}/g)) {
    views++;
    check(`${f}: View reads a route, not a stored file`, !/blob|fileUrl|vercel-storage/i.test(m[1]), m[1]);
  }
}
check("View is offered in the places that list files", views >= 30, String(views));
const clientFiles = files.filter((f) => /[\\/]client[\\/]|Client\w*\.tsx$/.test(f));
check("client screens never offer Edit", clientFiles.every((f) => !/\/edit\/|EditLink|DocumentEditor/.test(readFileSync(f, "utf8"))));
const reader = readFileSync("src/components/documents/viewer/DocumentReader.tsx", "utf8");
check("the viewer fetches through the same helper as Download", /fetchFile\(href/.test(reader) && /fetchFile\(href\)/.test(readFileSync("src/components/shared/DownloadLink.tsx", "utf8")));
const word = readFileSync("src/components/documents/viewer/WordReader.tsx", "utf8");
check("Word fonts come from HQ itself, never Google", /packagedFonts\(\)/.test(word) && !/googleFonts\(/.test(word));
check("the Word reader opens read-only", /mode="view"/.test(word) && /mode="view"/.test(readFileSync("src/components/documents/viewer/SlidesReader.tsx", "utf8")));
check("no paid editor package is installed", !/"@(docx|pptx)-editor\.dev\/(pro|editor-api|docx-to-pdf)"/.test(readFileSync("package.json", "utf8")));

if (failures.length) {
  console.error(`check:doc-viewer — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:doc-viewer — all ${passed} checks passed`);
