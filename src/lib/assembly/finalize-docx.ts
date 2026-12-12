/**
 * The last step of every Word file the assembly makes (the whole report and a
 * single chapter): give the document a real default paragraph style.
 *
 * The docx library never writes a `Normal` style, so body text took its 2.0
 * spacing and justification only from the document defaults. Microsoft Word
 * honours those; WPS Office puts its own single-spaced Normal in their place,
 * so a draft opened there looked single spaced (founder, 30 Sept 2026). The
 * style carries no bold, italics, outline level or numbering, so the Word
 * reader's roles and the formatting checks read every paragraph as before.
 */

import JSZip from "jszip";

import { FYP_PROFILE, type FormatProfile } from "./format-profile";
import { prefillTocFields } from "./toc-prefill";
import { allTextBlack } from "./own-pages-merge";

/**
 * The default paragraph style for a format: the font, size, spacing and justification its body text
 * takes when a word processor supplies its own Normal. A report is Times New Roman 12pt Double
 * (480, auto); a journal paper is 10pt Single (240).
 *
 * The concatenation order is load-bearing. `check:assembly` reads `w:sz w:val="24"` and the font
 * name straight out of this string, and `check:assembly`'s golden styles.xml hash covers it, so
 * this builds the string the same way rather than through a serialiser.
 */
export function defaultParagraphStyleXml(p: FormatProfile = FYP_PROFILE): string {
  return (
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
    '<w:name w:val="Normal"/><w:qFormat/>' +
    `<w:pPr><w:spacing w:before="0" w:after="0" w:line="${p.spacing.line}" w:lineRule="auto"/><w:ind w:left="0" w:firstLine="0"/><w:jc w:val="both"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="${p.font}" w:hAnsi="${p.font}" w:eastAsia="${p.font}" w:cs="${p.font}"/><w:color w:val="000000"/><w:sz w:val="${p.size}"/><w:szCs w:val="${p.size}"/></w:rPr>` +
    "</w:style>"
  );
}

/** Times New Roman 12pt black, Double (480, auto), nothing before or after, no indent, justified. */
export const DEFAULT_PARAGRAPH_STYLE = defaultParagraphStyleXml(FYP_PROFILE);

const STYLE_OPEN = /<w:style\s[^>]*>/g;

/** The opening tag of the default paragraph style, or null (pure; the formatting checks use it too). */
export function defaultParagraphStyle(styles: string): string | null {
  for (const m of styles.matchAll(STYLE_OPEN)) {
    const tag = m[0];
    if (/w:type="paragraph"/.test(tag) && /w:default="(?:1|true|on)"/.test(tag)) {
      if (tag.endsWith("/>")) return tag;
      const end = styles.indexOf("</w:style>", m.index ?? 0);
      return end === -1 ? tag : styles.slice(m.index ?? 0, end + "</w:style>".length);
    }
  }
  return null;
}

/**
 * styles.xml with a default paragraph style. Left alone when one exists. A
 * style already called Normal (no default flag) is made the default; otherwise
 * the style is added after the document defaults and latent styles.
 */
export function withDefaultParagraphStyle(styles: string, p: FormatProfile = FYP_PROFILE): string {
  if (!styles || defaultParagraphStyle(styles)) return styles;
  const named = /<w:style\s[^>]*w:styleId="Normal"[^>]*>/.exec(styles);
  if (named && /w:type="paragraph"/.test(named[0])) {
    return styles.replace(named[0], named[0].replace(/<w:style\s/, '<w:style w:default="1" '));
  }
  for (const anchor of ["</w:latentStyles>", "</w:docDefaults>"]) {
    const at = styles.indexOf(anchor);
    if (at !== -1) return styles.slice(0, at + anchor.length) + defaultParagraphStyleXml(p) + styles.slice(at + anchor.length);
  }
  const open = /<w:styles(?:\s[^>]*)?>/.exec(styles);
  if (!open) return styles;
  const at = (open.index ?? 0) + open[0].length;
  return styles.slice(0, at) + defaultParagraphStyleXml(p) + styles.slice(at);
}

/** A style's own line spacing from styles.xml (following basedOn), else the default paragraph style's. */
export function styleLineReader(styles: string, fallback: number): (styleId: string | null) => number {
  const block = (id: string) => {
    const at = styles.indexOf(`w:styleId="${id.replace(/[^\w-]/g, "")}"`);
    if (at === -1) return null;
    const end = styles.indexOf("</w:style>", at);
    return styles.slice(at, end === -1 ? undefined : end);
  };
  const cache = new Map<string, number>();
  const lineFor = (id: string, depth = 0): number => {
    if (cache.has(id)) return cache.get(id)!;
    const b = block(id);
    const own = b ? /<w:spacing[^>]*w:line="(\d+)"/.exec(b)?.[1] : undefined;
    const parent = b ? /<w:basedOn w:val="([^"]+)"/.exec(b)?.[1] : undefined;
    const v = own ? Number(own) : parent && depth < 6 ? lineFor(parent, depth + 1) : fallback;
    cache.set(id, v);
    return v;
  };
  return (id) => (id ? lineFor(id) : fallback);
}

/**
 * Packed .docx bytes with the default paragraph style in place and every empty TOC field given
 * estimated entries (toc-prefill.ts), so the contents page is never blank before fields update.
 */
export async function finalizeDocx(buffer: Buffer | Uint8Array, p: FormatProfile = FYP_PROFILE): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file("word/styles.xml");
  if (!file) return Buffer.from(buffer);
  const styles = await file.async("string");
  const fixed = withDefaultParagraphStyle(styles, p);
  let changed = fixed !== styles;
  if (changed) zip.file("word/styles.xml", fixed);
  const docFile = zip.file("word/document.xml");
  if (docFile) {
    const doc = await docFile.async("string");
    const filled = prefillTocFields(doc, {
      styleLine: styleLineReader(fixed, p.spacing.line),
      headingStyles: { Heading1: 1, Heading2: 2, Heading3: 3, AppendixHeading: 1 },
      captions: { table: "TableCaption", figure: "FigureCaption", plate: "PlateCaption", appendix: "AppendixHeading" },
    });
    if (filled !== doc) {
      zip.file("word/document.xml", filled);
      changed = true;
    }
  }
  // Every text colour black, hardcoded (founder, 10 Dec 2026): nothing the build or a chapter carries
  // can print in colour.
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/[^/]+\.xml$/.test(name)) continue;
    const xml = await zip.file(name)!.async("string");
    if (!/<w:color\b|<w:highlight\b/.test(xml)) continue;
    const black = allTextBlack(xml);
    if (black !== xml) {
      zip.file(name, black);
      changed = true;
    }
  }
  if (!changed) return Buffer.from(buffer);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
