/**
 * Morph on every slide (the standard, §4.8): pptxgenjs writes no transitions,
 * so the built file is opened and each slide gets the Morph transition with a
 * Fade fallback for older PowerPoint. Content appears instantly: no
 * `<p:timing>` (build animation) is ever added, and any found is removed.
 *
 * Server only (jszip).
 */

import { createHash } from "node:crypto";
import JSZip from "jszip";

export const MORPH_DURATION_MS = 900;

export const MORPH_XML =
  `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
  `<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">` +
  `<p:transition xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" spd="slow" p14:dur="${MORPH_DURATION_MS}">` +
  `<p159:morph option="byObject"/></p:transition>` +
  `</mc:Choice>` +
  `<mc:Fallback>` +
  `<p:transition xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" spd="slow" p14:dur="${MORPH_DURATION_MS}"><p:fade/></p:transition>` +
  `</mc:Fallback>` +
  `</mc:AlternateContent>`;

/**
 * Puts the transition where the schema wants it: after `p:clrMapOvr` and
 * before `p:timing` / `p:extLst` (CT_Slide order), i.e. just before whichever
 * of those closes the slide. Idempotent.
 */
export function withMorph(slideXml: string): string {
  let xml = slideXml.replace(/<p:timing>[\s\S]*?<\/p:timing>/g, "").replace(/<p:timing\/>/g, "");
  if (xml.includes("p159:morph")) return xml;
  xml = xml.replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<p:transition[\s\S]*?<\/mc:AlternateContent>/g, "").replace(/<p:transition[\s\S]*?<\/p:transition>|<p:transition[^>]*\/>/g, "");
  const ext = xml.indexOf("<p:extLst>", xml.lastIndexOf("</p:cSld>"));
  if (ext >= 0) return xml.slice(0, ext) + MORPH_XML + xml.slice(ext);
  const end = xml.lastIndexOf("</p:sld>");
  if (end < 0) throw new Error("Not a slide part.");
  return xml.slice(0, end) + MORPH_XML + xml.slice(end);
}

/**
 * pptxgenjs writes a fresh copy of a picture for every slide that uses it (the
 * backdrop and the rings are on every slide). Identical media are folded into
 * one file and every slide's relationship pointed at it, so a deck stays light.
 */
async function dedupeMedia(zip: JSZip): Promise<void> {
  const media = Object.keys(zip.files).filter((p) => /^ppt\/media\/[^/]+$/.test(p));
  const keep = new Map<string, string>(); // hash -> kept name
  const rename = new Map<string, string>(); // dropped name -> kept name
  for (const p of media.sort()) {
    const bytes = await zip.file(p)!.async("uint8array");
    const h = createHash("sha1").update(bytes).digest("hex") + pathExt(p);
    const name = p.slice("ppt/media/".length);
    const kept = keep.get(h);
    if (kept) {
      rename.set(name, kept);
      zip.remove(p);
    } else keep.set(h, name);
  }
  if (!rename.size) return;
  const rels = Object.keys(zip.files).filter((p) => /^ppt\/(slides|slideLayouts|slideMasters|notesSlides)\/_rels\/[^/]+\.rels$/.test(p));
  for (const r of rels) {
    const xml = await zip.file(r)!.async("string");
    const next = xml.replace(/Target="\.\.\/media\/([^"]+)"/g, (m, f: string) => (rename.has(f) ? `Target="../media/${rename.get(f)}"` : m));
    if (next !== xml) zip.file(r, next);
  }
}

function pathExt(p: string): string {
  const i = p.lastIndexOf(".");
  return i >= 0 ? p.slice(i).toLowerCase() : "";
}

export async function injectMorph(pptx: Buffer | Uint8Array): Promise<Buffer> {
  const zip = await JSZip.loadAsync(pptx);
  const slides = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  for (const p of slides) {
    const xml = await zip.file(p)!.async("string");
    zip.file(p, withMorph(xml));
  }
  await dedupeMedia(zip);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** For the checks: does every slide carry Morph and no build animation? */
export async function morphReport(pptx: Buffer | Uint8Array): Promise<{ slides: number; withMorph: number; withTiming: number }> {
  const zip = await JSZip.loadAsync(pptx);
  const slides = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  let withMorphN = 0;
  let withTiming = 0;
  for (const p of slides) {
    const xml = await zip.file(p)!.async("string");
    if (xml.includes("p159:morph")) withMorphN++;
    if (xml.includes("<p:timing")) withTiming++;
  }
  return { slides: slides.length, withMorph: withMorphN, withTiming };
}
