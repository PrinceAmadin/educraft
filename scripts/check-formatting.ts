/**
 * Proves the per-page formatting arm's selling rules with no database
 * (11 Dec 2026):
 *
 *   npm run check:formatting
 *
 * Word counting from a real .docx (body only: no deleted text, no field codes),
 * pages = words / 250 rounded up, the per-page price on every pricing path,
 * express on top, the four services in the catalogue and the old percentage
 * services retired, the form's rules (one Word file, master's or PhD), the
 * services page labels, and the client copy free of words it must not use.
 */
import JSZip from "jszip";
import { clientProgress } from "../src/lib/client-progress";
import { formattingWorkLabel } from "../src/lib/formatting/tier-copy";
import {
  FORMATTING_SERVICE_CODES,
  MAX_DOCUMENT_WORDS,
  MIN_DOCUMENT_WORDS,
  formatTierFor,
  isPerPageService,
  isPostgraduateFormatting,
  otherTierCode,
  pagesFromWords,
  perPagePrice,
  wordCountProblem,
} from "../src/lib/formatting/rules";
import { NOT_DOCX, countDocx, countWordsInDocumentXml, looksLikeZip } from "../src/lib/formatting/page-count";
import { TIER_COPY } from "../src/lib/formatting/tier-copy";
import { intakeBasePrice } from "../src/lib/chapter-pricing";
import { computePrice } from "../src/lib/pricing";
import { expressQuote } from "../src/lib/express";
import { isCartable } from "../src/lib/cart";
import { RETIRED_SERVICE_CODES, SERVICE_CATALOGUE } from "../prisma/catalogue";
import { TEMPLATE_STEPS, resolveTemplate } from "../src/lib/intake-templates";
import { degreeLevelForService, WORDS_PER_PAGE } from "../src/lib/degree-level";
import { groupKeyFor, priceLabel } from "../src/lib/service-groups";
import { intakeSubmitSchema } from "../src/lib/validations/intake";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const para = (...runs: string[]) => `<w:p>${runs.map((r) => `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>`).join("")}</w:p>`;
const body = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${inner}</w:body></w:document>`;

async function docx(xml: string, extra: Record<string, string> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", xml);
  for (const [k, v] of Object.entries(extra)) zip.file(k, v);
  return zip.generateAsync({ type: "uint8array" });
}

async function main() {
  // ─── Counting words ────────────────────────────────────────────────────────
  check("plain paragraph", countWordsInDocumentXml(body(para("The study examines rainfall."))) === 4);
  check("runs split mid-word join into one word", countWordsInDocumentXml(body(para("rain", "fall is heavy"))) === 3);
  check("paragraphs separate words", countWordsInDocumentXml(body(para("end") + para("start"))) === 2);
  check("entities decode (&amp; is not a word)", countWordsInDocumentXml(body(para("Smith &amp; Jones (2020)"))) === 3);
  check(
    "deleted tracked changes do not count",
    countWordsInDocumentXml(body(`<w:p><w:r><w:t>kept words</w:t></w:r><w:del><w:r><w:delText>gone words here</w:delText></w:r></w:del></w:p>`)) === 2
  );
  check(
    "field codes do not count",
    countWordsInDocumentXml(body(`<w:p><w:r><w:instrText> TOC \\o "1-3" \\h </w:instrText></w:r><w:r><w:t>Contents</w:t></w:r></w:p>`)) === 1
  );
  check("a table's cells count", countWordsInDocumentXml(body(`<w:tbl><w:tr><w:tc>${para("Age")}</w:tc><w:tc>${para("25 years")}</w:tc></w:tr></w:tbl>`)) === 3);
  check("lone punctuation is not a word", countWordsInDocumentXml(body(para("Results — see below ."))) === 3);
  check("a tab between runs separates words", countWordsInDocumentXml(body(`<w:p><w:r><w:t>1.1</w:t><w:tab/><w:t>Background</w:t></w:r></w:p>`)) === 2);
  check("a <w:tbl> or <w:tblPr> is not a tab", countWordsInDocumentXml(body(`<w:tbl><w:tblPr/><w:tr><w:tc>${para("one")}</w:tc></w:tr></w:tbl>`)) === 1);
  check("a non-breaking space separates words", countWordsInDocumentXml(body(para("Figure 4.1 shows"))) === 3);

  // ─── Pages ─────────────────────────────────────────────────────────────────
  check("a page is 250 words", WORDS_PER_PAGE === 250);
  check("250 words = 1 page", pagesFromWords(250) === 1);
  check("251 words = 2 pages (rounded up)", pagesFromWords(251) === 2);
  check("1 word still bills a page", pagesFromWords(1) === 1);
  check("0 words = 0 pages", pagesFromWords(0) === 0 && pagesFromWords(-5) === 0 && pagesFromWords(NaN) === 0);
  check("38,412 words = 154 pages", pagesFromWords(38412) === 154);
  check("too short to price", wordCountProblem(MIN_DOCUMENT_WORDS - 1) !== null && wordCountProblem(MIN_DOCUMENT_WORDS) === null);
  check("too long for one order", wordCountProblem(MAX_DOCUMENT_WORDS + 1) !== null && wordCountProblem(MAX_DOCUMENT_WORDS) === null);

  // ─── Reading a .docx ───────────────────────────────────────────────────────
  const words300 = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const good = await countDocx(await docx(body(para(words300)), { "word/footer1.xml": body(para("Page footer text repeated")) }));
  check("a Word file is counted (footer ignored)", good.ok && good.words === 300 && good.pages === 2, good);
  const notZip = await countDocx(new TextEncoder().encode("%PDF-1.7 not a word file"));
  check("a PDF is refused with Save As advice", !notZip.ok && notZip.error === NOT_DOCX && /Save As/.test(NOT_DOCX));
  check("zip magic bytes read", looksLikeZip(await docx(body(""))) && !looksLikeZip(new Uint8Array([1, 2, 3, 4])));
  const noDoc = new JSZip();
  noDoc.file("ppt/presentation.xml", "<p/>");
  const pptx = await countDocx(await noDoc.generateAsync({ type: "uint8array" }));
  check("a zip that is not a Word document is refused", !pptx.ok && pptx.error === NOT_DOCX);
  const scanned = await countDocx(await docx(body(para("Title page only"))));
  check("a file with almost no text (scanned pages) is refused, with WhatsApp", !scanned.ok && /WhatsApp/.test(scanned.error), scanned);

  // ─── The services ──────────────────────────────────────────────────────────
  const rates: Record<string, number> = { "FMT-UG": 100, "FMT-PG": 150, "EDFMT-UG": 150, "EDFMT-PG": 250 };
  for (const code of FORMATTING_SERVICE_CODES) {
    const row = SERVICE_CATALOGUE.find((s) => s.serviceCode === code);
    check(`catalogue: ${code} exists`, Boolean(row));
    check(`catalogue: ${code} is the founder's ₦${rates[code]} per page`, row?.basePrice === rates[code], row?.basePrice);
    check(`catalogue: ${code} uses the formatting form`, row?.intakeFormTemplate === "formatting" && resolveTemplate(row.intakeFormTemplate) === "formatting");
    check(`catalogue: ${code} is a fixed rate, so it is paid online`, (row?.pricingModel ?? "FIXED") === "FIXED");
    check(`catalogue: ${code} is not retired`, !(RETIRED_SERVICE_CODES as readonly string[]).includes(code));
    check(`catalogue: ${code} has no options (a per-page rate has none)`, !row?.variants?.length);
    check(`${code} is per page`, isPerPageService(code) && isPerPageService(code.toLowerCase()));
    check(`${code} is on the services page as "/ page"`, priceLabel({ serviceCode: code, basePrice: rates[code], pricingModel: "FIXED", description: null, variants: [] }) === `₦${rates[code]} / page`, priceLabel({ serviceCode: code, basePrice: rates[code], pricingModel: "FIXED", description: null, variants: [] }));
    check(`${code} cannot go in the cart`, !isCartable({ pricingModel: "FIXED", basePrice: rates[code], intakeFormTemplate: "formatting" }));
  }
  check("the old percentage services are retired", ["EDIT-SM", "EDIT-LG"].every((c) => (RETIRED_SERVICE_CODES as readonly string[]).includes(c)));
  check("the old editing form still opens for old projects", resolveTemplate("editing") === "editing");
  check("the formatting form's steps", JSON.stringify(TEMPLATE_STEPS.formatting.map((s) => s.id)) === JSON.stringify(["personal", "document", "delivery", "review"]));
  check("tiers", formatTierFor("FMT-UG") === "FORMAT_ONLY" && formatTierFor("EDFMT-PG") === "EDIT_AND_FORMAT" && formatTierFor("FYP-FULL") === null);
  check("switching tier keeps the level", otherTierCode("FMT-UG") === "EDFMT-UG" && otherTierCode("EDFMT-PG") === "FMT-PG" && otherTierCode("PUB") === null);
  check("postgraduate codes", isPostgraduateFormatting("FMT-PG") && isPostgraduateFormatting("EDFMT-PG") && !isPostgraduateFormatting("FMT-UG"));
  check("PG formatting is master's unless PhD is picked", degreeLevelForService("FMT-PG") === "MASTERS" && degreeLevelForService("FMT-UG") === "UNDERGRADUATE");
  check(
    "services page groups by level",
    groupKeyFor({ serviceCode: "FMT-UG", category: "ACADEMIC" }) === "formatting" &&
      groupKeyFor({ serviceCode: "EDFMT-UG", category: "ACADEMIC" }) === "formatting" &&
      groupKeyFor({ serviceCode: "FMT-PG", category: "ACADEMIC" }) === "pgformatting" &&
      groupKeyFor({ serviceCode: "EDFMT-PG", category: "ACADEMIC" }) === "pgformatting"
  );

  // ─── The price, on the one function every path uses ────────────────────────
  check("per-page price", perPagePrice(100, 154) === 15400 && perPagePrice(250, 0) === 0 && perPagePrice(100, null) === 0);
  const base = intakeBasePrice({ serviceCode: "FMT-UG", basePrice: 100, variantAddon: 0, pages: 154 });
  check("intakeBasePrice = rate × pages", base === 15400, base);
  check("an option add-on is ignored on a per-page order", intakeBasePrice({ serviceCode: "FMT-UG", basePrice: 100, variantAddon: 5000, pages: 10 }) === 1000);
  check("no pages counted = nothing to charge (the server refuses a 0 downpayment)", intakeBasePrice({ serviceCode: "EDFMT-PG", basePrice: 250, variantAddon: 0, pages: null }) === 0);
  check("other services are unchanged by pages", intakeBasePrice({ serviceCode: "FYP-FULL", basePrice: 75000, variantAddon: 0, pages: 300 }) === 75000);
  const price = computePrice({ basePrice: base, expressSurcharge: 0, isExpressDelivery: false, downpaymentPercentage: 45 });
  check("45% downpayment of the per-page price", price.total === 15400 && price.downpaymentAmount === Math.round(15400 * 0.45), price);
  const schedule = { minDays: 1, percents: { "1": 50, "2": 25 } };
  const q = expressQuote({ schedule, standardDays: 3, base, days: 1 });
  check("express is a % of pages × rate", q.ok && q.surcharge === 7700, q);
  const q2 = expressQuote({ schedule, standardDays: 3, base: intakeBasePrice({ serviceCode: "FMT-UG", basePrice: 100, variantAddon: 0, pages: 308 }), days: 1 });
  check("twice the pages, twice the express fee", q2.ok && q.ok && q2.surcharge === q.surcharge * 2, q2);

  // ─── The form's rules ──────────────────────────────────────────────────────
  const supa = "https://abcstore123.public.blob.vercel-storage.com/intake/thesis-Xy12.docx";
  const baseForm = {
    template: "formatting",
    serviceCode: "FMT-UG",
    surname: "Okafor",
    firstName: "Ada",
    phone: "08012345678",
    email: "ada@example.com",
    universityId: "u1",
    department: "Economics",
    projectTitle: "Rainfall and maize yield",
    agreeTerms: true,
  };
  const issues = (v: object) => {
    const r = intakeSubmitSchema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
  };
  check("the form needs the Word file", issues(baseForm).includes("attachments"), issues(baseForm));
  const withFile = { ...baseForm, attachments: [{ url: supa, name: "thesis.docx", category: "manuscript" }] };
  check("with the file the undergraduate form passes", issues(withFile).length === 0, issues(withFile));
  check("a guide alone is not the project", issues({ ...baseForm, attachments: [{ url: supa, name: "guide.pdf", category: "department_outline" }] }).includes("attachments"));
  check("postgraduate asks master's or PhD", issues({ ...withFile, serviceCode: "FMT-PG" }).includes("postgradLevel"));
  check("postgraduate with PhD picked passes", issues({ ...withFile, serviceCode: "FMT-PG", postgradLevel: "PHD" }).length === 0);
  check("the form needs a department and a topic", issues({ ...withFile, department: "", projectTitle: "" }).filter((k) => k === "department" || k === "projectTitle").length === 2);

  // ─── What the client reads ─────────────────────────────────────────────────
  const allCopy = JSON.stringify(TIER_COPY).toLowerCase();
  for (const banned of ["ai", "claude", "automat", "algorithm", "software", "robot", "gpt", "machine learning"]) {
    check(`the client copy never says "${banned}"`, !new RegExp(`\\b${banned}`).test(allCopy));
  }
  check("Formatting promises the words are untouched", TIER_COPY.FORMAT_ONLY.summary.some((p) => /do not change your words/i.test(p)));
  check("Formatting offers the free list of writing problems", TIER_COPY.FORMAT_ONLY.summary.some((p) => /free/i.test(p)));
  check("Editing & Formatting promises the full check", TIER_COPY.EDIT_AND_FORMAT.promise.some((p) => /full quality check/i.test(p)));

  // ─── The client's progress steps (12 Dec 2026) ─────────────────────────────
  const progressOf = (code: string) =>
    clientProgress({ status: "IN_PROGRESS", isProBono: false, downpaymentStatus: "Verified", balanceStatus: "Pending", research: "none", workLabel: formattingWorkLabel(code) });
  for (const code of FORMATTING_SERVICE_CODES) {
    check(`${code}: the progress never says the document is being written`, !/writ/i.test([progressOf(code).headline, ...progressOf(code).steps.map((x) => `${x.label} ${x.detail ?? ""}`)].join(" ")), progressOf(code).headline);
  }
  check("a Formatting order is being formatted", progressOf("FMT-UG").steps.some((s) => s.label === "Formatting" && s.state === "current"));
  check("other services keep the Writing step", progressOf("FYP-FULL").steps.some((s) => s.label === "Writing"));

  if (failures.length) {
    console.error(`check:formatting — ${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:formatting — all ${passed} checks passed`);
}

void main();
