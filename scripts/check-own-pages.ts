/**
 * The founder's own preliminary and supplementary pages put into the complete document as they are
 * (src/lib/assembly/own-pages-merge.ts). A fixture report is built, two Word files stand in for the
 * founder's pages (a centred cover in Roman-numbered sections with its own footer, a picture, a
 * hyperlink, a numbered list, a style the report does not have, a footnote), and the merged file is read
 * back part by part.
 *
 *   npm run check:own-pages                  (no DB, no Claude)
 *   npm run check:own-pages -- --out <dir>   also writes the merged .docx to open in Word
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  ImageRun,
  LevelFormat,
  NumberFormat,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  TextRun,
} from "docx";
import { packReport } from "../src/lib/assembly/assemble";
import { checkOwnPagesFile, importStyles, mergeOwnPages, OWN_PAGES_TEXT, OwnPagesError } from "../src/lib/assembly/own-pages-merge";
import { assemblyInput } from "./fixtures/assembly-fixture";

const failures: string[] = [];
let passed = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}

// A 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const romanFooter = () => new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT] })] })] });

async function frontPages(): Promise<Buffer> {
  const doc = new Document({
    styles: { paragraphStyles: [{ id: "FounderCover", name: "Founder Cover", run: { bold: true, size: 28, font: "Times New Roman" }, paragraph: { alignment: AlignmentType.CENTER } }] },
    sections: [
      {
        properties: { page: { pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN } } },
        children: [
          new Paragraph({ style: "FounderCover", children: [new TextRun("DESIGN AND IMPLEMENTATION OF A TOPIC RECOMMENDER")] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "23/SCI01/093", bold: true })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data: PNG, transformation: { width: 60, height: 60 } })] }),
        ],
      },
      {
        properties: { type: SectionType.NEXT_PAGE, page: { pageNumbers: { formatType: NumberFormat.LOWER_ROMAN } } },
        footers: { default: romanFooter() },
        children: [
          new Paragraph({ heading: "Heading1", children: [new TextRun("DECLARATION")] }),
          new Paragraph({ children: [new TextRun("I declare this work is mine."), new FootnoteReferenceRun(1)] }),
          new Paragraph({ children: [new ExternalHyperlink({ link: "https://example.com/founder", children: [new TextRun("A link in the founder's pages")] })] }),
        ],
      },
    ],
    footnotes: { 1: { children: [new Paragraph("A footnote in the founder's pages.")] } },
  });
  return Packer.toBuffer(doc);
}

async function backPages(): Promise<Buffer> {
  const doc = new Document({
    numbering: { config: [{ reference: "appendix-list", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT }] }] },
    sections: [
      {
        children: [
          new Paragraph({ heading: "Heading1", children: [new TextRun("APPENDIX A")] }),
          new Paragraph({ children: [new TextRun("Source code listing.")] }),
          new Paragraph({ numbering: { reference: "appendix-list", level: 0 }, children: [new TextRun("First listed item of the appendix")] }),
          new Paragraph({ numbering: { reference: "appendix-list", level: 0 }, children: [new TextRun("Second listed item of the appendix")] }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data: PNG, transformation: { width: 80, height: 80 } })] }),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

const unesc = (s: string) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const textOf = (xml: string) => unesc([...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(""));

async function main() {
  const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
  const input = { ...assemblyInput(false), includePrelims: false };
  const { buffer: report } = await packReport(input);
  const front = await frontPages();
  const back = await backPages();

  // ── Upload checks ──
  check("a Word file with pages passes the upload check", (await checkOwnPagesFile(front)).paragraphs > 0);
  const refuse = async (buf: Buffer) => {
    try {
      await checkOwnPagesFile(buf);
      return null;
    } catch (e) {
      return e instanceof OwnPagesError ? e.message : `other: ${String(e)}`;
    }
  };
  check("a file that is not a Word document is refused", (await refuse(Buffer.from("%PDF-1.4 not a docx"))) === OWN_PAGES_TEXT.notWord);
  const blank = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph("")] }] }));
  check("a Word file with no pages is refused", (await refuse(blank)) === OWN_PAGES_TEXT.empty);

  // ── Nothing uploaded: the report unchanged ──
  const same = await mergeOwnPages(report, {});
  check("no uploaded pages: the report is returned as it was", same.buffer.equals(report));

  // ── Both uploaded ──
  const { buffer, notes } = await mergeOwnPages(report, { front, back });
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "own-pages-merged.docx"), buffer);
    writeFileSync(join(out, "own-pages-front.docx"), front);
    writeFileSync(join(out, "own-pages-back.docx"), back);
  }
  check("nothing was left behind", notes.length === 0, notes.join(" / "));
  const zip = await JSZip.loadAsync(buffer);
  const doc = await zip.file("word/document.xml")!.async("string");
  const rels = await zip.file("word/_rels/document.xml.rels")!.async("string");
  const ct = await zip.file("[Content_Types].xml")!.async("string");
  const styles = await zip.file("word/styles.xml")!.async("string");
  const body = textOf(doc);

  const iCover = body.indexOf("DESIGN AND IMPLEMENTATION OF A TOPIC RECOMMENDER");
  const iDecl = body.indexOf("I declare this work is mine.");
  const iCh1 = body.indexOf("CHAPTER ONE");
  const iRefs = body.lastIndexOf("REFERENCES");
  const iApp = body.indexOf("APPENDIX A");
  check("order: the founder's pages, then the chapters, the references, then the appendix", iCover >= 0 && iCover < iDecl && iDecl < iCh1 && iCh1 < iRefs && iRefs < iApp, [iCover, iDecl, iCh1, iRefs, iApp].join(","));
  check("the founder's text is word for word", body.includes("23/SCI01/093") && body.includes("A link in the founder's pages") && body.includes("Second listed item of the appendix"));
  check("one body, one final section", (doc.match(/<w:body>/g) ?? []).length === 1 && /<w:sectPr\b[\s\S]*?<\/w:sectPr>\s*<\/w:body>/.test(doc));

  // Sections: two of the founder's (Roman), then the report's own from 1, then the appendix.
  const sects = [...doc.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].map((m) => m[0]);
  check("the founder's sections are kept (Roman numbering)", sects.filter((s) => /w:fmt="lowerRoman"/.test(s)).length >= 2, `${sects.length} sections`);
  const firstDecimal = sects.findIndex((s) => /w:fmt="decimal"/.test(s));
  check("Chapter One still starts at page 1", firstDecimal > 0 && /w:start="1"/.test(sects[firstDecimal]), sects[firstDecimal]?.slice(0, 200));
  check("no paragraph holds two section breaks", !/<w:sectPr\b(?:(?!<\/w:pPr>)[\s\S])*<w:sectPr\b/.test(doc.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, (s) => s.replace(/<w:sectPr\b/, "<w:SECT"))) );

  // Relationships: every r:id and r:embed in the body resolves.
  const relIds = new Set([...rels.matchAll(/Id="([^"]+)"/g)].map((m) => m[1]));
  const used = [...doc.matchAll(/\br:(?:id|embed|link)="([^"]+)"/g)].map((m) => m[1]);
  check("every relationship the body uses exists", used.length > 0 && used.every((id) => relIds.has(id)), used.filter((id) => !relIds.has(id)).join(","));
  check("relationship ids are unique", relIds.size === [...rels.matchAll(/Id="/g)].length);
  check("the hyperlink kept its address", /Target="https:\/\/example\.com\/founder" TargetMode="External"/.test(rels));
  const media = Object.keys(zip.files).filter((n) => /^word\/media\//.test(n));
  check("both pictures copied (and the report's own kept)", media.filter((n) => /\/own[fb]-/.test(n)).length === 2, media.join(","));
  for (const m of rels.matchAll(/Target="([^"]+)"(?! TargetMode)/g)) {
    if (/^https?:/.test(m[1])) continue;
    check(`relationship target exists: ${m[1]}`, Boolean(zip.file(`word/${m[1]}`)));
  }
  check("png has a content type", /Extension="png"/i.test(ct));

  // The founder's footer: copied, with its own content type, and its page number field.
  const footerRel = [...rels.matchAll(/<Relationship [^>]*Type="[^"]*\/footer"[^>]*Target="([^"]+)"/g)].map((m) => m[1]).filter((t) => t.startsWith("ownf"));
  check("the founder's footer is copied", footerRel.length === 1, footerRel.join(","));
  if (footerRel[0]) {
    const f = await zip.file(`word/${footerRel[0]}`)!.async("string");
    check("its page number field is kept", /PAGE/.test(f));
    check("the footer has its content type", new RegExp(`PartName="/word/${footerRel[0]}"`).test(ct));
  }

  // Styles: the founder's own style added, the report's Heading1 not replaced, no second default.
  check("the founder's own style is added", /w:styleId="FounderCover"/.test(styles));
  check("the report keeps one Heading1", (styles.match(/w:styleId="Heading1"/g) ?? []).length === 1);
  check("still one default paragraph style", (styles.match(/<w:style\b[^>]*w:type="paragraph"[^>]*w:default="1"/g) ?? []).length === 1);

  // Lists: the appendix's list points at a numbering definition that exists.
  const numbering = (await zip.file("word/numbering.xml")?.async("string")) ?? "";
  const numIds = new Set([...numbering.matchAll(/<w:num\b[^>]*w:numId="(\d+)"/g)].map((m) => m[1]));
  const appendixPara = doc.slice(doc.indexOf("First listed item") - 800, doc.indexOf("First listed item"));
  const listId = /<w:numId w:val="(\d+)"/.exec(appendixPara.slice(appendixPara.lastIndexOf("<w:p")))?.[1];
  check("the appendix list has its own numbering", Boolean(listId) && numIds.has(listId!), `numId ${listId}`);
  check("numbering ids are unique", numIds.size === (numbering.match(/<w:num\b[^>]*w:numId=/g) ?? []).length);
  const absIds = [...numbering.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"/g)].map((m) => m[1]);
  check("abstract numbering ids are unique", new Set(absIds).size === absIds.length);

  // Footnotes: the founder's footnote copied and referenced.
  const foot = (await zip.file("word/footnotes.xml")?.async("string")) ?? "";
  const ref = /<w:footnoteReference w:id="(\d+)"/.exec(doc.slice(0, doc.indexOf("CHAPTER ONE")))?.[1];
  check("the founder's footnote is carried over", Boolean(ref) && new RegExp(`<w:footnote\\b[^>]*w:id="${ref}"[^>]*>[\\s\\S]*?A footnote in the founder`).test(foot), `ref ${ref}`);

  // Drawing ids unique (Word reports a damaged file otherwise).
  const docPr = [...doc.matchAll(/<wp:docPr\b[^>]*\sid="(\d+)"/g)].map((m) => m[1]);
  check("picture ids are unique", new Set(docPr).size === docPr.length, docPr.join(","));
  // Namespaces: every prefix the body uses is declared on the root.
  const root = /<w:document\b[^>]*>/.exec(doc)![0];
  const prefixes = new Set([...doc.matchAll(/<([a-z0-9]+):[A-Za-z]/g)].map((m) => m[1]));
  // Declared on the root, or on the element that uses it (a picture declares a: and pic: itself).
  const declared = new Set([...root.matchAll(/xmlns:([\w]+)=/g), ...doc.matchAll(/xmlns:([\w]+)=/g)].map((m) => m[1]));
  check("every namespace the body uses is declared", [...prefixes].every((p) => declared.has(p)), [...prefixes].filter((p) => !declared.has(p)).join(","));

  // ── Front only / back only ──
  const frontOnly = await mergeOwnPages(report, { front });
  const fDoc = await (await JSZip.loadAsync(frontOnly.buffer)).file("word/document.xml")!.async("string");
  check("front only: no appendix, the report's final section is last", !textOf(fDoc).includes("APPENDIX A") && textOf(fDoc).indexOf("23/SCI01/093") < textOf(fDoc).indexOf("CHAPTER ONE"));
  const backOnly = await mergeOwnPages(report, { back });
  const bDoc = await (await JSZip.loadAsync(backOnly.buffer)).file("word/document.xml")!.async("string");
  check("back only: the report first, the appendix last", textOf(bDoc).indexOf("CHAPTER ONE") < textOf(bDoc).indexOf("APPENDIX A") && !textOf(bDoc).includes("23/SCI01/093"));

  // ── Merging twice is the same (deterministic) ──
  const again = await mergeOwnPages(report, { front, back });
  const docAgain = await (await JSZip.loadAsync(again.buffer)).file("word/document.xml")!.async("string");
  check("the same files merge to the same document", docAgain === doc);

  // ── importStyles on its own ──
  const base = '<w:styles><w:style w:type="paragraph" w:default="1" w:styleId="Normal"/><w:style w:type="paragraph" w:styleId="Heading1"/></w:styles>';
  const from = '<w:styles><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Mine"><w:basedOn w:val="Parent"/></w:style><w:style w:type="paragraph" w:styleId="Parent"/><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="x"/></w:style></w:styles>';
  const { styles: merged } = importStyles(base, from, '<w:pStyle w:val="Mine"/><w:pStyle w:val="Heading1"/><w:pStyle w:val="Normal"/>');
  check("importStyles: a missing style comes with what it is based on", /w:styleId="Mine"/.test(merged) && /w:styleId="Parent"/.test(merged));
  check("importStyles: the report's own Heading1 and Normal stay", (merged.match(/w:styleId="Heading1"/g) ?? []).length === 1 && (merged.match(/w:styleId="Normal"/g) ?? []).length === 1);

  // ── EC-00010 (10 Dec 2026): WPS saves Heading 2 as id "3", in blue ──
  const wpsBase = '<w:styles><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/></w:rPr></w:style></w:styles>';
  const wpsFrom = '<w:styles><w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 2"/><w:rPr><w:color w:val="2E74B5"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="9"><w:name w:val="Founder Cover"/><w:basedOn w:val="3"/></w:style></w:styles>';
  const wps = importStyles(wpsBase, wpsFrom, '<w:pStyle w:val="3"/><w:pStyle w:val="9"/>');
  check("a style with the report's name is the report's own, not a second copy", wps.rename.get("3") === "Heading2" && (wps.styles.match(/<w:name w:val="heading 2"\/>/g) ?? []).length === 1);
  check("a style based on it follows it to the report's id", /w:styleId="9"[\s\S]*?<w:basedOn w:val="Heading2"\/>/.test(wps.styles));
  const wpsFront = await (async () => {
    const z = await JSZip.loadAsync(front);
    const st = await z.file("word/styles.xml")!.async("string");
    // A WPS-style copy of Heading 2 under id "3", in blue, and a heading that uses it.
    z.file("word/styles.xml", st.replace("</w:styles>", '<w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="2E74B5" w:themeColor="accent1"/></w:rPr></w:style></w:styles>'));
    const d = await z.file("word/document.xml")!.async("string");
    z.file("word/document.xml", d.replace("<w:body>", '<w:body><w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:rPr><w:color w:val="FF0000"/><w:highlight w:val="yellow"/></w:rPr><w:t>A blue founder heading</w:t></w:r></w:p>'));
    return z.generateAsync({ type: "nodebuffer" });
  })();
  const wpsMerged = await JSZip.loadAsync((await mergeOwnPages(report, { front: wpsFront, back })).buffer);
  const wpsStyles = await wpsMerged.file("word/styles.xml")!.async("string");
  const wpsDoc = await wpsMerged.file("word/document.xml")!.async("string");
  check("EC-00010: one style named heading 2 after the merge", (wpsStyles.match(/<w:name w:val="heading 2"\/>/gi) ?? []).length === 1);
  check("EC-00010: the founder's heading uses the report's Heading2", !/<w:pStyle w:val="3"\/>/.test(wpsDoc));
  const colours = async (z: JSZip) => {
    const all: string[] = [];
    for (const n of Object.keys(z.files)) if (/^word\/[^/]+\.xml$/.test(n)) all.push(...[...(await z.file(n)!.async("string")).matchAll(/<w:color\b[^>]*\/>/g)].map((m) => m[0]));
    return all;
  };
  const wpsColours = await colours(wpsMerged);
  check("every text colour in the merged document is black", wpsColours.length > 0 && wpsColours.every((c) => c === '<w:color w:val="000000"/>'), [...new Set(wpsColours)].join(" "));
  check("no highlighting survives", !/<w:highlight\b/.test(wpsDoc));
  const plain = await JSZip.loadAsync(report);
  check("HQ's own build is black too (finalizeDocx)", (await colours(plain)).every((c) => c === '<w:color w:val="000000"/>'));

  if (failures.length) {
    console.error(`check:own-pages — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:own-pages — all ${passed} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
