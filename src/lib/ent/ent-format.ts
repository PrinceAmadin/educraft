/**
 * The ENT report's formatting rules, read back out of the built Word file's XML. Pure on the XML
 * strings (the unzip is the only async step), so `npm run check:ent` and the run share them.
 *
 * The report gate's 73 rules judge an academic report (prelims, a TOC, captions in lists, double
 * spacing); an ENT report has none of those, so it has its own short list, taken from the
 * founder's samples and the brief: Times New Roman, 12pt body (14pt cover), A4 with 1 inch
 * margins, 1.5 lines, numbered upper-case headings, tables that never break, a page number.
 */

import JSZip from "jszip";

import { ENT_PROFILE } from "@/lib/assembly/format-profile";
import { ENT_SECTIONS, type EntCheck } from "./ent-rules";

export interface EntDocxXml {
  document: string;
  styles: string;
  footers: string[];
}

export async function readEntDocx(buffer: Buffer | Uint8Array): Promise<EntDocxXml> {
  const zip = await JSZip.loadAsync(buffer);
  const read = (name: string) => zip.file(name)?.async("string") ?? Promise.resolve("");
  const footerNames = Object.keys(zip.files).filter((n) => /^word\/footer\d*\.xml$/.test(n));
  return { document: await read("word/document.xml"), styles: await read("word/styles.xml"), footers: await Promise.all(footerNames.map(read)) };
}

const paragraphs = (xml: string) => xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? [];
const textOf = (p: string) => [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
const attr = (tag: string, name: string) => new RegExp(`w:${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

const check = (id: string, title: string, problems: string[], pass: string): EntCheck =>
  problems.length ? { id, title, status: "FAIL", summary: `${problems.length} problem(s).`, details: problems.slice(0, 12) } : { id, title, status: "PASS", summary: pass, details: [] };

/**
 * The rules, one EntCheck each:
 *   EF1 Times New Roman everywhere      EF2 12pt body, 14pt cover only     EF3 A4, 1 inch margins
 *   EF4 1.5 line spacing                EF5 numbered upper-case headings  EF6 tables never break
 *   EF7 a page number in the footer     EF8 the cover's lines, in order
 *   EF9 the school logo first on the cover, centred (only when the order has one)
 */
export function entFormatChecks(xml: EntDocxXml, cover: string[], opts: { logo?: boolean } = {}): EntCheck[] {
  const out: EntCheck[] = [];
  const all = `${xml.styles}\n${xml.document}\n${xml.footers.join("\n")}`;

  const fonts = [...all.matchAll(/<w:rFonts\s[^>]*>/g)].flatMap((m) => ["ascii", "hAnsi"].map((a) => attr(m[0], a)).filter((f): f is string => Boolean(f)));
  const otherFonts = [...new Set(fonts.filter((f) => f !== ENT_PROFILE.font))];
  out.push(check("EF1", "Times New Roman throughout", otherFonts.map((f) => `Font used: ${f}`), `${fonts.length} font settings, all ${ENT_PROFILE.font}.`));

  const allowed = new Set([ENT_PROFILE.size, ENT_PROFILE.titleSize].map(String));
  const sizes = [...xml.document.matchAll(/<w:sz w:val="(\d+)"/g)].map((m) => m[1]);
  const styleSizes = [...xml.styles.matchAll(/<w:sz w:val="(\d+)"/g)].map((m) => m[1]);
  const badSizes = [...new Set([...sizes, ...styleSizes].filter((v) => !allowed.has(v)))];
  out.push(check("EF2", "12pt body, 14pt cover", badSizes.map((v) => `A ${Number(v) / 2}pt size is set.`), "Body 12pt; only the cover is 14pt."));

  const page: string[] = [];
  for (const m of xml.document.matchAll(/<w:pgSz\s[^>]*>/g)) {
    if (attr(m[0], "w") !== "11906" || attr(m[0], "h") !== "16838") page.push("A section is not A4.");
  }
  for (const m of xml.document.matchAll(/<w:pgMar\s[^>]*>/g)) {
    for (const side of ["top", "bottom", "left", "right"]) if (attr(m[0], side) !== "1440") page.push(`A section's ${side} margin is not 1 inch.`);
  }
  if (!/<w:pgMar\s/.test(xml.document)) page.push("No page margins are set.");
  out.push(check("EF3", "A4, 1 inch margins", [...new Set(page)], "Every section A4 with 1 inch margins."));

  const lines = [...`${xml.styles}${xml.document}`.matchAll(/<w:spacing\s[^>]*w:line="(\d+)"[^>]*>/g)].map((m) => m[1]);
  // Table cells and the page-number footer are single spaced, as in every report; nothing may be double.
  const badLines = [...new Set(lines.filter((l) => l !== String(ENT_PROFILE.spacing.line) && l !== "240"))];
  const bodyOneHalf = paragraphs(xml.document).filter((p) => /<w:jc w:val="both"\/>/.test(p)).every((p) => /w:line="360"/.test(p));
  out.push(check("EF4", "1.5 line spacing", [...badLines.map((l) => `Line spacing ${Number(l) / 240} is set.`), ...(bodyOneHalf ? [] : ["A body paragraph is not at 1.5 lines."])], "Body text at 1.5 lines."));

  const headingParas = paragraphs(xml.document).filter((p) => /<w:pStyle w:val="Heading[12]"\/>/.test(p));
  const headingTexts = headingParas.map(textOf);
  const want = ENT_SECTIONS.map((s) => s.heading);
  const headingProblems = [
    ...headingTexts.filter((t) => t !== t.toUpperCase()).map((t) => `Not in capitals: ${t}`),
    ...want.filter((h) => !headingTexts.includes(h)).map((h) => `Missing heading: ${h}`),
    ...headingTexts.filter((t) => !want.includes(t)).map((t) => `Not a template heading: ${t}`),
  ];
  out.push(check("EF5", "Numbered upper-case headings", headingProblems, `${headingTexts.length} headings, each the template's own.`));

  const rows = xml.document.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? [];
  const splitting = rows.filter((r) => !/<w:cantSplit(?:\s[^>]*)?\/>/.test(r)).length;
  const tables = (xml.document.match(/<w:tbl>/g) ?? []).length;
  out.push(check("EF6", "Tables never break", splitting ? [`${splitting} table row(s) may split across a page.`] : [], `${tables} tables; every row held together and kept with the next.`));

  const pageField = xml.footers.some((f) => /PAGE/.test(f) && /<w:fldChar|<w:fldSimple/.test(f));
  out.push(check("EF7", "Page numbers", pageField ? [] : ["No page number field in the footer."], "A page number centred in the footer, from 1 after the cover."));

  const docTexts = paragraphs(xml.document).map(textOf).filter((t) => t.trim());
  const coverProblems = cover.filter((l, i) => docTexts[i] !== l).map((l) => `Cover line missing or out of place: ${l}`);
  out.push(check("EF8", "The cover", coverProblems, cover.join(" / ")));

  if (opts.logo) {
    const first = paragraphs(xml.document)[0] ?? "";
    const logoProblems = !first.includes("<w:drawing>")
      ? ["The cover does not open with the school logo."]
      : !/<w:jc w:val="center"\/>/.test(first)
        ? ["The school logo is not centred."]
        : textOf(first).trim()
          ? ["The logo shares its line with text."]
          : [];
    out.push(check("EF9", "The school logo", logoProblems, "First on the cover, centred, on its own line."));
  }
  return out;
}
