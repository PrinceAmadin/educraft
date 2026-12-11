/**
 * The founder's own preliminary and supplementary pages, put into the complete document AS THEY ARE
 * (founder, 10 Dec 2026, EC-00010: "Upload slots, as is").
 *
 * The report HQ builds stays the base. The uploaded Word file's body goes in front of it (preliminary
 * pages: cover to contents) or after it (supplementary pages: the appendices), with everything the body
 * needs to look the same: its pictures and other linked parts, its headers and footers, its lists, the
 * styles it uses that the report does not have, its footnotes, and its own sections (page size, margins,
 * Roman numbering). Nothing in the uploaded pages is retyped, re-styled or judged.
 *
 * Where the uploaded file and the report both have a style of the same id (Heading1, Normal, TOC1…) the
 * report's own is used: the house format the pages were written to anyway, and one heading style for
 * the whole document so its table of contents reads every heading the same way. Formatting set directly
 * on the text (a centred, 14pt bold cover line) is kept exactly.
 *
 * Pure apart from JSZip: buffers in, buffer out. `check:own-pages` drives it.
 */

import JSZip from "jszip";
import { posix } from "node:path";

export type OwnPagesPlace = "front" | "back";

export class OwnPagesError extends Error {}

export const OWN_PAGES_TEXT = {
  notWord: "That file is not a Word document (.docx). Save it from Word as .docx and upload it again.",
  empty: "That Word file has no pages in it.",
  unreadable: "HQ could not read that Word file. Open it in Word, save it again as .docx and upload it again.",
} as const;

const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const T = {
  styles: `${REL_NS}/styles`,
  numbering: `${REL_NS}/numbering`,
  footnotes: `${REL_NS}/footnotes`,
  endnotes: `${REL_NS}/endnotes`,
  header: `${REL_NS}/header`,
  footer: `${REL_NS}/footer`,
};
/** Parts that belong to the document as a whole, never copied with the pages. */
const DOCUMENT_WIDE = new Set(
  ["styles", "stylesWithEffects", "numbering", "settings", "webSettings", "fontTable", "theme", "footnotes", "endnotes", "comments", "commentsExtended", "commentsIds", "commentsExtensible", "people", "customXml", "glossaryDocument", "customXmlProps"].map(
    (t) => `${REL_NS}/${t}`,
  ),
);

interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name.replace(":", "\\:")}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
}

function parseRels(xml: string | null): Rel[] {
  if (!xml) return [];
  const out: Rel[] = [];
  for (const m of xml.matchAll(/<Relationship\s[^>]*?\/?>/g)) {
    const tag = m[0];
    const id = attr(tag, "Id");
    const type = attr(tag, "Type");
    const target = attr(tag, "Target");
    if (!id || !type || target == null) continue;
    out.push({ id, type, target, external: attr(tag, "TargetMode") === "External" });
  }
  return out;
}

const escAttr = (s: string) => s.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function relTag(r: Rel): string {
  return `<Relationship Id="${r.id}" Type="${r.type}" Target="${escAttr(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`;
}

function emptyRels(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_REL_NS}"></Relationships>`;
}

