/**
 * npm run check:pdf-download — the download format picker (18 Dec 2026): which files offer .docx/.pptx
 * and .pdf, the download address, the PDF's name, which files count as approved, the topic page rule,
 * and the PDF cache key (one document = one key, whatever its zip timestamps). No DB, no network.
 */
import JSZip from "jszip";
import { canMakePdf, formatOptions, isApprovedFile, pdfName, requestedFormat, topicPageApproved, withFormat } from "../src/lib/documents/download-formats";
import { documentContentHash } from "../src/lib/documents/content-hash";
import sharp from "sharp";
import { picturePrintSizes, shrinkPicturesForPdf } from "../src/lib/files/pdf-pictures";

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

  // Pictures shrunk to their printed size for the PDF copy (19 Dec 2026: the complete projects ran the free converter out of memory).
  const rels = '<Relationships><Relationship Id="rId5" Type="image" Target="media/big.png"/><Relationship Id="rId6" Type="image" Target="media/small.png"/><Relationship Id="rId7" Type="hyperlink" Target="https://x.org" TargetMode="External"/></Relationships>';
  const drawing = (cx: number, cy: number, id: string) => `<w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><a:graphic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></a:graphic></wp:inline></w:drawing>`;
  const xml = `<w:document><w:body>${drawing(914400 * 6, 914400 * 4, "rId5")}<w:p/>${drawing(914400 * 3, 914400 * 2, "rId6")}${drawing(914400 * 2, 914400, "rId5")}</w:body></w:document>`;
  const sizes = picturePrintSizes([{ path: "word/document.xml", xml, rels }], 200);
  check("print size: 6 in at 200 dpi = 1200 px", Math.round(sizes.get("word/media/big.png")?.w ?? 0) === 1200, Object.fromEntries(sizes));
  check("print size: a picture used twice keeps its largest size", Math.round(sizes.get("word/media/big.png")?.h ?? 0) === 800);
  check("print size: each drawing paired with its own picture", Math.round(sizes.get("word/media/small.png")?.w ?? 0) === 600);
  check("print size: external links ignored", sizes.size === 2);
  const deck = picturePrintSizes([{ path: "ppt/slides/slide1.xml", xml: '<p:sld><p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="2286000"/></a:xfrm></p:spPr></p:pic></p:sld>', rels: '<Relationships><Relationship Id="rId2" Target="../media/image1.png"/></Relationships>' }], 200);
  check("print size: a slide picture, path resolved from ../media", Math.round(deck.get("ppt/media/image1.png")?.w ?? 0) === 1000, Object.fromEntries(deck));

  const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 13, g: 148, b: 136 } } }).png().toBuffer();
  const pkg = new JSZip();
  pkg.file("word/document.xml", xml);
  pkg.file("word/_rels/document.xml.rels", rels);
  pkg.file("word/media/big.png", await png(3480, 2340));
  pkg.file("word/media/small.png", await png(640, 420));
  const original = await pkg.generateAsync({ type: "uint8array" });
  const shrunk = await JSZip.loadAsync(await shrinkPicturesForPdf(original, 200));
  const bigMeta = await sharp(await shrunk.file("word/media/big.png")!.async("nodebuffer")).metadata();
  const smallMeta = await sharp(await shrunk.file("word/media/small.png")!.async("nodebuffer")).metadata();
  check("shrink: an oversized screenshot drops to its printed size", bigMeta.width === 1190 && bigMeta.height === 800, bigMeta);
  check("shrink: a picture near its printed size is left alone", smallMeta.width === 640, smallMeta);
  check("shrink: the document text is untouched", (await shrunk.file("word/document.xml")!.async("string")) === xml);
  const plain = new TextEncoder().encode("not a zip");
  check("shrink: a file it cannot read comes back as it was", (await shrinkPicturesForPdf(plain, 200)) === plain);
  const noPictures = await new JSZip().file("word/document.xml", "<w:document/>").generateAsync({ type: "uint8array" });
  check("shrink: nothing to shrink returns the same bytes", (await shrinkPicturesForPdf(noPictures, 200)) === noPictures);

  console.log(`check:pdf-download — ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

void main();
