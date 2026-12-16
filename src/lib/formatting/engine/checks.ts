/**
 * The formatting rules, measured on a finished document.
 *
 * The same rules, names, severities and advice as the report gate
 * (`quality/formatting-checks.ts`), but read from the document the way Word
 * shows it: a paragraph's own setting, then its style's, then the document's.
 * So a file a specialist corrected and saved in Word is judged as fairly as the
 * one HQ made. On top of the house rules this arm has five of its own (W1, N1,
 * N2, C1, C2). Which rules must pass is the founder's list
 * (`../required-rules.ts`); the rest are told, never blocked. Pure.
 */

import JSZip from "jszip";
import { headingsWithBlankLine } from "@/lib/assembly/heading-gaps";
import { referenceDuplicateKey } from "@/lib/assembly/text-rules";
import { NALT_HEADINGS, HOUSE_HEADINGS } from "@/lib/law/nalt";
import { FORMATTING_FIX, FORMATTING_RULES } from "@/lib/quality/formatting-checks";
import { result, shortQuote, type CheckResult, type QualityIssue, type Severity } from "@/lib/quality/types";
import { CAPTION, CHAPTER, classify, type Block, type Structure } from "./classify";
import { all, hasDrawing, isW, kid, kids, oneLine, paraAttr, parseXml, R_NS, readStyles, runProp, styleIdOf, textOf, textRuns, toggle, typed, unwrap, val, type StyleSheet } from "./dom";
import { casedHeading, dashSpots, expectedLabels, HEADING_NUMBER, headerRows, namesIn, PLATE_CAPTION, proseOf, referenceKey, tableKind, type FormatOptions } from "./format";
import type { Fidelity } from "./fidelity";

/** The rules only this arm has. */
export const ARM_RULES: readonly { id: string; title: string; severity: Severity; fix: string }[] = [
  { id: "W1", title: "The student's words are unchanged", severity: "CRITICAL", fix: "Put back the words listed, exactly as the client's own file has them." },
  { id: "N1", title: "Sections numbered in order", severity: "MAJOR", fix: "Number the sections of each chapter in order (2.1, 2.2, 2.2.1)." },
  { id: "N2", title: "Tables and figures numbered in order", severity: "MAJOR", fix: "Number the captions in order within each chapter, and correct the places that mention them." },
  { id: "C1", title: "Every table or figure mentioned exists", severity: "MAJOR", fix: "Correct the number in the sentence, or add the table or figure it means." },
  { id: "C3", title: "Every chapter has a title", severity: "MAJOR", fix: "Ask the client for the chapter's title." },
  { id: "C2", title: "Every table and figure is mentioned in the text", severity: "MINOR", fix: "Refer to it in the paragraph before it." },
];

/** Rules of the house list that cannot be read from a client's file, or belong to a journal paper. */
const NOT_HERE = new Set(["PUB1", "PUB2", "R4", "EQ5", "EQ4"]);

export const ARM_RULE_LIST: readonly { id: string; title: string; severity: Severity }[] = [...ARM_RULES, ...FORMATTING_RULES.filter((r) => !NOT_HERE.has(r.id))];

const FRONT_REGIONS = new Set(["cover", "prelim"]);

export interface CheckedDocument {
  checks: CheckResult[];
  structure: Structure;
}

