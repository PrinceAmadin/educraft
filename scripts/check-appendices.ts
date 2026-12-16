/**
 * The appendix writer (10 Dec 2026): what each report gets by department and mode, how files are
 * carried, the appendix text format, the checks on what Claude writes (never evidence, every figure
 * traced to the chapters), the prompts, program code at a data pause, and two whole reports built with
 * appendices and read back from their XML: APPENDIX A, B… after the references in the Appendix Heading
 * style, the LIST OF APPENDICES (LA1-LA3) and the Table of Contents filled before Word opens them.
 *
 *   npm run check:appendices                  (no DB, no Claude)
 *   npm run check:appendices -- --out <dir>   also writes the report to open in Word
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { packReport, reportAppendices, type AssemblyInput } from "../src/lib/assembly/assemble";
import { readDocxParts, runFormattingChecks } from "../src/lib/quality/formatting-checks";
import { acceptAttribute, contentTypeFor, magicMatches } from "../src/lib/files/policy";
import { dataFileKind, extractDataText } from "../src/lib/files/extract-text";
import { APPENDIX_HEADING_STYLE } from "../src/lib/assembly/styles";
import {
  APPENDIX_KINDS,
  APPENDIX_STYLE,
  NEVER_WRITTEN,
  WRITTEN_KINDS,
  appendixHeading,
  appendixLetter,
  buildProjectFiles,
  carriedShape,
  checkWritten,
  codeBlock,
  figuresIn,
  fitPicture,
  imageSize,
  letterAppendices,
  paragraphsFromText,
  parseAppendixMarkup,
  pictureLabel,
  picturesTitle,
  tablesFromExtractedText,
  titleFromFileName,
  untracedFigures,
  writtenKindsFor,
  type AppendixDoc,
  type WrittenKind,
} from "../src/lib/appendices/rules";
import { WRITTEN_APPENDIX_BRIEFS, appendixSystemPrompt, appendixUserPrompt } from "../src/lib/appendices/prompts";
import { assemblyInput } from "./fixtures/assembly-fixture";
import { QUESTIONNAIRE_FIXTURE } from "./fixtures/questionnaire-fixture";

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}
const eq = (label: string, got: unknown, want: unknown) => check(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ─── Letters and order ───────────────────────────────────────────────────────

eq("letters: A, Z, AA, AZ, BA", [0, 25, 26, 51, 52].map(appendixLetter), ["A", "Z", "AA", "AZ", "BA"]);
eq("heading: one line, upper case", appendixHeading("B", "Interview  guide"), "APPENDIX B: INTERVIEW GUIDE");
eq("the style the List of Appendices reads is the style the assembler writes", APPENDIX_STYLE, APPENDIX_HEADING_STYLE);
{
  const doc = (kind: AppendixDoc["kind"], key: string = kind): AppendixDoc => ({ key, kind, title: kind, blocks: [] });
  const lettered = letterAppendices([doc("USER_MANUAL"), doc("SOURCE_CODE"), doc("RAW_DATA", "RAW_DATA:2"), doc("QUESTIONNAIRE"), doc("RAW_DATA", "RAW_DATA:1"), doc("QUESTIONNAIRE_CONSENT")]);
  eq(
    "order: instruments, data (as given), code, manual",
    lettered.map((a) => `${a.letter}:${a.key}`),
    ["A:QUESTIONNAIRE_CONSENT", "B:QUESTIONNAIRE", "C:RAW_DATA:2", "D:RAW_DATA:1", "E:SOURCE_CODE", "F:USER_MANUAL"],
  );
}
check("never written: evidence kinds are not writable", WRITTEN_KINDS.every((k) => !NEVER_WRITTEN.has(k)));
check("every kind is either carried or writable", APPENDIX_KINDS.every((k) => NEVER_WRITTEN.has(k) || (WRITTEN_KINDS as readonly string[]).includes(k)));

// ─── What each report gets (founder's decisions 1 and 2) ──────────────────────

const none = { chapter3: "", chapter4: "" };
const kinds = (section: Parameters<typeof writtenKindsFor>[0]["section"], mode: number, signals = none, clientSentCode = false) => writtenKindsFor({ section, mode, clientSentCode, signals });
eq("Mode 1 thematic: none", kinds("HUMANITIES", 1), []);
eq("doctrinal law: none, whatever the mode", kinds("LAW_DOCTRINAL", 6), []);
eq("no approved mode: none", writtenKindsFor({ section: "BUSINESS", mode: null, clientSentCode: false, signals: none }), []);
eq("Mode 2 survey, plain: none (the questionnaire is carried)", kinds("BUSINESS", 2), []);
eq("Mode 2 with Yamane in Chapter 3: sample calculations", kinds("EDUCATION", 2, { chapter3: "The sample size was determined using Taro Yamane's formula.", chapter4: "" }), ["SAMPLE_CALCULATIONS"]);
eq(
  "Mode 2 with a semi-structured interview strand: the interview guide",
  kinds("NURSING", 2, { chapter3: "Key informant interviews were held with ward managers using a semi-structured interview guide.", chapter4: "" }),
  ["INTERVIEW_GUIDE"],
);
eq("Mode 6 qualitative: consent letter and interview guide", kinds("BUSINESS", 6), ["CONSENT_LETTER", "INTERVIEW_GUIDE"]);
// Founder, 15 Dec 2026 (EC-00032): a build project's appendices are what the client built, carried
// from the pauses. No code, manual or test-case list is written for it, sent code or not.
eq(
  "Mode 3 computing, no code sent, tested: nothing is written",
  kinds("COMPUTER_SCIENCE", 3, { chapter3: "", chapter4: "Each module was tested; the test cases are summarised below." }),
  [],
);
eq("Mode 3 computing, the client sent code: nothing is written", kinds("COMPUTER_SCIENCE", 3, none, true), []);
eq("Mode 3 engineering: sample calculations only", kinds("ENGINEERING", 3), ["SAMPLE_CALCULATIONS"]);
{
  const f = (fileName: string, afterChapter: number | null) => ({ fileName, pause: afterChapter === null ? null : { afterChapter } });
  const files = [f("01-old-predict.png", 3), f("Tools and modules.docx", 3), f("main.py", 3), f("v-predict.png", 4), f("results.csv", 4), f("t-all.png", 4)];
  const built = buildProjectFiles(files, 3);
  eq("Mode 3: only the latest pause's screenshots, no Word notes, code and tables kept", built.files.map((x) => x.fileName), ["main.py", "v-predict.png", "results.csv", "t-all.png"]);
  eq("Mode 3: what is left out is named", built.dropped, ["01-old-predict.png", "Tools and modules.docx"]);
  eq("other modes carry every file", buildProjectFiles(files, 2).files.length, files.length);
}
eq("Mode 4 laboratory: sample calculations", kinds("MEDICAL_SCIENCE", 4), ["SAMPLE_CALCULATIONS"]);
eq("Mode 5 secondary data: variable definitions", kinds("ECONOMICS", 5), ["VARIABLE_DEFINITIONS"]);

// ─── Carried files ─────────────────────────────────────────────────────────────

eq(
  "shapes: tables, text, pictures, code; a PDF is left out",
  ["a.csv", "b.XLSX", "c.docx", "d.png", "e.jpeg", "main.py", "sketch.ino", "q.sql", "report.pdf", "old.doc"].map(carriedShape),
  ["TABLE", "TABLE", "TEXT", "PICTURE", "PICTURE", "CODE", "CODE", "CODE", "SKIP", "SKIP"],
);
eq("title from a file name", titleFromFileName("survey_responses-final.xlsx"), "Survey responses final");
eq("pictures: screenshots for a computing build, plates for a lab", [picturesTitle("COMPUTER_SCIENCE", 3), picturesTitle("ENGINEERING", 3), picturesTitle("AGRICULTURE", 4), picturesTitle("BUSINESS", 2)], [
  "System screenshots",
  "Photographs of the prototype",
  "Plates",
  "Pictures",
]);
{
  const t = tablesFromExtractedText('S/N,Name,"Comment, long",Score\n1,Ada,"said ""yes""",4\n2,Bayo,no,5\n', "Survey responses");
  eq("CSV: one table, quotes and commas inside quotes", t.map((x) => [x.caption, x.header, x.rows]), [["Survey responses", ["S/N", "Name", "Comment, long", "Score"], [["1", "Ada", 'said "yes"', "4"], ["2", "Bayo", "no", "5"]]]]);
  const sheets = tablesFromExtractedText('Sheet "Raw" (3 rows):\nA,B\n1,2\n3,4\n\nSheet "Coded" (2 rows):\nX,Y\n5,6\n[… 4 more rows not included]', "Data");
  eq("xlsx text: one table per sheet, named", sheets.map((x) => x.caption), ["Data (Raw)", "Data (Coded)"]);
  const wide = tablesFromExtractedText([Array.from({ length: 23 }, (_, i) => `C${i}`).join(","), Array.from({ length: 23 }, (_, i) => String(i)).join(",")].join("\n"), "Wide");
  eq("a 23-column sheet: three parts, each repeating the first column", wide.map((x) => [x.caption, x.header[0], x.header.length]), [
    ["Wide, part 1 of 3", "C0", 10],
    ["Wide, part 2 of 3", "C0", 10],
    ["Wide, part 3 of 3", "C0", 5],
  ]);
  const tall = tablesFromExtractedText(["N", ...Array.from({ length: 450 }, (_, i) => String(i))].join("\n"), "Tall");
  eq("450 rows: the first 300, said in the caption", [tall[0].rows.length, tall[0].caption], [300, "Tall (first 300 of 450 rows)"]);
  eq("Word text: one paragraph per line", paragraphsFromText("Interviewer: Good morning.\n\nParticipant 1: Good morning.\n[… 30 more characters not included]").length, 2);
  const code = codeBlock("app.py", "def a():\n\treturn 1   \n\n\n");
  eq("code: tabs to spaces, trailing blanks dropped", code.lines, ["def a():", "    return 1"]);
  check("code: a 2,000-line file is cut and says so", codeBlock("big.js", Array(2000).fill("x();").join("\n")).lines.at(-1)!.includes("500 more lines"));
}
{
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  eq("PNG size", imageSize(png), { type: "png", width: 1, height: 1 });
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0]);
  eq("JPEG size (from the SOF0 frame, past an APP0 segment)", imageSize(jpg), { type: "jpg", width: 640, height: 480 });
  eq("not a picture", imageSize(new Uint8Array([1, 2, 3])), null);
  eq("a wide screenshot is fitted to the text width", fitPicture(1920, 1080), { width: 576, height: 324 });
  eq("a tall photo is fitted to 8 inches", fitPicture(1000, 4000), { width: 192, height: 768 });
  eq("a small picture keeps its size", fitPicture(300, 200), { width: 300, height: 200 });
}

// ─── The appendix text format ──────────────────────────────────────────────────

{
  const blocks = parseAppendixMarkup(
    [
      "An opening paragraph that runs",
      "over two lines.",
      "",
      "## Section A: Background",
      "1. How long have you worked here?",
      "- Probe: which unit?",
      "",
      "Table: Test cases for the login module",
      "| Test ID | Expected result |",
      "| --- | --- |",
      "| TC-01 | The dashboard opens |",
      "",
      "```python app/main.py",
      "def main():",
      "\tprint('x')",
      "```",
      "Closing words.",
    ].join("\n"),
  );
  eq("format: every block kind, in order", blocks.map((b) => b.t), ["p", "sub", "item", "item", "table", "code", "p"]);
  eq("format: paragraph lines joined", (blocks[0] as { text: string }).text, "An opening paragraph that runs over two lines.");
  eq("format: numbered item keeps its number", [(blocks[2] as { marker: string }).marker, (blocks[3] as { marker: string }).marker], ["1.", "•"]);
  const table = blocks[4] as Extract<(typeof blocks)[number], { t: "table" }>;
  eq("format: table caption, header, separator row dropped", [table.caption, table.header, table.rows], ["Test cases for the login module", ["Test ID", "Expected result"], [["TC-01", "The dashboard opens"]]]);
  const code = blocks[5] as Extract<(typeof blocks)[number], { t: "code" }>;
  eq("format: code fence with language and file name", [code.fileName, code.lines], ["app/main.py", ["def main():", "    print('x')"]]);
  eq("format: an unclosed fence takes the rest and ends", parseAppendixMarkup("```js\nlet a = 1;").map((b) => b.t), ["code"]);
  eq("format: empty text, no blocks", parseAppendixMarkup("  \n\n "), []);
}

// ─── Checking what Claude wrote ───────────────────────────────────────────────

const CHAPTERS = "The sample size of 400 was obtained from a population of 2,500 at e = 0.05. The mean score was 3.42 and R² = 0.618.";
eq("figures: decimals and numbers above 20; step numbers are not", figuresIn("Step 3: n = 2,500 / (1 + 2500(0.05)²) = 345.32, item 12"), ["2500", "0.05", "345.32"]);
eq("traced: 2,500 and 2500 are the same figure, 0.050 is 0.05", untracedFigures("N = 2500, e = 0.050, n = 400", CHAPTERS), []);
eq("traced: a working figure not in the chapters is named", untracedFigures("1 + 2500 x 0.0025 = 7.25, so n = 344.83", CHAPTERS), ["0.0025", "7.25", "344.83"]);
eq("traced: code listings are not traced", untracedFigures("```js\nconst port = 8080;\n```", CHAPTERS), []);
{
  const long = (s: string) => `${s} ${"The guide follows the objectives of the study as Chapter Three describes them. ".repeat(10)}`;
  check("check: empty is refused", !checkWritten("USER_MANUAL", "", CHAPTERS).ok);
  check("check: under 80 words is refused", !checkWritten("USER_MANUAL", "Install it and run it.", CHAPTERS).ok);
  check("check: test cases need a table", !checkWritten("TEST_CASES", long("No table here."), CHAPTERS).ok);
  check("check: an interview guide needs five questions", !checkWritten("INTERVIEW_GUIDE", long("1. What is your role?\n2. How long?"), CHAPTERS).ok);
  const guide = long(["1. What is your role?", "2. How long have you served?", "3. What changed?", "4. What helped?", "5. What should change?"].join("\n"));
  check("check: a guide with five questions passes", checkWritten("INTERVIEW_GUIDE", guide, CHAPTERS).ok, JSON.stringify(checkWritten("INTERVIEW_GUIDE", guide, CHAPTERS).problems));
  check("check: a participant's words are refused (evidence)", !checkWritten("INTERVIEW_GUIDE", `${guide}\nParticipant 3 said the ward was short-staffed.`, CHAPTERS).ok);
  check("check: an approval number is refused (evidence)", !checkWritten("CONSENT_LETTER", long("Approval number: UCH/ERC/2026/114."), CHAPTERS).ok);
  check("check: emoji are refused", !checkWritten("USER_MANUAL", long("Click Save ✅."), CHAPTERS).ok);
  check("check: source code needs a listing", !checkWritten("SOURCE_CODE", "This is the code.", CHAPTERS).ok);
  check("check: a source code listing passes", checkWritten("SOURCE_CODE", "The main module.\n```python main.py\nimport os\n\ndef main():\n    print(os.getcwd())\n\nmain()\n```", CHAPTERS).ok);
  const calc = checkWritten("SAMPLE_CALCULATIONS", long("n = N / (1 + N e²) = 2,500 / (1 + 2,500 x 0.0025) = 400"), CHAPTERS);
  eq("check: sample calculations pass but name the working figure not in the chapters", [calc.ok, calc.untraced], [true, ["0.0025"]]);
  eq("check: a user manual is not traced", checkWritten("USER_MANUAL", long("Requires 8 GB of RAM and 500 MB of disk."), CHAPTERS).untraced, []);
}

// ─── The prompts ──────────────────────────────────────────────────────────────

{
  const ctx = {
    title: "Design of a Hostel Allocation System",
    department: "Computer Science",
    university: "University of Ibadan",
    student: "Adeyemi Tola",
    section: "COMPUTER_SCIENCE" as const,
    mode: 3,
    aim: "To design a hostel allocation system.",
    objectives: ["To design the database", "To build the allocation module"],
    chapters: [1, 2, 3, 4, 5].map((n) => ({ number: n, text: `CHAPTER-${n}-TEXT` })),
  };
  const system = appendixSystemPrompt(ctx);
  check("prompt: carries the title, mode and objectives", system.includes(ctx.title) && system.includes("Mode 3 (Implementation / Build)") && system.includes("2. To build the allocation module"));
  check("prompt: carries Chapters 1, 3, 4, 5 and leaves out the literature review", ["CHAPTER-1-TEXT", "CHAPTER-3-TEXT", "CHAPTER-4-TEXT", "CHAPTER-5-TEXT"].every((t) => system.includes(t)) && !system.includes("CHAPTER-2-TEXT"));
  check("prompt: forbids inventing and lettering", /Never add a finding/.test(system) && /Do not write "Appendix A"/.test(system));
  check("prompt: teaches the text format", system.includes("Table: Test cases") && system.includes("```python app.py"));
  for (const k of WRITTEN_KINDS) {
    const user = appendixUserPrompt(k, null);
    check(`prompt: ${k} has a brief and asks for the tool`, user.includes(WRITTEN_APPENDIX_BRIEFS[k].brief) && user.includes("record_appendix") && WRITTEN_APPENDIX_BRIEFS[k].summary.length > 20);
  }
  check("prompt: a retry lists what was refused", appendixUserPrompt("TEST_CASES", ["It needs a table."]).includes("- It needs a table."));
  check("prompt: no brief asks for evidence", (Object.values(WRITTEN_APPENDIX_BRIEFS) as { brief: string }[]).every((b) => !/transcript|quote what|participants said/i.test(b.brief)));
}

// ─── Program code at a data pause ──────────────────────────────────────────────

{
  const enc = (s: string) => new TextEncoder().encode(s);
  eq("policy: code is taken at a data pause, as plain text", ["main.py", "App.java", "sketch.ino", "index.php"].map((f) => contentTypeFor("data", f)), ["text/plain", "text/plain", "text/plain", "text/plain"]);
  eq("policy: never HTML or SVG", ["index.html", "logo.svg", "run.exe", "a.sh"].map((f) => contentTypeFor("data", f)), [null, null, null, null]);
  eq("policy: deliverables are unchanged", contentTypeFor("deliverable", "main.py"), null);
  check("policy: the file picker offers .py", acceptAttribute("data").split(",").includes(".py"));
  check("magic: Python text passes", magicMatches("main.py", enc("import os\n")));
  check("magic: PHP may open with <?php", magicMatches("index.php", enc("<?php echo 1; ?>")));
  check("magic: an HTML page renamed .js is refused", !magicMatches("app.js", enc("<!doctype html><script>")));
  check("magic: binary renamed .py is refused", !magicMatches("main.py", new Uint8Array([0x4d, 0x5a, 0x00, 0x01])));
  eq("chapters read code as text", dataFileKind("main.py"), "text");
}

// ─── Whole reports, read back ─────────────────────────────────────────────────

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const APPENDICES: AppendixDoc[] = [
  { key: "USER_MANUAL", kind: "USER_MANUAL", title: "User manual", blocks: parseAppendixMarkup("## System requirements\n- 4 GB of RAM\n\n## Installation\n1. Install XAMPP.\n2. Import the database.") },
  { key: "SOURCE_CODE", kind: "SOURCE_CODE", title: "Source code", blocks: [codeBlock("index.php", "<?php\n  require 'db.php';\n  echo 'ok';\n")], needsReview: true },
  { key: "RAW_DATA:f1", kind: "RAW_DATA", title: "Raw data: Responses", blocks: tablesFromExtractedText("S/N,Q1,Q2\n1,4,5\n2,3,4", "Responses") },
  { key: "PICTURES", kind: "PICTURES", title: "System screenshots", blocks: [{ t: "image", caption: "Login page", data: PNG, type: "png", width: 200, height: 150 }] },
];

async function build(over: Partial<AssemblyInput>) {
  const input: AssemblyInput = { ...assemblyInput(false), ...over };
  const { buffer, report } = await packReport(input);
  const parts = await readDocxParts(buffer);
  const checks = runFormattingChecks(parts, { input, report, profile: report.profile });
  return { input, buffer, parts, checks, status: (id: string) => checks.find((c) => c.id === id)?.status, fails: checks.filter((c) => c.status === "FAIL").map((c) => c.id) };
}

async function main() {
  const plain = await build({});
  const withA = await build({ appendices: APPENDICES, annexures: QUESTIONNAIRE_FIXTURE });
  const doc = withA.parts.document;
  const styles = withA.parts.styles;

  // Lettering and placement
  const lettered = reportAppendices(withA.input);
  eq(
    "report: lettered in reading order, the questionnaire first",
    lettered.map((a) => appendixHeading(a.letter, a.title)),
    ["APPENDIX A: INFORMED CONSENT", "APPENDIX B: QUESTIONNAIRE", "APPENDIX C: RAW DATA: RESPONSES", "APPENDIX D: SYSTEM SCREENSHOTS", "APPENDIX E: SOURCE CODE", "APPENDIX F: USER MANUAL"],
  );
  const headings = [...doc.matchAll(/<w:p>(?:(?!<\/w:p>)[\s\S])*?<w:pStyle w:val="AppendixHeading"\/>(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/g)].map((m) => m[0]);
  eq("report: six headings in the Appendix Heading style", headings.length, 6);
  check("report: each appendix starts on a new page", headings.every((h) => h.includes("<w:pageBreakBefore/>")));
  check("report: the appendices come after the references", doc.lastIndexOf("APPENDIX A: INFORMED CONSENT") > doc.lastIndexOf(">REFERENCES<"));
  check("report: the questionnaire's own tables are in Appendix B", doc.indexOf("APPENDIX B: QUESTIONNAIRE") < doc.lastIndexOf("<w:tbl>"));
  check("report: tables numbered by letter (Table C.1)", doc.includes("Table C.1: Responses"));
  check("report: pictures numbered by letter", doc.includes(`${pictureLabel(withA.input.mode)} D.1: Login page`), String(withA.input.mode));
  eq("report: a screenshot is a Figure in a build report, a Plate elsewhere", [pictureLabel(3), pictureLabel(4), pictureLabel(2)], ["Figure", "Plate", "Plate"]);
  check("report: the code is in the report, line by line", doc.includes("require &apos;db.php&apos;;") || doc.includes("require 'db.php';"));
  check("report: the manual's sub-headings and numbered steps", doc.includes(">System requirements<") && doc.includes("1. Install XAMPP."));
  check("report: appendix captions are not in the List of Tables or Figures", !/<w:pStyle w:val="TableCaption"\/>(?:(?!<\/w:p>)[\s\S])*Table C\.1/.test(doc) && !/<w:pStyle w:val="FigureCaption"\/>(?:(?!<\/w:p>)[\s\S])*Figure D\.1/.test(doc));

  // Styles
  const style = /<w:style w:type="paragraph" w:styleId="AppendixHeading"[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? "";
  check("styles: Appendix Heading is based on Heading 1, outline level 1, bold, centred", /<w:basedOn w:val="Heading1"\/>/.test(style) && /<w:outlineLvl w:val="0"\/>/.test(style) && /<w:b\/>/.test(style) && /<w:jc w:val="center"\/>/.test(style), style.slice(0, 400));
  check("styles: a report without appendices carries no Appendix Heading style", !plain.parts.styles.includes("AppendixHeading"));
  check("styles: a report without appendices has no List of Appendices", !plain.parts.document.includes("LIST OF APPENDICES"));

  // The List of Appendices and the Table of Contents, filled before Word opens the file
  const list = /<w:instrText[^>]*>\s*TOC[^<]*\\t &quot;Appendix Heading,1&quot;[^<]*<\/w:instrText>|<w:instrText[^>]*>\s*TOC[^<]*\\t "Appendix Heading,1"[^<]*<\/w:instrText>/.exec(doc);
  check("LIST OF APPENDICES: a TOC field over the Appendix Heading style", Boolean(list), (/<w:instrText[^>]*>[^<]*Appendix[^<]*</.exec(doc) ?? [""])[0]);
  const listAt = doc.indexOf(">LIST OF APPENDICES<");
  check("LIST OF APPENDICES: in the preliminary pages, after the List of Figures if any, before Chapter One", listAt > 0 && listAt < doc.indexOf("CHAPTER ONE"));
  const listBlock = doc.slice(listAt, doc.indexOf("fldCharType=\"end\"", listAt));
  eq("LIST OF APPENDICES: filled with all six, at the TOC1 level", (listBlock.match(/<w:pStyle w:val="TOC1"\/><\/w:pPr>(?:<w:r>(?:(?!<w:t)[\s\S])*?separate"\/><\/w:r>)?<w:r><w:t xml:space="preserve">APPENDIX [A-F]: /g) ?? []).length, 6);
  const contentsAt = doc.indexOf(">TABLE OF CONTENTS<");
  const contentsBlock = doc.slice(contentsAt, doc.indexOf("fldCharType=\"end\"", contentsAt));
  check("TABLE OF CONTENTS: the appendices are listed too", contentsBlock.includes("APPENDIX F: USER MANUAL"));

  // The quality check
  eq("quality: LA1-LA3 pass with appendices", ["LA1", "LA2", "LA3"].map(withA.status), ["PASS", "PASS", "PASS"]);
  eq("quality: LA1-LA3 do not apply without", ["LA1", "LA2", "LA3"].map(plain.status), ["NA", "NA", "NA"]);
  eq("quality: appendices add no failure to the report", withA.fails.filter((f) => !plain.fails.includes(f)), []);
  {
    const noList = withA.parts.document.replace(/\\t &quot;Appendix Heading,1&quot;|\\t "Appendix Heading,1"/, "");
    const checks = runFormattingChecks({ ...withA.parts, document: noList }, { input: withA.input, report: (await packReport(withA.input)).report, profile: "FYP_STANDARD" });
    eq("quality: no List of Appendices field -> LA1 fails", checks.find((c) => c.id === "LA1")?.status, "FAIL");
    const loose = withA.parts.document.replace('<w:pStyle w:val="AppendixHeading"/>', '<w:pStyle w:val="Heading1"/>');
    const looseChecks = runFormattingChecks({ ...withA.parts, document: loose }, { input: withA.input, report: (await packReport(withA.input)).report, profile: "FYP_STANDARD" });
    eq("quality: an appendix title in plain Heading 1 -> LA2 fails", looseChecks.find((c) => c.id === "LA2")?.status, "FAIL");
  }
  {
    const chapterOrder = await build({ appendices: APPENDICES, includePrelims: false });
    eq("quality: a chapter-based order has no List of Appendices to judge", ["LA1", "LA2", "LA3"].map(chapterOrder.status), ["NA", "NA", "NA"]);
  }

  // A survey report: only the questionnaire, still lettered and listed (decision 4)
  {
    const survey = await build({ annexures: QUESTIONNAIRE_FIXTURE });
    check("survey: the questionnaire alone is Appendix A and B, listed", survey.parts.document.includes("APPENDIX A: INFORMED CONSENT") && survey.parts.document.includes(">LIST OF APPENDICES<") && !survey.parts.document.includes("ANNEXURE 1"));
    eq("survey: LA1-LA3 pass", ["LA1", "LA2", "LA3"].map(survey.status), ["PASS", "PASS", "PASS"]);
  }

  // The extracted text of a code file, as a data pause stores it
  eq("extract: a .py file's text", await extractDataText("main.py", new TextEncoder().encode("﻿print(1)\n")), "print(1)");

  const out = process.argv.indexOf("--out");
  if (out > 0 && process.argv[out + 1]) {
    mkdirSync(process.argv[out + 1], { recursive: true });
    writeFileSync(join(process.argv[out + 1], "appendices-report.docx"), withA.buffer);
    console.log(`Wrote ${join(process.argv[out + 1], "appendices-report.docx")}`);
  }

  if (failures.length) {
    console.log(`check:appendices — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:appendices — all ${passed} checks passed`);
}

void (WRITTEN_KINDS as readonly WrittenKind[]);
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
