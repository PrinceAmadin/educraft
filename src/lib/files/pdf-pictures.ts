/**
 * Pictures shrunk to the size they print at, for the PDF copy only (the stored Word or PowerPoint file never
 * changes). The free converter (Render, 512 MB) ran out of memory on the complete projects of EC-00002,
 * EC-00010 and EC-00032 (19 Dec 2026): 44 screenshots of up to 3480 x 2340 pixels, 83 megapixels opened at
 * once, though each prints a few inches wide. At 200 dpi of its printed size a picture looks the same on
 * paper and on screen, and that report converted.
 */
import JSZip from "jszip";
import sharp from "sharp";

/** Print quality first; the lower value is the second try when the converter still runs out of memory. */
export const PDF_PICTURE_DPI = 200;
export const PDF_PICTURE_DPI_LOW = 120;

const EMU_PER_INCH = 914_400;

/** Every picture's largest printed size in pixels at `dpi`, by its path in the package. */
export function picturePrintSizes(parts: { path: string; xml: string; rels: string | null }[], dpi: number): Map<string, { w: number; h: number }> {
  const sizes = new Map<string, { w: number; h: number }>();
  for (const part of parts) {
    if (!part.rels) continue;
    const dir = part.path.slice(0, part.path.lastIndexOf("/"));
    const targets = new Map<string, string>();
    for (const m of part.rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
      const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
      if (id && target && !/TargetMode="External"/.test(m[0])) targets.set(id, resolvePath(dir, target));
    }
    // One drawing (Word) or one picture (PowerPoint) at a time, so a size is never paired with another picture.
    for (const block of part.xml.matchAll(/<w:drawing\b[\s\S]*?<\/w:drawing>|<p:pic\b[\s\S]*?<\/p:pic>/g)) {
      const ext = /<(?:wp:extent|a:ext)\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(block[0]);
      const embed = /\br:embed="([^"]+)"/.exec(block[0])?.[1];
      const target = embed ? targets.get(embed) : undefined;
      if (!ext || !target) continue;
      const w = (Number(ext[1]) / EMU_PER_INCH) * dpi;
      const h = (Number(ext[2]) / EMU_PER_INCH) * dpi;
      const was = sizes.get(target);
      sizes.set(target, { w: Math.max(w, was?.w ?? 0), h: Math.max(h, was?.h ?? 0) });
    }
  }
  return sizes;
}

function resolvePath(dir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = dir.split("/");
  for (const seg of target.split("/")) {
    if (seg === "..") out.pop();
    else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
}

/**
 * The same document with every picture larger than its printed size at `dpi` scaled down (same format, same
 * name, so nothing else in the package changes). Returns the bytes unchanged when nothing needs it or the
 * file cannot be read: the converter then gets the original, as before.
 */
export async function shrinkPicturesForPdf(bytes: Uint8Array, dpi: number): Promise<Uint8Array> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return bytes;
  }
  const xmlPaths = Object.keys(zip.files).filter((p) => /^(word|ppt\/slides|ppt\/slideLayouts|ppt\/slideMasters)\/[^/]+\.xml$/.test(p));
  const parts = await Promise.all(
    xmlPaths.map(async (path) => {
      const relsPath = `${path.slice(0, path.lastIndexOf("/"))}/_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`;
      return { path, xml: await zip.file(path)!.async("string"), rels: (await zip.file(relsPath)?.async("string")) ?? null };
    }),
  );
  const sizes = picturePrintSizes(parts, dpi);
  let changed = false;
  for (const [path, want] of sizes) {
    const entry = zip.file(path);
    if (!entry || !/\.(png|jpe?g)$/i.test(path)) continue;
    try {
      const input = await entry.async("nodebuffer");
      const meta = await sharp(input).metadata();
      if (!meta.width || !meta.height) continue;
      const scale = Math.min(1, want.w / meta.width, want.h / meta.height);
      // Small gains are not worth a re-encode.
      if (scale > 0.8) continue;
      const img = sharp(input).resize(Math.max(1, Math.round(meta.width * scale)), Math.max(1, Math.round(meta.height * scale)));
      const out = /\.png$/i.test(path) ? await img.png({ compressionLevel: 9 }).toBuffer() : await img.jpeg({ quality: 88 }).toBuffer();
      zip.file(path, out);
      changed = true;
    } catch {
      // A picture sharp cannot read stays as it is.
    }
  }
  if (!changed) return bytes;
  return new Uint8Array(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
}