/** Where a part's relationships live: word/document.xml -> word/_rels/document.xml.rels. */
function relsPathOf(part: string): string {
  return posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`);
}

/** A relationship target resolved against the part that holds it, as a path inside the package. */
function resolveTarget(fromPart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  return posix.normalize(posix.join(posix.dirname(fromPart), target));
}

async function text(zip: JSZip, path: string): Promise<string | null> {
  const f = zip.file(path);
  return f ? f.async("string") : null;
}

/** The main document part's path, from the package relationships (word/document.xml almost always). */
async function mainPart(zip: JSZip): Promise<string> {
  const rels = parseRels(await text(zip, "_rels/.rels"));
  const main = rels.find((r) => r.type.endsWith("/officeDocument"));
  return main ? resolveTarget("", main.target) : "word/document.xml";
}

interface Doc {
  zip: JSZip;
  part: string;
  xml: string;
  rels: Rel[];
}

async function openDocx(buffer: Buffer | Uint8Array): Promise<Doc> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new OwnPagesError(OWN_PAGES_TEXT.notWord);
  }
  const part = await mainPart(zip);
  const xml = await text(zip, part);
  if (!xml || !/<w:body\b/.test(xml)) throw new OwnPagesError(OWN_PAGES_TEXT.notWord);
  return { zip, part, xml, rels: parseRels(await text(zip, relsPathOf(part))) };
}

// ── The body ─────────────────────────────────────────────────────────────────

interface Body {
  /** Everything between <w:body> and the body's own last sectPr. */
  content: string;
  /** The body's last section properties (the final section's page setup), or a plain one. */
  sectPr: string;
}

function splitBody(xml: string): { head: string; body: Body; tail: string } {
  const open = /<w:body(?:\s[^>]*)?>/.exec(xml);
  const close = xml.lastIndexOf("</w:body>");
  if (!open || close < 0) throw new OwnPagesError(OWN_PAGES_TEXT.unreadable);
  const start = open.index + open[0].length;
  const inner = xml.slice(start, close);
  // The body's own sectPr is its last child; a sectPr inside a paragraph's pPr ends a section earlier.
  const trimmed = inner.replace(/\s+$/, "");
  let sectPr = "<w:sectPr/>";
  let content = inner;
  const selfClosing = /<w:sectPr(?:\s[^>]*)?\/>$/.exec(trimmed);
  if (selfClosing) {
    sectPr = selfClosing[0];
    content = trimmed.slice(0, selfClosing.index);
  } else if (trimmed.endsWith("</w:sectPr>")) {
    const at = trimmed.lastIndexOf("<w:sectPr");
    // The last opening tag before the end, provided it is not inside a pPr (then it ends with </w:pPr>…).
    if (at >= 0) {
      sectPr = trimmed.slice(at);
      content = trimmed.slice(0, at);
    }
  }
  return { head: xml.slice(0, start), body: { content, sectPr }, tail: xml.slice(close) };
}

/** Does the body hold anything a reader would see (text, a picture, a table)? */
function hasPages(content: string): boolean {
  return /<w:t(?:\s[^>]*)?>[^<]*[^\s<]|<w:drawing\b|<w:pict\b|<w:tbl\b|<w:object\b/.test(content);
}

/**
 * The content followed by a section break carrying `sectPr`. The break is put in the last paragraph's
 * own properties when it can be (no extra empty line, no stray blank page); after a table it needs a
 * paragraph of its own.
 */
function endSection(content: string, sectPr: string): string {
  const trimmed = content.replace(/\s+$/, "");
  const lastP = trimmed.lastIndexOf("<w:p>") > trimmed.lastIndexOf("<w:p ") ? trimmed.lastIndexOf("<w:p>") : trimmed.lastIndexOf("<w:p ");
  if (trimmed.endsWith("</w:p>") && lastP >= 0) {
    const para = trimmed.slice(lastP);
    // Only a plain top-level paragraph: no nested paragraph (a text box) and no section break of its own.
    if (!/<w:sectPr\b/.test(para) && para.indexOf("<w:p", 4) < 0) {
      let withBreak: string;
      if (/<w:pPr\/>/.test(para)) withBreak = para.replace("<w:pPr/>", `<w:pPr>${sectPr}</w:pPr>`);
      else if (/<w:pPr(?:\s[^>]*)?>/.test(para)) {
        const change = para.indexOf("<w:pPrChange");
        const end = para.indexOf("</w:pPr>");
        const at = change >= 0 && change < end ? change : end;
        withBreak = para.slice(0, at) + sectPr + para.slice(at);
      } else withBreak = para.replace(/^<w:p(\s[^>]*)?>/, (open) => `${open}<w:pPr>${sectPr}</w:pPr>`);
      return trimmed.slice(0, lastP) + withBreak;
    }
  }
  return `${trimmed}<w:p><w:pPr>${sectPr}</w:pPr></w:p>`;
}

// ── Namespaces ───────────────────────────────────────────────────────────────

function rootTag(xml: string, name: string): RegExpExecArray | null {
  return new RegExp(`<${name}(?:\\s[^>]*)?>`).exec(xml);
}

/** The base root, given every namespace the copied XML declares on its own root (and mc:Ignorable). */
function mergeNamespaces(baseXml: string, fromXml: string, root: string): string {
  const base = rootTag(baseXml, root);
  const from = rootTag(fromXml, root);
  if (!base || !from) return baseXml;
  let tag = base[0];
  const have = new Set([...tag.matchAll(/\sxmlns:([\w.-]+)="/g)].map((m) => m[1]));
  const add: string[] = [];
  for (const m of from[0].matchAll(/\sxmlns:([\w.-]+)="([^"]*)"/g)) {
    if (!have.has(m[1])) {
      add.push(` xmlns:${m[1]}="${m[2]}"`);
      have.add(m[1]);
    }
  }
  const ignorable = (attr(from[0], "mc:Ignorable") ?? "").split(/\s+/).filter(Boolean);
  const baseIgnorable = (attr(tag, "mc:Ignorable") ?? "").split(/\s+/).filter(Boolean);
  const merged = [...new Set([...baseIgnorable, ...ignorable.filter((p) => have.has(p))])];
  if (add.length) tag = tag.replace(/(\/?>)$/, `${add.join("")}$1`);
  if (merged.length && have.has("mc")) {
    tag = /\smc:Ignorable="/.test(tag) ? tag.replace(/\smc:Ignorable="[^"]*"/, ` mc:Ignorable="${merged.join(" ")}"`) : tag.replace(/(\/?>)$/, ` mc:Ignorable="${merged.join(" ")}"$1`);
  }
  return baseXml.slice(0, base.index) + tag + baseXml.slice(base.index + base[0].length);
}

// ── Content types ────────────────────────────────────────────────────────────

class ContentTypes {
  constructor(public xml: string) {}
  hasDefault(ext: string): boolean {
    return new RegExp(`<Default\\s[^>]*Extension="${ext}"`, "i").test(this.xml);
  }
  addDefault(ext: string, type: string) {
    if (!this.hasDefault(ext)) this.xml = this.xml.replace("</Types>", `<Default Extension="${ext}" ContentType="${escAttr(type)}"/></Types>`);
  }
  override(part: string): string | null {
    const m = new RegExp(`<Override\\s[^>]*PartName="/${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*/>`, "i").exec(this.xml);
    return m ? attr(m[0], "ContentType") : null;
  }
  addOverride(part: string, type: string) {
    if (!this.override(part)) this.xml = this.xml.replace("</Types>", `<Override PartName="/${part}" ContentType="${escAttr(type)}"/></Types>`);
  }
  defaultFor(ext: string): string | null {
    const m = new RegExp(`<Default\\s[^>]*Extension="${ext}"[^>]*/>`, "i").exec(this.xml);
    return m ? attr(m[0], "ContentType") : null;
  }
}

