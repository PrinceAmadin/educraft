/**
 * npm run check:pdf-download — the download format picker (18 Dec 2026): which files offer .docx/.pptx
 * and .pdf, the download address, the PDF's name, which files count as approved, the topic page rule,
 * and the PDF cache key (one document = one key, whatever its zip timestamps). No DB, no network.
 */
import JSZip from "jszip";
import { canMakePdf, formatOptions, isApprovedFile, pdfName, requestedFormat, topicPageApproved, withFormat } from "../src/lib/documents/download-formats";
import { documentContentHash } from "../src/lib/documents/content-hash";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL ${name}`, detail ?? "");
  }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── Formats offered ──────────────────────────────────────────
check("docx offers .docx then .pdf", eq(formatOptions("EC-00012 Chapter 1.docx"), [{ value: "original", label: ".docx" }, { value: "pdf", label: ".pdf" }]));
check("pptx offers .pptx then .pdf", eq(formatOptions("Defence slides.PPTX")?.map((o) => o.label), [".pptx", ".pdf"]));
check("doc and ppt offered", canMakePdf("old.doc") && canMakePdf("old.ppt"));
for (const name of ["paper.pdf", "data.xlsx", "data.csv", "photo.png", "bundle.zip", "noextension", "voice.ogg"]) {
  check(`no picker for ${name}`, formatOptions(name) === null);
}

// ── Address ──────────────────────────────────────────────────
check("pdf added", withFormat("/api/client/projects/EC-00001/files/abc", "pdf") === "/api/client/projects/EC-00001/files/abc?format=pdf");
check("original leaves the address alone", withFormat("/api/x/files/abc", "original") === "/api/x/files/abc");
check("existing query kept", withFormat("/api/x/documents/merged?from=1&to=3", "pdf") === "/api/x/documents/merged?from=1&to=3&format=pdf");
check("questionnaire query kept", withFormat("/api/x/questionnaire?docx=1", "pdf") === "/api/x/questionnaire?docx=1&format=pdf");
check("switching back removes format", withFormat("/api/x/merged?from=1&to=3&format=pdf", "original") === "/api/x/merged?from=1&to=3");
check("no duplicate format", withFormat("/api/x?format=pdf", "pdf") === "/api/x?format=pdf");
check("hash kept", withFormat("/a?b=1#c", "pdf") === "/a?b=1&format=pdf#c");
check("route reads pdf", requestedFormat(new URLSearchParams("format=pdf")) === "pdf" && requestedFormat(new URLSearchParams("format=PDF")) === "pdf");
check("route ignores anything else", requestedFormat(new URLSearchParams("format=exe")) === "original" && requestedFormat(new URLSearchParams("")) === "original");

// ── Name ─────────────────────────────────────────────────────
check("name .docx -> .pdf", pdfName("EC-00012 Chapter 1.docx") === "EC-00012 Chapter 1.pdf");
check("name .pptx -> .pdf", pdfName("Slides (version 2).pptx") === "Slides (version 2).pdf");
check("name without extension", pdfName("Topic page") === "Topic page.pdf");

// ── Approved files ───────────────────────────────────────────
const v = (releaseNo: number | null, formattedFileId: string | null = null) => ({ asVersion: { releaseNo, formattedFileId }, asFormattedCopy: null });
const fc = (releaseNo: number | null) => ({ asVersion: null, asFormattedCopy: { releaseNo } });
check("released upload, no formatted copy: approved", isApprovedFile(v(1)));
check("released version 3: approved", isApprovedFile(v(3)));
check("submitted (no release): not approved", !isApprovedFile(v(null)));
check("returned / replaced (never released): not approved", !isApprovedFile(v(null)));
check("released upload behind a formatted copy: the specialist's raw file is not offered", !isApprovedFile(v(2, "fmt1")));
check("formatted copy of a released version: approved", isApprovedFile(fc(2)));
check("formatted copy of a version still in review: not approved", !isApprovedFile(fc(null)));
check("brief file / chat attachment / data file: not approved", !isApprovedFile({ asVersion: null, asFormattedCopy: null }));

// ── Topic page ───────────────────────────────────────────────
for (const s of ["AWAITING_SUPERVISOR", "APPROVED", "UPGRADED"]) check(`topic page approved at ${s}`, topicPageApproved(s));
for (const s of ["TOPICS_DRAFTING", "TOPICS_READY", "TOPIC_CHOSEN", "PAGE_READY", "CHANGES_ASKED", "REJECTED", "LAPSED"]) check(`topic page not approved at ${s}`, !topicPageApproved(s));

// ── Cache key ────────────────────────────────────────────────
async function docx(body: string, modified: string, date: Date): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>", { date });
  zip.file("word/document.xml", `<w:document><w:body>${body}</w:body></w:document>`, { date });
  zip.file("docProps/core.xml", `<cp:coreProperties><dcterms:modified>${modified}</dcterms:modified></cp:coreProperties>`, { date });
  zip.file("docProps/app.xml", `<Properties><Application>${modified}</Application></Properties>`, { date });
  return zip.generateAsync({ type: "uint8array" });
}

async function main() {
  const a = await docx("Chapter One", "2026-12-18T10:00:00Z", new Date("2026-12-18T10:00:00Z"));
  const b = await docx("Chapter One", "2026-12-19T08:30:00Z", new Date("2026-12-19T08:30:00Z"));
  const c = await docx("Chapter One, corrected", "2026-12-18T10:00:00Z", new Date("2026-12-18T10:00:00Z"));
  check("bytes differ when only the dates differ", !eq(Array.from(a), Array.from(b)));
  const [ha, hb, hc] = await Promise.all([documentContentHash(a), documentContentHash(b), documentContentHash(c)]);
  check("same document rebuilt later: one cache key", ha === hb, { ha, hb });
  check("changed text: a new cache key", ha !== hc);
  const raw1 = new TextEncoder().encode("not a zip");
  const raw2 = new TextEncoder().encode("not a zip!");
  check("non-zip hashed by bytes", (await documentContentHash(raw1)) !== (await documentContentHash(raw2)));
  check("key is hex sha256", /^[a-f0-9]{64}$/.test(ha));

  console.log(`check:pdf-download — ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

void main();