async function open(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (n: string) => (await zip.file(n)?.async("string")) ?? null;
  const doc = parseXml((await read("word/document.xml")) ?? "");
  const body = kid(doc.documentElement, "body");
  if (!body) throw new Error("This file could not be opened as a Word document.");
  for (const e of all(body, "del", "moveFrom")) if (!isW(e.parentNode, "rPr")) e.parentNode?.removeChild(e);
  for (const e of all(body, "sdt")) {
    const c = kid(e, "sdtContent");
    for (const k of kids(e)) if (k !== c) e.removeChild(k);
    if (c) unwrap(c);
    unwrap(e);
  }
  const styles = readStyles(await read("word/styles.xml"));
  const structure = classify(body, styles, await read("word/numbering.xml"));
  const rels = new Map([...((await read("word/_rels/document.xml.rels")) ?? "").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]+)"/.exec(m[0])?.[1] ?? "", (/Target="([^"]+)"/.exec(m[0])?.[1] ?? "").replace(/^\/word\//, "")]));
  const footers = new Map<string, Element>();
  for (const f of Object.keys(zip.files)) if (/^word\/footer\d*\.xml$/.test(f)) footers.set(f.slice(5), parseXml((await read(f))!).documentElement);
  return { body, styles, structure, rels, footers };
}

export async function checkDocument(bytes: Uint8Array, opts: FormatOptions & { fidelity?: Fidelity | null } = {}): Promise<CheckedDocument> {
  const { body, styles, structure: st, rels, footers } = await open(bytes);
  const byId = new Map(ARM_RULE_LIST.map((r) => [r.id, r]));
  const armFix = new Map(ARM_RULES.map((r) => [r.id, r.fix]));
  const out = new Map<string, CheckResult>();
  const found = new Map<string, QualityIssue[]>();
  const fixOf = (id: string) => armFix.get(id) ?? FORMATTING_FIX[id] ?? FORMATTING_FIX[id.replace(/\d+$/, "")] ?? null;
  const add = (id: string, message: string, b?: { text: string; chapter: number | null } | null, quote?: string) => {
    const list = found.get(id) ?? [];
    // The same fault on the same line is said once.
    const q = quote ?? b?.text ?? null;
    if (!list.some((x) => x.message === message && x.quote === (q ? shortQuote(q, 120) : null))) list.push({ level: "FAIL", message, chapter: b?.chapter ?? null, quote: q ? shortQuote(q, 120) : null, fix: fixOf(id) });
    found.set(id, list);
  };
  const na = new Map<string, string>();
  const none = (why: string, ...ids: string[]) => ids.forEach((id) => na.set(id, why));

  const blocks = st.blocks.filter((b) => b.role !== "contents");
  const paras = blocks.filter((b) => isW(b.el, "p"));
  const headingRoles = ["h1", "h2", "h3", "appendix"];
  const headings = paras.filter((b) => headingRoles.includes(b.role));
  const prose = paras.filter((b) => b.region === "body" && ["body", "list"].includes(b.role));
  // Everything set to the house page: not the cover, an appendix's own layout, or an empty line.
  const house = paras.filter((b) => b.text && b.region !== "cover" && !(b.region === "appendix" && !headingRoles.includes(b.role)));
  const tables = blocks.filter((b) => isW(b.el, "tbl"));
  const data = tables.filter((b) => b.region === "body" && tableKind(b.el) === "data");
  const size = (r: Element, p: Element) => Number(val(runProp(r, p, "sz", styles)) ?? 20);
  const pt = (n: number) => `${n / 2}pt`;
  const spacing = (p: Element, name: string) => paraAttr(p, "spacing", name, styles);
  const isDouble = (p: Element) => Number(spacing(p, "line") ?? 240) === 480 && (spacing(p, "lineRule") ?? "auto") === "auto";
  const jc = (p: Element) => paraAttr(p, "jc", "val", styles) ?? "left";
  const leftish = (v: string) => v === "left" || v === "start";
  const abstractParas = new Set<Block>();
  {
    let on = false;
    for (const b of paras) {
      if (headingRoles.includes(b.role)) on = /^abstract$/i.test(b.text.replace(/[:.\s]+$/, ""));
      else if (on) abstractParas.add(b);
    }
  }

  // ── Fonts ──
  const everyPara: { p: Element; b: Block }[] = blocks.flatMap((b) => (isW(b.el, "p") ? [b.el] : all(b.el, "p").filter((x) => isW(x, "p"))).map((p) => ({ p, b })));
  for (const { p, b } of everyPara) {
    for (const r of textRuns(p)) {
      const f = runProp(r, p, "rFonts", styles);
      const font = val(f, "ascii") ?? val(f, "hAnsi");
      const line = { text: oneLine(typed(p)), chapter: b.chapter };
      if (f && !font && (val(f, "asciiTheme") || val(f, "hAnsiTheme"))) add("F1", "Text takes its font from the document's theme instead of Times New Roman.", line);
      else if (font && font !== "Times New Roman" && !/symbol|wingdings|webdings|cambria math/i.test(font)) add("F1", `Text is set in ${font}.`, line);
      else if (!font) add("F1", "Text has no font set, so Word's default shows.", line);
      const s = size(r, p);
      if (s !== 24) add(b.region === "body" && ["body", "list"].includes(b.role) ? "F2" : "F3", `Text at ${pt(s)}.`, line);
      const c = val(runProp(r, p, "color", styles));
      if (c && !/^(000000|auto)$/i.test(c)) add("F5", `Text is coloured #${c}.`, line);
    }
  }
  for (const b of headings) {
    for (const r of textRuns(b.el)) {
      if (toggle(runProp(r, b.el, "b", styles)) !== true) add("F4", "A heading is not bold.", b);
      const u = val(runProp(r, b.el, "u", styles));
      if (u && u !== "none") add("F6", "A heading is underlined.", b);
    }
  }

  // ── Spacing and paragraphs ──
  // The contents pages are not among the blocks above, so this reads the whole file (the gap was theirs: 16 Dec 2026).
  const raw = await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
  for (const t of headingsWithBlankLine(raw, (id) => /^(?:Heading[1-3]|AppendixHeading)$/.test(id))) add("S3", "There is a blank line under a heading.", null, t);
  for (const b of house) {
    const p = b.el;
    if (!isDouble(p) && !abstractParas.has(b) && b.role !== "equation") add(headingRoles.includes(b.role) ? "S4" : "S1", "A paragraph is not double spaced.", b);
    const before = Number(spacing(p, "before") ?? 0);
    const after = Number(spacing(p, "after") ?? 0);
    if (headingRoles.includes(b.role)) {
      if (before > 0) add("S2", "A heading has space before it.", b);
      if (after > 0) add("S3", "A heading has space after it.", b);
    } else if (before > 0 || after > 0) add("S5", "A paragraph has space before or after it.", b);
    if (Number(paraAttr(p, "ind", "firstLine", styles) ?? 0) > 0 && paraAttr(p, "ind", "hanging", styles) === null) add("P1", "A paragraph has a first-line indent.", b);
  }
  for (const b of prose) if (jc(b.el) !== "both") add("AL1", `A paragraph is aligned ${jc(b.el) === "center" ? "centre" : jc(b.el)}.`, b);
  for (const b of prose) {
    for (const [from, to] of dashSpots(typed(b.el))) {
      const t = typed(b.el);
      add(t.slice(from, to).includes("-") ? "P3" : "P2", "A dash separates two parts of a sentence.", b, t.slice(Math.max(0, from - 40), to + 40));
    }
  }
  for (const { p, b } of everyPara) {
    const t = typed(p);
    if (!/\bet\.?\s+al\b/.test(t)) continue;
    let at = 0;
    const spans: [number, number, boolean][] = [];
    for (const x of all(p, "t").filter((n) => isW(n, "t"))) {
      const len = (x.textContent ?? "").length;
      spans.push([at, at + len, toggle(runProp(x.parentNode as Element, p, "i", styles)) === true]);
      at += len;
    }
    for (const m of t.matchAll(/\bet\.?\s+al\b/g)) {
      if (spans.some(([a, z, i]) => !i && a < m.index + m[0].length && z > m.index)) add(b.region === "references" ? "R5" : "P4", '"et al." is not italic.', { text: t, chapter: b.chapter }, t.slice(Math.max(0, m.index - 30), m.index + 20));
    }
  }
  for (const b of paras) {
    if (all(b.el, "highlight").length) add("P5", "Text is highlighted.", b);
    if (all(b.el, "shd").some((s) => !/^(auto|FFFFFF)$/i.test(val(s, "fill") ?? "auto"))) add("P5", "Text is shaded.", b);
  }

  // ── Headings ──
  const cases = opts.law ? NALT_HEADINGS : HOUSE_HEADINGS;
  const names = namesIn(proseOf(st));
  const styleFor = (b: Block) => (b.role === "h1" ? "heading 1" : b.role === "h2" ? "heading 2" : b.role === "h3" ? "heading 3" : "appendix heading");
  const caseName = { upper: "capitals", title: "Title Case", sentence: "sentence case" };
  for (const b of headings) {
    const name = (styles.byId.get(styleIdOf(b.el) ?? "")?.name ?? "Normal").toLowerCase();
    const level = b.role === "h2" ? 2 : b.role === "h3" ? 3 : 1;
    if (name !== styleFor(b) && !(b.role === "appendix" && name === "heading 1")) add(`H${level}`, `A heading is not in the Heading ${level} style, so the contents page misses it.`, b);
    const t = typed(b.el);
    if (level === 1) {
      if (jc(b.el) !== "center") add("AL2", "A chapter heading is not centred.", b);
      if (t !== t.toUpperCase()) add("AL2", "A chapter heading is not in capitals.", b);
      continue;
    }
    const want = level === 2 ? cases.h2 : cases.h3;
    if (!leftish(jc(b.el))) add(level === 2 ? "AL3" : "AL4", "A section heading is not on the left.", b);
    if (b.region !== "body") continue;
    const should = casedHeading(t, want, names);
    if (should !== t) add(level === 2 ? "AL3" : "AL4", `A heading is not in ${caseName[want]} (should read "${oneLine(should)}").`, b);
  }
  if (!headings.length) for (const id of ["H1", "H2", "H3"]) add(id, "No heading was found in the document.");
  for (const b of headings) if (/^\s*\d+(\.\d+){3,}/.test(b.text)) add("H4", "A fourth level of heading is used.", b);
  for (const b of paras) if (/^heading [4-9]$/i.test(styles.byId.get(styleIdOf(b.el) ?? "")?.name ?? "") && b.text) add("H4", "A fourth level of heading is used.", b);
  for (const b of paras.filter((x) => x.role === "h1" && CHAPTER.test(x.text) && !CHAPTER.exec(x.text)![2])) add("C3", "A chapter has no title.", b);

  // ── Section numbers ──
  {
    const list = headings.filter((b) => b.region === "body" && (b.role === "h2" || b.role === "h3") && b.chapter !== null);
    let major = -1;
    let two: number | null = null;
    let three: number | null = null;
    for (const b of list) {
      const n = HEADING_NUMBER.exec(b.marker && !b.bullet ? `${b.marker} ${b.text}` : b.text)?.[1];
      if (!n) {
        add("N1", "A section heading has no number.", b);
        continue;
      }
      const parts = n.split(".").map(Number);
      if (b.chapter !== major) {
        major = b.chapter as number;
        two = three = null;
      }
      if (parts[0] !== major) add("N1", `A section in Chapter ${major} is numbered ${n}.`, b);
      else if (b.role === "h2") {
        const ok = two === null ? parts[1] <= 1 : parts[1] === two + 1;
        if (!ok) add("N1", `Section ${n} is out of order${two === null ? "" : ` (it follows ${major}.${two})`}.`, b);
        two = parts[1];
        three = null;
      } else {
        const ok = (two === null || parts[1] === two) && (three === null ? (parts[2] ?? 0) <= 1 : parts[2] === three + 1);
        if (!ok) add("N1", `Section ${n} is out of order.`, b);
        two ??= parts[1];
        three = parts[2] ?? null;
      }
    }
    if (!list.length) none("The document has no numbered sections.", "N1");
  }

  // ── Margins and page numbers ──
  const sects = all(body, "sectPr");
  for (const [id, side] of [["MG1", "top"], ["MG2", "bottom"], ["MG3", "left"], ["MG4", "right"]] as const) {
    if (!sects.length) add(id, "No page margin is set.");
    for (const s of sects) {
      const v = Number(val(kid(s, "pgMar"), side) ?? NaN);
      if (!(Math.abs(v - 1440) <= 72)) add(id, `The ${side} margin is ${Number.isNaN(v) ? "not set" : `${(v / 1440).toFixed(2)} inch`}.`);
    }
  }
  const bodyBlock = st.bodyStart >= 0 ? st.blocks[st.bodyStart].el : null;
  const top = kids(body);
  const bodyAt = bodyBlock ? top.indexOf(bodyBlock) : 0;
  const frontSects: Element[] = [];
  const bodySects: Element[] = [];
  for (const s of sects) {
    let host: Node = s;
    while (host.parentNode && host.parentNode !== (body as unknown as Node)) host = host.parentNode;
    (host !== s && top.indexOf(host as Element) < bodyAt ? frontSects : bodySects).push(s);
  }
  const hasFront = blocks.some((b) => FRONT_REGIONS.has(b.region) && b.text);
  const fmt = (s: Element) => val(kid(s, "pgNumType"), "fmt") ?? "decimal";
  if (!hasFront) none("The document has no preliminary pages.", "PN1");
  else if (!frontSects.length) add("PN1", "There is no section break between the preliminary pages and Chapter One.");
  else for (const s of frontSects) if (fmt(s) !== "lowerRoman") add("PN1", "The preliminary pages are not numbered in Roman numerals.");
  for (const s of bodySects) if (fmt(s) !== "decimal") add("PN2", "The main body is not numbered 1, 2, 3.");
  if (bodySects[0] && val(kid(bodySects[0], "pgNumType"), "start") !== "1" && (hasFront || frontSects.length)) add("PN3", "The numbering does not start again at 1 at Chapter One.");
  {
    let current: Element | null = null;
    sects.forEach((s, i) => {
      const ref = kids(s).find((k) => isW(k, "footerReference") && (val(k, "type") ?? "default") === "default");
      if (ref) current = footers.get(rels.get(ref.getAttributeNS(R_NS, "id") || ref.getAttribute("r:id") || "") ?? "") ?? null;
      const pages = current ? all(current, "p").filter((p) => isW(p, "p") && (all(p, "instrText").some((t) => /\bPAGE\b/.test(t.textContent ?? "")) || all(p, "fldSimple").some((t) => /\bPAGE\b/.test(val(t, "instr") ?? "")))) : [];
      const coverOnly = i === 0 && frontSects.length > 0 && blocks.some((b) => b.region === "cover");
      if (!pages.length && !coverOnly) add("PN4", "A part of the document has no page number in its footer.");
      for (const p of pages) if (jc(p) !== "center") add("PN4", "A page number is not centred.");
    });
  }

  // ── Tables ──
  const captionBeside = (b: Block, step: 1 | -1, role: RegExp): Block | null => {
    let i = blocks.indexOf(b) + step;
    while (blocks[i]?.role === "blank") i += step;
    return blocks[i] && role.test(blocks[i].role) ? blocks[i] : null;
  };
  if (!data.length) none("The document has no tables of data.", "T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "LT1", "LT2", "LT3");
  for (const t of data) {
    const above = captionBeside(t, -1, /table-caption/);
    const below = captionBeside(t, 1, /table-caption/);
    const where = { text: above?.text ?? below?.text ?? t.text, chapter: t.chapter };
    const rows = kids(t.el).filter((k) => isW(k, "tr"));
    if (rows.some((r) => !kid(kid(r, "trPr"), "cantSplit"))) add("T1", "A row of the table can break across two pages.", where);
    if (!kid(kid(rows[0], "trPr"), "tblHeader")) add("T1", "The table's heading row does not repeat on the next page.", where);
    const border = (side: string): string => {
      const own = kid(kid(kid(t.el, "tblPr"), "tblBorders"), side);
      if (own) return val(own) ?? "none";
      for (const s of styles.chain(val(kid(kid(t.el, "tblPr"), "tblStyle")))) {
        const e = kid(kid(kid(s.el, "tblPr"), "tblBorders"), side);
        if (e) return val(e) ?? "none";
      }
      return "none";
    };
    const lined = (v: string) => !["none", "nil"].includes(v);
    const head = headerRows(rows);
    const cellSide = (r: number, side: string) => kids(rows[r]).filter((c) => isW(c, "tc")).some((c) => lined(val(kid(kid(kid(c, "tcPr"), "tcBorders"), side)) ?? "none"));
    if ((!lined(border("top")) && !cellSide(0, "top")) || (!lined(border("bottom")) && !cellSide(rows.length - 1, "bottom"))) add("T2", "The line at the top or the foot of the table is missing.", where);
    if (!cellSide(head - 1, "bottom") && !(rows[head] && cellSide(head, "top"))) add("T2", "There is no line under the heading row.", where);
    if (lined(border("insideH"))) add("T2", "The table has lines between its rows.", where);
    if (["left", "right", "insideV"].some((s) => lined(border(s))) || rows.some((_r, i) => cellSide(i, "left") || cellSide(i, "right"))) add("T3", "The table has vertical lines.", where);
    if (all(t.el, "shd").some((s) => !/^(auto|FFFFFF)$/i.test(val(s, "fill") ?? "auto"))) add("T4", "The table is shaded.", where);
    if (!above && !below) add("T5", "A table has no caption.", where);
    else if (!above) add("T6", "A table's caption is below it.", where);
  }
  const capStyle: Record<string, [string, string, string]> = {
    "table-caption": ["T7", "table caption", "T6"],
    "figure-caption": ["FG3", "figure caption", "FG2"],
    "plate-caption": ["FG3", PLATE_CAPTION.name.toLowerCase(), "FG2"],
  };
  for (const b of paras.filter((x) => x.role in capStyle)) {
    const [id, want, centre] = capStyle[b.role];
    if ((styles.byId.get(styleIdOf(b.el) ?? "")?.name ?? "").toLowerCase() !== want) add(id, `A caption is not in the ${want.replace(/\b\w/g, (c) => c.toUpperCase())} style, so its list misses it.`, b);
    if (jc(b.el) !== "center") add(centre, "A caption is not centred.", b);
  }

  // ── Figures ──
  /** "A", "(b)": the letter of one panel, between the pictures of a figure with a single caption. */
  const panel = (b: Block | undefined) => Boolean(b && isW(b.el, "p") && /^\(?[A-Ha-h]\)?[.:]?$/.test(b.text));
  const figureAfter = (b: Block): boolean => {
    let i = blocks.indexOf(b) + 1;
    while (blocks[i]?.role === "blank" || panel(blocks[i])) i++;
    return blocks[i]?.role === "figure";
  };
  const figures = blocks.filter((b) => b.region === "body" && (b.role === "figure" || (isW(b.el, "tbl") && hasDrawing(b.el))));
  const cellCaption = (b: Block) => all(b.el, "p").some((p) => isW(p, "p") && CAPTION.test(oneLine(typed(p))));
  if (!figures.length) none("The document has no figures.", "FG1", "FG2", "FG3", "FG4", "FG5", "FG6", "LF1", "LF2", "LF3");
  figures.forEach((b) => {
    if (isW(b.el, "tbl") && cellCaption(b)) return;
    if (captionBeside(b, 1, /figure-caption|plate-caption/)) return;
    const above = captionBeside(b, -1, /figure-caption|plate-caption/);
    if (figureAfter(b)) return; // several pictures share the caption under the last
    const before = { text: blocks[blocks.indexOf(b) - 1]?.text ?? "", chapter: b.chapter };
    if (above && !figures.some((f) => f !== b && captionBeside(f, 1, /figure-caption|plate-caption/) === above)) add("FG2", "A figure's caption is above it.", above);
    else add("FG1", "A picture has no caption.", before);
  });
  const captions = everyPara.flatMap(({ p, b }) => {
    const role = isW(b.el, "p") ? b.role : "";
    const t = oneLine(typed(p));
    const m = CAPTION.exec(t);
    const inCell = isW(b.el, "tbl") && b.region === "body" && tableKind(b.el) !== "data";
    if (!m || !(/caption$/.test(role) || (inCell && /caption$/i.test(styles.byId.get(styleIdOf(p) ?? "")?.name ?? "")))) return [];
    const kind = /^t/i.test(m[1]) ? ("table" as const) : /^p/i.test(m[1]) ? ("plate" as const) : ("figure" as const);
    return [{ kind, chapter: b.chapter, label: m[2].replace(/\s/g, "").replace(/-/g, "."), text: t, title: m[3] }];
  });
  if (!captions.length) none("The document has no captions.", "N2", "C1", "C2");
  expectedLabels(captions, st.chapters.length > 0).forEach((want, i) => {
    const c = captions[i];
    if (c.label !== want) add("N2", `${c.kind.replace(/^./, (x) => x.toUpperCase())} ${c.label} should be ${want}.`, c);
  });
  for (const c of captions.filter((x) => x.kind === "figure")) {
    if (!/(?:\b(1[89]|20)\d\d\b|source|author|field)/i.test(c.text)) add("FG4", "A figure does not say where it came from.", c);
  }

  // ── Mentions in the text ──
  const labels = new Set(captions.map((c) => `${c.kind} ${c.label}`));
  // A caption typed in a text box (beside a picture turned on its side) is still that figure's caption.
  for (const p of all(body, "txbxContent").flatMap((x) => all(x, "p"))) {
    const m = CAPTION.exec(oneLine(textOf(p)));
    if (m) labels.add(`${/^t/i.test(m[1]) ? "table" : /^p/i.test(m[1]) ? "plate" : "figure"} ${m[2].replace(/\s/g, "").replace(/-/g, ".")}`);
  }
  const mentioned = new Set<string>();
  for (const b of paras.filter((x) => x.region === "body" && ["body", "list"].includes(x.role))) {
    for (const m of typed(b.el).matchAll(/\b(tables?|figures?|figs?\.?|plates?)\s+(\d+(?:\.\d+)*(?:\s*(?:,|and|&|to|–|-)\s*\d+(?:\.\d+)*)*)/gi)) {
      const kind = /^t/i.test(m[1]) ? "table" : /^p/i.test(m[1]) ? "plate" : "figure";
      const ns = m[2].match(/\d+(?:\.\d+)*/g) ?? [];
      ns.forEach((n) => mentioned.add(`${kind} ${n}`));
      if (/\bto\b|–|-/.test(m[2]) && ns.length === 2 && ns.every((n) => n.includes("."))) {
        const [a, z] = ns.map((n) => n.split(".").map(Number));
        if (a[0] === z[0]) for (let k = a[1]; k <= z[1] && k < a[1] + 40; k++) mentioned.add(`${kind} ${a[0]}.${k}`);
      }
      for (const n of ns) if (captions.length && !labels.has(`${kind} ${n}`)) add("C1", `The text mentions ${kind === "table" ? "Table" : kind === "plate" ? "Plate" : "Figure"} ${n}, which is not in the document.`, b, typed(b.el).slice(Math.max(0, m.index - 40), m.index + 60));
    }
  }
  for (const c of captions) if (!mentioned.has(`${c.kind} ${c.label}`)) add("C2", `${c.kind.replace(/^./, (x) => x.toUpperCase())} ${c.label} is never mentioned in the text.`, c);

  // ── Equations ──
  const eqs = blocks.filter((b) => b.region === "body" && all(b.el, "oMath").length && (b.role === "equation" || isW(b.el, "tbl")));
  if (!eqs.length) none("The document has no Word equations on their own line.", "EQ1", "EQ2", "EQ3");
  for (const b of eqs) {
    const t = oneLine(textOf(b.el));
    const label = /\(\s*\d+(?:\.\d+)*\s*\)\s*$/.exec(t);
    if (b.role === "equation" && /\d+(\.\d+)*\)?\s*$/.test(typed(b.el).trim())) add("EQ2", "A numbered equation is not in the two-column equation line.", b);
    if (label) add("EQ3", "An equation number is in brackets.", b);
  }

  // ── Contents pages ──
  const instr = fieldCodes(body).filter((t) => /^\s*TOC\b/.test(t));
  const needToc = hasFront && st.chapters.length > 1;
  const listed = (name: string) => instr.some((t) => new RegExp(`\\\\t\\s+"[^"]*${name}`, "i").test(t));
  const main = instr.find((t) => /\\o\b/.test(t) || !/\\t\b/.test(t));
  const leader = (p: Element) => {
    const own = kid(kid(p, "pPr"), "tabs");
    const sets = [own, ...styles.chain(styleIdOf(p)).map((s) => kid(s.pPr, "tabs"))].filter(Boolean) as Element[];
    return sets.flatMap((t) => kids(t)).some((t) => ["dot", "hyphen", "underscore", "middleDot"].includes(val(t, "leader") ?? "none"));
  };
  const contents = st.blocks.filter((b) => b.role === "contents" && isW(b.el, "p"));
  const dotted = contents.filter((b) => leader(b.el) || /\.{4,}|…{2,}/.test(b.text));
  const hasTitle = (re: RegExp) => st.blocks.some((b) => re.test(b.text));
  if (!needToc && !main) none("A document this short needs no contents page.", "TOC1", "TOC2", "TOC3", "TOC4", "TOC5");
  else {
    if (!hasTitle(/^(table of )?contents$/i)) add("TOC1", "The document has no Table of Contents.");
    if (!main) add("TOC3", "The Table of Contents is typed by hand, so its page numbers cannot update.");
    else if (!/\\o\s+"1-3"/.test(main) && !/Heading 3/i.test(main)) add("TOC4", "The Table of Contents does not include the third-level headings.");
    if (dotted.length) add("TOC5", "A contents page has dotted lines.", dotted[0]);
  }
  for (const [prefix, kind, name, title] of [["LT", "table", "Table Caption", /^lists? of tables$/i], ["LF", "figure", "Figure Caption", /^lists? of figures/i]] as const) {
    if (!captions.some((c) => c.kind === kind) || !needToc) {
      none(needToc ? `The document has no ${kind} captions.` : "A document this short needs no contents pages.", `${prefix}1`, `${prefix}2`, `${prefix}3`);
      continue;
    }
    if (!hasTitle(title)) add(`${prefix}1`, `The document has no List of ${kind === "table" ? "Tables" : "Figures"}.`);
    if (!listed(name)) add(`${prefix}2`, `The List of ${kind === "table" ? "Tables" : "Figures"} is not built from the captions.`);
    if (dotted.length) add(`${prefix}3`, "A contents page has dotted lines.", dotted[0]);
  }
  if (!blocks.some((b) => b.role === "appendix") || !needToc) none("The document has no appendices to list.", "LA1", "LA2", "LA3");
  else {
    if (!hasTitle(/^lists? of appendi(x|ces)$/i)) add("LA1", "The document has no List of Appendices.");
    if (!listed("Appendix")) add("LA2", "The List of Appendices is not built from the appendix titles.");
    if (dotted.length) add("LA3", "A contents page has dotted lines.", dotted[0]);
  }

  // ── References ──
  const refs = paras.filter((b) => b.role === "reference");
  if (!refs.length) {
    if (st.chapters.length > 1) add("R1", "The document has no list of references.");
    else none("A single chapter carries no reference list.", "R1");
    none("The document has no list of references.", "R2", "R3", "R5", "R6");
  } else {
    const numbered = opts.numberedReferences || refs.some((b) => b.marker || /^\s*(\[\d+\]|\d+[.)])\s/.test(b.text));
    if (numbered || opts.law) none(opts.law ? "A law bibliography is grouped by kind of source." : "A numbered style keeps the order the works are cited in.", "R2");
    else {
      const bad = refs.find((b, i) => i > 0 && referenceKey(refs[i - 1].text).localeCompare(referenceKey(b.text)) > 0);
      if (bad) add("R2", "The references are not in alphabetical order.", bad);
    }
    for (const b of refs) if (!b.marker && Number(paraAttr(b.el, "ind", "hanging", styles) ?? 0) <= 0) add("R3", "A reference has no hanging indent.", b);
    const seen = new Map<string, Block>();
    for (const b of refs) {
      const key = referenceDuplicateKey(b.text);
      if (key.length > 20 && seen.has(key)) add("R6", "The same work is listed twice.", b);
      seen.set(key, b);
    }
  }

  // ── The words ──
  const w = opts.fidelity;
  if (!w) none("Not compared with the client's file.", "W1");
  else {
    for (const x of w.missing.slice(0, 20)) add("W1", "Words from the client's file are missing.", null, x);
    for (const x of w.added.slice(0, 20)) add("W1", "Words were added that the client did not write.", null, x);
    for (const x of w.lost) add("W1", `The finished file has lost ${x} from the client's file.`);
  }

  for (const r of ARM_RULE_LIST) {
    const rule = byId.get(r.id)!;
    const issues = found.get(r.id) ?? [];
    const why = na.get(r.id);
    out.set(r.id, result({ ...rule, layer: "formatting" }, issues, { pass: rule.title, fail: issues.length === 1 ? issues[0].message : `${issues[0]?.message ?? ""} (${issues.length} places)`, na: why }, { na: Boolean(why) && !issues.length }));
  }
  return { checks: [...out.values()], structure: st };
}

/** Every field's full code, however many runs Word split it over. */
function fieldCodes(body: Element): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const e of all(body, "fldChar", "instrText", "fldSimple")) {
    if (e.localName === "fldSimple") out.push(val(e, "instr") ?? "");
    else if (e.localName === "instrText") {
      if (stack.length) stack[stack.length - 1] += e.textContent ?? "";
    } else if (val(e, "fldCharType") === "begin") stack.push("");
    else if (val(e, "fldCharType") === "end") out.push(stack.pop() ?? "");
  }
  return out;
}