// ── Ids that must stay unique in the whole document ─────────────────────────

function maxNumber(xml: string, re: RegExp): number {
  let max = 0;
  for (const m of xml.matchAll(re)) max = Math.max(max, Number(m[1]) || 0);
  return max;
}

// ── The merge ────────────────────────────────────────────────────────────────

interface Copied {
  content: string;
  sectPr: string;
  notes: string[];
}

/**
 * Bring one uploaded file's body into the base package: its parts copied under new names, its ids moved
 * clear of the base's, its styles and lists added. Returns the body XML ready to put in the base.
 */
async function bringIn(base: Doc, baseCt: ContentTypes, fromBuffer: Buffer | Uint8Array, place: OwnPagesPlace, state: { docPr: number; bookmark: number }): Promise<Copied> {
  const from = await openDocx(fromBuffer);
  const fromCt = new ContentTypes((await text(from.zip, "[Content_Types].xml")) ?? "<Types></Types>");
  const { body } = splitBody(from.xml);
  if (!hasPages(body.content)) throw new OwnPagesError(OWN_PAGES_TEXT.empty);
  const notes: string[] = [];
  const tag = place === "front" ? "OwnF" : "OwnB";

  // Parts: copied once each, under a new name, with their own relationships.
  const copiedParts = new Map<string, string>();
  const headerParts: string[] = [];
  const relsByPart = new Map<string, Rel[]>();
  const baseRels = base.rels;
  let relN = 0;
  const newRelId = () => {
    let id: string;
    do id = `rId${tag}${++relN}`;
    while (baseRels.some((r) => r.id === id));
    return id;
  };

  async function copyPart(src: string): Promise<string | null> {
    const done = copiedParts.get(src);
    if (done) return done;
    const file = from.zip.file(src);
    if (!file) return null;
    const dir = posix.dirname(src);
    let dest = posix.join(dir, `${tag.toLowerCase()}-${posix.basename(src)}`);
    for (let i = 2; base.zip.file(dest); i++) dest = posix.join(dir, `${tag.toLowerCase()}${i}-${posix.basename(src)}`);
    copiedParts.set(src, dest);
    const ext = posix.extname(src).slice(1).toLowerCase();
    const override = fromCt.override(src);
    if (override) baseCt.addOverride(dest, override);
    else if (ext) {
      const def = fromCt.defaultFor(ext);
      if (def) baseCt.addDefault(ext, def);
    }
    // The part's own relationships (a footer's picture, a chart's data), copied the same way.
    const partRels = parseRels(await text(from.zip, relsPathOf(src)));
    const out: Rel[] = [];
    for (const r of partRels) {
      if (r.external) {
        out.push(r);
        continue;
      }
      const target = await copyPart(resolveTarget(src, r.target));
      if (target) out.push({ ...r, target: posix.relative(posix.dirname(dest), target) });
    }
    if (ext === "xml") {
      const xml = await file.async("string");
      // A header or footer is rewritten once the lists and styles are known (below).
      if (/<w:(?:hdr|ftr)\b/.test(xml)) headerParts.push(dest);
      base.zip.file(dest, xml);
    } else {
      base.zip.file(dest, await file.async("uint8array"));
    }
    if (out.length) {
      relsByPart.set(dest, out);
      base.zip.file(relsPathOf(dest), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_REL_NS}">${out.map(relTag).join("")}</Relationships>`);
    }
    return dest;
  }

  // The main document's relationships the body uses, moved to new ids in the base.
  const idMap = new Map<string, string>();
  const added: Rel[] = [];
  for (const r of from.rels) {
    if (DOCUMENT_WIDE.has(r.type)) continue;
    const id = newRelId();
    if (r.external) {
      idMap.set(r.id, id);
      added.push({ ...r, id });
      continue;
    }
    const target = await copyPart(resolveTarget(from.part, r.target));
    if (!target) continue;
    idMap.set(r.id, id);
    added.push({ id, type: r.type, target: posix.relative(posix.dirname(base.part), target), external: false });
  }
  base.rels.push(...added);

  // Styles the pages use that the base lacks; the base's own where both have one.
  const baseStylesPath = targetOf(base, T.styles);
  const fromStylesPath = targetOf(from, T.styles);
  const baseStyles = baseStylesPath ? await text(base.zip, baseStylesPath) : null;
  const fromStyles = fromStylesPath ? await text(from.zip, fromStylesPath) : null;
  let stylesOut = baseStyles;
  let styleRename = new Map<string, string>();
  const headerXml = (await Promise.all(headerParts.map((p) => text(base.zip, p)))).join("");
  if (baseStyles && fromStyles) ({ styles: stylesOut, rename: styleRename } = importStyles(baseStyles, fromStyles, body.content + headerXml));

  // Lists: every numbering definition, moved to ids clear of the base's.
  const baseNumPath = targetOf(base, T.numbering);
  const fromNumPath = targetOf(from, T.numbering);
  const fromNum = fromNumPath ? await text(from.zip, fromNumPath) : null;
  const numMap = new Map<string, string>();
  if (fromNum && /<w:num\b/.test(fromNum)) {
    let baseNum = baseNumPath ? await text(base.zip, baseNumPath) : null;
    if (!baseNum) {
      baseNum = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:numbering>`;
      const path = posix.join(posix.dirname(base.part), "numbering.xml");
      base.rels.push({ id: newRelId(), type: T.numbering, target: "numbering.xml", external: false });
      baseCt.addOverride(path, "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml");
      base.zip.file(path, baseNum);
    }
    const absBase = maxNumber(baseNum, /w:abstractNumId="(\d+)"/g) + 1;
    const numBase = maxNumber(baseNum, /<w:num\s[^>]*w:numId="(\d+)"/g) + 1;
    const absMap = new Map<string, string>();
    const abstracts = [...fromNum.matchAll(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g)].map((m) =>
      m[0].replace(/(<w:abstractNum\b[^>]*w:abstractNumId=")(\d+)"/, (_s, pre: string, id: string) => {
        const n = String(absBase + absMap.size);
        absMap.set(id, n);
        return `${pre}${n}"`;
      }),
    );
    const nums = [...fromNum.matchAll(/<w:num\b[^>]*>[\s\S]*?<\/w:num>/g)].map((m) =>
      m[0]
        .replace(/(<w:num\b[^>]*w:numId=")(\d+)"/, (_s, pre: string, id: string) => {
          const n = String(numBase + numMap.size);
          numMap.set(id, n);
          return `${pre}${n}"`;
        })
        .replace(/(<w:abstractNumId w:val=")(\d+)"/, (_s, pre: string, id: string) => `${pre}${absMap.get(id) ?? id}"`),
    );
    let merged = mergeNamespaces(baseNum, fromNum, "w:numbering");
    const firstNum = merged.search(/<w:num\b[\s>]/);
    const tail = merged.search(/<w:numIdMacAtCleanup\b|<\/w:numbering>/);
    if (firstNum >= 0) merged = merged.slice(0, firstNum) + abstracts.join("") + merged.slice(firstNum);
    else merged = merged.slice(0, tail) + abstracts.join("") + merged.slice(tail);
    const tail2 = merged.search(/<w:numIdMacAtCleanup\b|<\/w:numbering>/);
    merged = merged.slice(0, tail2) + nums.join("") + merged.slice(tail2);
    base.zip.file(targetOf(base, T.numbering)!, merged);
  }

  // Footnotes and endnotes: copied with new ids.
  const noteMaps: Record<"footnote" | "endnote", Map<string, string>> = { footnote: new Map(), endnote: new Map() };
  for (const kind of ["footnote", "endnote"] as const) {
    if (!new RegExp(`<w:${kind}Reference\\b`).test(body.content)) continue;
    const type = kind === "footnote" ? T.footnotes : T.endnotes;
    const fromPath = targetOf(from, type);
    const basePath = targetOf(base, type);
    const fromNotes = fromPath ? await text(from.zip, fromPath) : null;
    const baseNotes = basePath ? await text(base.zip, basePath) : null;
    if (!fromNotes || !baseNotes || !basePath) {
      notes.push(`The ${kind}s in the uploaded pages could not be carried over; their numbers stay in the text.`);
      continue;
    }
    let next = maxNumber(baseNotes, new RegExp(`<w:${kind}\\b[^>]*w:id="(\\d+)"`, "g")) + 1;
    const copied: string[] = [];
    for (const m of fromNotes.matchAll(new RegExp(`<w:${kind}\\b[^>]*>[\\s\\S]*?<\\/w:${kind}>`, "g"))) {
      const open = /^<w:[a-z]+\b[^>]*>/.exec(m[0])![0];
      if (/w:type="(?:separator|continuationSeparator|continuationNotice)"/.test(open)) continue;
      const id = attr(open, "w:id");
      if (id == null) continue;
      const n = String(next++);
      noteMaps[kind].set(id, n);
      copied.push(await rewriteText(m[0].replace(open, open.replace(/w:id="-?\d+"/, `w:id="${n}"`)), { skipNotes: true, ownRels: true }));
    }
    let merged = mergeNamespaces(baseNotes, fromNotes, `w:${kind}s`);
    merged = merged.replace(`</w:${kind}s>`, `${copied.join("")}</w:${kind}s>`);
    base.zip.file(basePath, merged);
  }

  if (stylesOut && baseStylesPath && stylesOut !== baseStyles) base.zip.file(baseStylesPath, mergeNamespaces(stylesOut, fromStyles ?? "", "w:styles"));

  /** Every id in copied XML moved to the base's: relationships, lists, notes, drawings, bookmarks. */
  async function rewriteText(xml: string, opts: { skipNotes?: boolean; ownRels?: boolean } = {}): Promise<string> {
    // A header's or footer's relationship ids are its own (kept with it): only the body's are moved.
    let out = opts.ownRels ? xml : xml.replace(/\br:(id|embed|link|pict|dm|lo|qs|cs|href)="([^"]*)"/g, (s, a: string, id: string) => (idMap.has(id) ? `r:${a}="${idMap.get(id)}"` : s));
    out = out.replace(/(<w:(?:pStyle|rStyle|tblStyle) w:val=")([^"]+)"/g, (s, pre: string, id: string) => (styleRename.has(id) ? `${pre}${styleRename.get(id)}"` : s));
    out = out.replace(/(<w:numId w:val=")(\d+)"/g, (s, pre: string, id: string) => (numMap.has(id) ? `${pre}${numMap.get(id)}"` : s));
    if (!opts.skipNotes) {
      out = out.replace(/(<w:(footnote|endnote)Reference\b[^>]*w:id=")(-?\d+)"/g, (s, pre: string, kind: "footnote" | "endnote", id: string) => {
        const n = noteMaps[kind].get(id);
        return n ? `${pre}${n}"` : s;
      });
    }
    out = out.replace(/(<wp:docPr\b[^>]*\sid=")(\d+)"/g, (_s, pre: string) => `${pre}${++state.docPr}"`);
    const bookmarkIds = new Map<string, string>();
    out = out.replace(/(<w:bookmark(?:Start|End)\b[^>]*w:id=")(\d+)"/g, (_s, pre: string, id: string) => {
      if (!bookmarkIds.has(id)) bookmarkIds.set(id, String(++state.bookmark));
      return `${pre}${bookmarkIds.get(id)}"`;
    });
    // Comments are a reader's notes, not part of the pages.
    out = out.replace(/<w:comment(?:RangeStart|RangeEnd)\b[^>]*\/>/g, "").replace(/<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:commentReference\b[^>]*\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g, "");
    return out;
  }

  for (const p of headerParts) base.zip.file(p, await rewriteText((await text(base.zip, p)) ?? "", { skipNotes: true, ownRels: true }));

  // The main relationships file, rewritten after every part is in.
  base.zip.file(relsPathOf(base.part), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_REL_NS}">${base.rels.map(relTag).join("")}</Relationships>`);
  base.xml = mergeNamespaces(base.xml, from.xml, "w:document");
  return { content: await rewriteText(body.content), sectPr: await rewriteText(body.sectPr), notes };
}

function targetOf(doc: Doc, type: string): string | null {
  const r = doc.rels.find((x) => x.type === type && !x.external);
  return r ? resolveTarget(doc.part, r.target) : null;
}

/** Style ids a stretch of XML uses directly. */
function usedStyleIds(xml: string): Set<string> {
  const ids = new Set<string>();
  for (const m of xml.matchAll(/<w:(?:pStyle|rStyle|tblStyle) w:val="([^"]+)"/g)) ids.add(m[1]);
  return ids;
}

function styleBlocks(styles: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of styles.matchAll(/<w:style\b[^>]*?(?:\/>|>[\s\S]*?<\/w:style>)/g)) {
    const id = attr(/^<w:style\b[^>]*>/.exec(m[0])?.[0] ?? "", "w:styleId");
    if (id) map.set(id, m[0]);
  }
  return map;
}

/** A style's name, lower case ("heading 2"): Word and WPS find the built-in styles by name, not by id. */
function styleName(block: string): string | null {
  const m = /<w:name w:val="([^"]+)"/.exec(block);
  return m ? m[1].trim().toLowerCase() : null;
}

