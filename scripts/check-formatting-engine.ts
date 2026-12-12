/**
 * Proves the Formatting arm's production rules (12 Dec 2026), no database, no Claude, no Word.
 * Runs with `npm run check:formatting`.
 *
 * A student's file with the usual faults (wrong font, typed headings, a typed contents page,
 * empty lines as spacing, unsorted references, a coloured table, a caption under its table) is
 * formatted and must then pass every required rule with its words proved unchanged. Then one
 * change per rule family is made to the finished file, and exactly that rule must fail: a check
 * that cannot fail proves nothing.
 * `-- --out <dir>` writes the student's file and the formatted one for a look in Word.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { formatDocument } from "../src/lib/formatting/engine/format";
import { ARM_RULE_LIST, checkDocument } from "../src/lib/formatting/engine/checks";
import { compareWords } from "../src/lib/formatting/engine/fidelity";
import { contentIssues } from "../src/lib/formatting/engine/content-issues";
import { ALWAYS_REQUIRED, NEEDS_THE_STUDENT, RULE_GROUPS, SWITCHABLE_RULES, blockingFailures, requiredRules, savedFrom } from "../src/lib/formatting/required-rules";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ─── A student's file ────────────────────────────────────────────────────────

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const run = (t: string, rPr = "") => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${rPr}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const p = (t: string, pPr = "", rPr = "") => `<w:p><w:pPr>${pPr}</w:pPr>${run(t, rPr)}</w:p>`;
const bold = (t: string, centre = false) => p(t, centre ? '<w:jc w:val="center"/>' : "", "<w:b/>");
const blank = "<w:p/>";
const breakPage = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const picture = `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1800000" cy="900000"/><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="p.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdPic"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
const cell = (t: string, shade = "") => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/>${shade}</w:tcPr>${p(t)}</w:tc>`;
const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${["Crop", "Yield", "Loss"].map((t) => cell(t, '<w:shd w:val="clear" w:fill="FFFF00"/>')).join("")}</w:tr><w:tr>${["Maize", "2.1", "0.4"].map((t) => cell(t)).join("")}</w:tr><w:tr>${["Yam", "9.7", "1.2"].map((t) => cell(t)).join("")}</w:tr></w:tbl>`;

const S1 = "The Federal Ministry of Agriculture reported that maize losses rose in Edo State between 2018 and 2022, and farmers in Iyamho stored most of their harvest at home.";
const S2 = "Storage losses were measured by Okafor et al. (2021), who weighed sacks at harvest and again after six months in forty farm households.";
const STUDENT = [
  bold("POSTHARVEST LOSS OF MAIZE IN IYAMHO", true),
  blank,
  bold("BY", true),
  bold("ADA OBI", true),
  breakPage,
  bold("DEDICATION", true),
  p("This work is dedicated to my parents."),
  breakPage,
  bold("TABLE OF CONTENTS", true),
  p("CHAPTER ONE ........................ 1"),
  p("1.1 Background to the study ........ 1"),
  p("REFERENCES ......................... 9"),
  breakPage,
  bold("CHAPTER ONE", true),
  bold("INTRODUCTION", true),
  blank,
  bold("1.1 Background to the study"),
  p(S1, '<w:ind w:firstLine="720"/><w:spacing w:before="120" w:after="200" w:line="276" w:lineRule="auto"/>'),
  blank,
  bold("1.2 Statement of the problem"),
  p(S2),
  bold("1.2.1 The Zuri Retail Survey"),
  p("The traders at Zuri Retail weighed grain weekly – this gave a steady record of loss, as Table 2.1 and Figure 2.1 show."),
  breakPage,
  bold("CHAPTER TWO", true),
  bold("LITERATURE REVIEW", true),
  bold("2.1 Storage methods"),
  p("Hermetic bags cut insect damage by more than half (Adeyemi, 2019), while open cribs lost a third of the grain in one rainy season."),
  table,
  p("Table 2.1 Yield and loss by crop"),
  p("The yield of yam was higher than that of maize in both seasons of the trial."),
  picture,
  p("Figure 2.1: A household crib in Iyamho (Author, 2026)"),
  p("The crib in Figure 2.1 stands on raised posts that keep rats away from the grain."),
  breakPage,
  bold("REFERENCES", true),
  p("Okafor, C., Musa, B., & Bello, T. (2021). Weighing postharvest loss on smallholder farms. Journal of Stored Products, 14(2), 11-24."),
  p("Adeyemi, F. (2019). Hermetic storage of maize in southern Nigeria. Crop Science Review, 8(1), 3-19."),
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1800" w:bottom="1000" w:left="1800" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
].join("");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function student(body = STUDENT): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdPic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p.png"/></Relationships>');
  zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  zip.file("word/media/p.png", PNG);
  return zip.generateAsync({ type: "nodebuffer" });
}

/** The finished file with its main part changed the way a slip in Word would change it. */
async function altered(bytes: Buffer, change: (xml: string) => string, part = "word/document.xml"): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file(part)!.async("string");
  const next = change(xml);
  if (next === xml) throw new Error("the mutation changed nothing");
  zip.file(part, next);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function main() {
  const original = await student();
  const { buffer, done } = await formatDocument(original);
  const out = process.argv.indexOf("--out");
  if (out > 0 && process.argv[out + 1]) {
    writeFileSync(join(process.argv[out + 1], "student.docx"), original);
    writeFileSync(join(process.argv[out + 1], "formatted.docx"), buffer);
  }
  const fidelity = await compareWords(original, buffer);
  const good = await checkDocument(buffer, { fidelity });
  const failing = (r: typeof good) => r.checks.filter((c) => c.status === "FAIL").map((c) => c.id);
  const xml = await (await JSZip.loadAsync(buffer)).file("word/document.xml")!.async("string");

  check("the student's words are proved unchanged", fidelity.ok && fidelity.words > 150, fidelity);
  check("the formatted file passes every rule", failing(good).length === 0, good.checks.filter((c) => c.status === "FAIL").map((c) => [c.id, c.issues.slice(0, 2)]));
  const before = await checkDocument(original);
  for (const id of ["F1", "F3", "S1", "MG1", "H1", "TOC3", "R2", "T3", "T4", "P1"]) check(`${id} fails on the student's own file`, failing(before).includes(id), failing(before));
  check("what was done is told", done.length >= 5, done);
  check("a name in a sub-heading keeps its capitals", /Zuri Retail/.test(xml) && /1\.2\.1 The Zuri Retail survey/.test(xml.replace(/<[^>]+>/g, "")), xml.replace(/<[^>]+>/g, "").match(/1\.2\.1[^.]{0,30}/g));
  check("the picture is kept", (xml.match(/<a:blip /g) ?? []).length === 1);
  check("the chapter word and its title do not run together", /CHAPTER ONE /.test(xml));
  const again = await formatDocument(buffer);
  check("formatting a formatted file changes no word", (await compareWords(original, again.buffer)).ok);
  check("formatting a formatted file still passes", failing(await checkDocument(again.buffer, { fidelity })).length === 0, failing(await checkDocument(again.buffer, { fidelity })));

  // ─── The word check must be able to fail ───────────────────────────────────
  const words = async (name: string, change: (x: string) => string, want: (f: Awaited<ReturnType<typeof compareWords>>) => boolean) => {
    const f = await compareWords(original, await altered(buffer, change));
    check(`words: ${name}`, !f.ok && want(f), f);
  };
  await words("one word changed", (x) => x.replace("steady record", "reliable record"), (f) => f.missing.some((m) => m.includes("steady")) && f.added.some((a) => a.includes("reliable")));
  await words("a number changed in a table", (x) => x.replace(">9.7<", ">9.9<"), (f) => f.missing.length > 0);
  await words("a sentence deleted", (x) => x.replace(/The yield of yam was higher[^<]*/, ""), (f) => f.missing.some((m) => m.includes("yam")));
  await words("a word added", (x) => x.replace("open cribs", "traditional open cribs"), (f) => f.added.some((a) => a.includes("traditional")) && f.missing.length === 0);
  await words("the picture deleted", (x) => x.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/, ""), (f) => f.lost.some((l) => l.includes("picture")));
  await words("a year changed in a citation", (x) => x.replace("Adeyemi, 2019", "Adeyemi, 2020"), (f) => f.missing.length > 0);
  const split = await altered(buffer, (x) => x.replace("between 2018", 'between</w:t></w:r><w:r><w:t xml:space="preserve"> 2018'));
  check("words: Word splitting a run is no change", (await compareWords(original, split)).ok);

  // ─── Each rule must be able to fail ────────────────────────────────────────
  const breaks = async (id: string, name: string, change: (x: string) => string, also: string[] = [], part?: string) => {
    const got = failing(await checkDocument(await altered(buffer, change, part), { fidelity }));
    check(`${id}: ${name}`, got.includes(id) && got.every((g) => g === id || also.includes(g)), got);
  };
  const inPara = (text: string, rPr: string) => (x: string) => {
    const at = x.indexOf(text);
    const r = x.lastIndexOf("<w:r>", at);
    const r2 = x.lastIndexOf("<w:r ", at);
    const from = Math.max(r, r2);
    const open = x.indexOf(">", from) + 1;
    return /^<w:rPr>/.test(x.slice(open)) ? `${x.slice(0, open + 7)}${rPr}${x.slice(open + 7)}` : `${x.slice(0, open)}<w:rPr>${rPr}</w:rPr>${x.slice(open)}`;
  };
  const paraStart = (x: string, text: string) => Math.max(x.lastIndexOf("<w:p>", x.indexOf(text)), x.lastIndexOf("<w:p ", x.indexOf(text)));
  const withPPr = (text: string, pPr: string) => (x: string) => {
    const s = paraStart(x, text);
    const open = x.indexOf(">", s) + 1;
    const rest = x.slice(open);
    return /^<w:pPr>/.test(rest) ? `${x.slice(0, open)}<w:pPr>${pPr}${rest.slice(7)}` : `${x.slice(0, open)}<w:pPr>${pPr}</w:pPr>${rest}`;
  };
  const BODY = "The Federal Ministry";
  await breaks("F1", "another font in a paragraph", inPara(BODY, '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>'));
  await breaks("F2", "body text at 11pt", inPara(BODY, '<w:sz w:val="22"/>'));
  await breaks("F5", "coloured text", inPara(BODY, '<w:color w:val="FF0000"/>'));
  await breaks("S1", "single spacing", withPPr(BODY, '<w:spacing w:line="240" w:lineRule="auto"/>'), ["S5"]);
  await breaks("S5", "space after a paragraph", withPPr(BODY, '<w:spacing w:after="200" w:line="480" w:lineRule="auto"/>'));
  await breaks("AL1", "a paragraph not justified", withPPr(BODY, '<w:jc w:val="left"/>'));
  await breaks("P1", "a first-line indent", withPPr(BODY, '<w:ind w:firstLine="720"/>'));
  await breaks("P2", "a dash between two parts", (x) => x.replace("harvest at home", "harvest – mostly at home"));
  await breaks("P4", "et al. not italic", (x) => x.replace(/Storage losses were measured[\s\S]*?<\/w:p>/, "Storage losses were measured by Okafor et al. (2021).</w:t></w:r></w:p>"));
  await breaks("P5", "highlighted text", inPara(BODY, '<w:highlight w:val="yellow"/>'));
  await breaks("MG3", "a wide margin", (x) => x.replace(/w:left="1440"/g, 'w:left="2160"'));
  await breaks("AL3", "a section heading in the wrong case", (x) => x.replace(/Background to the Study(?=<\/w:t>)/g, "BACKGROUND TO THE STUDY"));
  await breaks("N1", "a section out of order", (x) => x.replace(/1\.2(?= Statement)/g, "1.4"), ["N1"]);
  await breaks("H2", "a heading typed as a paragraph", (x) => {
    const at = x.lastIndexOf("1.1 Background");
    const from = Math.max(x.lastIndexOf("<w:p>", at), x.lastIndexOf("<w:p ", at));
    return x.slice(0, from) + x.slice(from).replace(/<w:pStyle w:val="Heading2"\/>/, '<w:spacing w:line="480" w:lineRule="auto"/>');
  }, ["F4", "AL3"]);
  await breaks("T3", "vertical lines in a table", (x) => x.replace(/<w:insideV w:val="(?:none|nil)"/, '<w:insideV w:val="single"'));
  await breaks("T1", "a row that may break across pages", (x) => x.replace(/<w:cantSplit[^>]*\/>/, ""));
  await breaks("N2", "a caption number out of order", (x) => x.replace(/Table 2\.1(?=: Yield)/g, "Table 2.4"), ["C1", "C2"]);
  await breaks("C1", "a table that is not there", (x) => x.replace("keep rats away", "keep rats away, as Table 2.7 shows"));
  await breaks("R2", "references out of order", (x) => x.replace("Adeyemi, F. (2019)", "Zubair, F. (2019)"));
  await breaks("R3", "no hanging indent", withPPr("Adeyemi, F. (2019)", '<w:ind w:left="0" w:hanging="0"/>'));
  await breaks("TOC5", "dotted lines in the contents", (x) => {
    const s = x.indexOf("Dedication") > 0 ? x.indexOf("Dedication") : x.indexOf("DEDICATION", x.indexOf("TOC "));
    const at = x.indexOf("</w:t>", s);
    return `${x.slice(0, at)}......${x.slice(at)}`;
  }, ["LT3", "LF3"]);
  await breaks("PN1", "preliminary pages numbered 1, 2, 3", (x) => x.replace(/w:fmt="lowerRoman"/g, 'w:fmt="decimal"'));

  // ─── The founder's list ────────────────────────────────────────────────────
  const ids = ARM_RULE_LIST.map((r) => r.id);
  check("no rule is listed twice", new Set(ids).size === ids.length);
  check("every result is a listed rule, and every listed rule has a result", good.checks.length === ids.length && good.checks.every((c) => ids.includes(c.id)));
  for (const r of SWITCHABLE_RULES) check(`${r.id} is in exactly one settings group`, RULE_GROUPS.filter(([, re]) => re.test(r.id)).length === 1);
  check("the student's-words rules are all real rules", [...NEEDS_THE_STUDENT, ...ALWAYS_REQUIRED].every((id) => ids.includes(id)));
  const all = requiredRules(null);
  check("nothing saved: everything switchable is required", all.size === SWITCHABLE_RULES.length + ALWAYS_REQUIRED.size);
  check("a broken setting requires everything", requiredRules("{oops").size === all.size);
  const less = new Set([...all].filter((id) => id !== "F1"));
  check("a rule switched off is not required", !requiredRules(savedFrom(less)).has("F1") && requiredRules(savedFrom(less)).size === all.size - 1);
  check("the promise cannot be switched off", requiredRules('["W1"]').has("W1"));
  const fail = (id: string) => ({ id, title: id, status: "FAIL" });
  check("a failure the client must settle never blocks", blockingFailures([fail("FG1"), fail("R6")], all).length === 0);
  check("a required failure blocks", blockingFailures([fail("F1")], all).length === 1);
  check("a rule let through does not block", blockingFailures([fail("F1")], all, new Set(["F1"])).length === 0);
  check("changed words always block", blockingFailures([fail("W1")], requiredRules(JSON.stringify(ids))).length === 1);

  // ─── The client's free list ────────────────────────────────────────────────
  const faulty = await student(
    STUDENT.replace("(Adeyemi, 2019), while", "(Adeyemi, 2019; Ibrahim, 2020; Okafor, 2021), while").replace("as Table 2.1 and Figure 2.1 show", "as Table 2.9 shows, see [INSERT SOURCE]"),
  );
  const f2 = await formatDocument(faulty);
  const c2 = await checkDocument(f2.buffer, { fidelity: await compareWords(faulty, f2.buffer) });
  check("faults in the writing never stop the order", blockingFailures(c2.checks, all).length === 0, blockingFailures(c2.checks, all).map((c) => c.id));
  const issues = contentIssues(c2.structure, c2.checks);
  check("the list names the table that is missing", issues.some((i) => i.id === "mentions" && i.examples.some((e) => e.includes("2.9"))), issues);
  const said = JSON.stringify(issues.map((i) => [i.title, i.note])).toLowerCase();
  for (const banned of ["ai", "claude", "automat", "algorithm", "software"]) check(`the client's list never says "${banned}"`, !new RegExp(`\\b${banned}`).test(said));

  if (failures.length) {
    console.error(`check:formatting (production) — ${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:formatting (production) — all ${passed} checks passed`);
}

void main();