/**
 * The base's styles plus each style the pages use (and what it is based on) that the base does not
 * have, and the ids the pages' references must be moved to.
 *
 * A style the base has under the same id OR the same name is the base's own: WPS saves Heading 2 under
 * the id "3", and copying it in beside the report's "Heading2" left two styles called "heading 2", so
 * WPS drew the chapters' headings in the uploaded file's blue (EC-00010, 10 Dec 2026). `rename` maps
 * such an id to the base's.
 */
export function importStyles(baseStyles: string, fromStyles: string, content: string): { styles: string; rename: Map<string, string> } {
  const have = styleBlocks(baseStyles);
  const byName = new Map<string, string>();
  for (const [id, block] of have) {
    const name = styleName(block);
    if (name && !byName.has(name)) byName.set(name, id);
  }
  const from = styleBlocks(fromStyles);
  const want = [...usedStyleIds(content)];
  const add: string[] = [];
  const rename = new Map<string, string>();
  const seen = new Set<string>();
  while (want.length) {
    const id = want.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (have.has(id)) continue;
    const block = from.get(id);
    if (!block) continue;
    const name = styleName(block);
    const same = name ? byName.get(name) : undefined;
    if (same) {
      rename.set(id, same);
      continue;
    }
    // A default style of the uploaded file must not become the report's default.
    add.push(block.replace(/\sw:default="(?:1|true|on)"/, ""));
    for (const m of block.matchAll(/<w:(?:basedOn|link|next) w:val="([^"]+)"/g)) want.push(m[1]);
  }
  // Inside the styles copied in, a reference to a renamed style follows it too.
  const moved = add.map((b) => b.replace(/(<w:(?:basedOn|link|next) w:val=")([^"]+)"/g, (s, pre: string, id: string) => (rename.has(id) ? `${pre}${rename.get(id)}"` : s)));
  return { styles: moved.length ? baseStyles.replace("</w:styles>", `${moved.join("")}</w:styles>`) : baseStyles, rename };
}

/**
 * Every text colour black, whatever a file says (founder, 10 Dec 2026: "all text must be black all the
 * time"). Each colour becomes 000000, theme colours included, and highlighting goes. Used on every
 * part of the uploaded pages and on every file the assembly finishes.
 */
export function allTextBlack(xml: string): string {
  return xml.replace(/<w:color\b[^>]*\/>/g, '<w:color w:val="000000"/>').replace(/<w:highlight\b[^>]*\/>/g, "");
}

/**
 * A quick look at an uploaded file before it is kept: a Word document with pages in it, that HQ can
 * put into a report. Throws OwnPagesError with the reason to show.
 */
export async function checkOwnPagesFile(buffer: Buffer | Uint8Array): Promise<{ paragraphs: number }> {
  const doc = await openDocx(buffer);
  const { body } = splitBody(doc.xml);
  if (!hasPages(body.content)) throw new OwnPagesError(OWN_PAGES_TEXT.empty);
  return { paragraphs: (body.content.match(/<w:p[\s>]/g) ?? []).length };
}

/**
 * The report with the uploaded pages in front of it and/or after it. The report's first section keeps
 * its own page numbering (Arabic from 1 at Chapter One), so the pages in front never shift it.
 */
export async function mergeOwnPages(report: Buffer | Uint8Array, own: { front?: Buffer | Uint8Array | null; back?: Buffer | Uint8Array | null }): Promise<{ buffer: Buffer; notes: string[] }> {
  if (!own.front && !own.back) return { buffer: Buffer.from(report), notes: [] };
  const base = await openDocx(report);
  const ctPath = "[Content_Types].xml";
  const ct = new ContentTypes((await text(base.zip, ctPath)) ?? "<Types></Types>");
  const state = {
    docPr: maxNumber(base.xml, /<wp:docPr\b[^>]*\sid="(\d+)"/g) + 1000,
    bookmark: maxNumber(base.xml, /<w:bookmarkStart\b[^>]*w:id="(\d+)"/g) + 1000,
  };
  // Headers and footers draw pictures too: their docPr ids count.
  for (const name of Object.keys(base.zip.files)) {
    if (/^word\/(?:header|footer)\d*\.xml$/.test(name)) state.docPr = Math.max(state.docPr, maxNumber((await text(base.zip, name)) ?? "", /<wp:docPr\b[^>]*\sid="(\d+)"/g) + 1000);
  }
  const notes: string[] = [];
  const front = own.front ? await bringIn(base, ct, own.front, "front", state) : null;
  const back = own.back ? await bringIn(base, ct, own.back, "back", state) : null;
  if (front) notes.push(...front.notes);
  if (back) notes.push(...back.notes);

  const { head, body, tail } = splitBody(base.xml);
  let content = body.content;
  let lastSectPr = body.sectPr;
  if (front) ({ content, sectPr: lastSectPr } = restartFirstSection(content, body.sectPr));
  if (front) content = endSection(front.content, front.sectPr) + content;
  if (back) {
    content = endSection(content, lastSectPr) + back.content;
    lastSectPr = back.sectPr;
  }
  base.zip.file(base.part, head + content + lastSectPr + tail);
  base.zip.file(ctPath, ct.xml);
  // Every text colour black, in every part (the uploaded pages' styles, footers and notes included).
  for (const name of Object.keys(base.zip.files)) {
    if (!/^word\/[^/]+\.xml$/.test(name)) continue;
    const xml = await text(base.zip, name);
    if (xml && /<w:color\b|<w:highlight\b/.test(xml)) {
      const black = allTextBlack(xml);
      if (black !== xml) base.zip.file(name, black);
    }
  }
  const buffer = await base.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buffer, notes };
}

/**
 * The report's first section restarts at page 1 (it does when HQ builds it; this makes sure a front
 * matter in Roman numerals never carries its count into Chapter One).
 */
function restartFirstSection(content: string, finalSectPr: string): { content: string; sectPr: string } {
  const fix = (sect: string) => {
    if (/<w:pgNumType\b[^>]*w:start=/.test(sect)) return sect;
    if (/<w:pgNumType\b/.test(sect)) return sect.replace(/<w:pgNumType\b/, '<w:pgNumType w:start="1"');
    if (sect.endsWith("/>") && !sect.includes("</w:sectPr>")) return sect.replace(/\/>$/, '><w:pgNumType w:start="1"/></w:sectPr>');
    return sect.replace("</w:sectPr>", '<w:pgNumType w:start="1"/></w:sectPr>');
  };
  const at = content.search(/<w:sectPr\b/);
  if (at < 0) return { content, sectPr: fix(finalSectPr) };
  const end = content.indexOf("</w:sectPr>", at);
  const self = content.slice(at).match(/^<w:sectPr\b[^>]*\/>/);
  const sect = self ? self[0] : content.slice(at, end + "</w:sectPr>".length);
  return { content: content.slice(0, at) + fix(sect) + content.slice(at + sect.length), sectPr: finalSectPr };
}
