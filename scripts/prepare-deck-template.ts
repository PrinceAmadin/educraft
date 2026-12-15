/**
 * Turns one of EduCraft's own PowerPoint templates into a clean base file under
 * assets/deck-templates: only the mapped slides, no notes, no tags, no stock
 * photographs (each is a one-pixel grey, so one can never reach a client), and
 * plain English shape names. The original is never changed.
 *
 *   npx tsx scripts/prepare-deck-template.ts general "<original.pptx>"
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { NS, PptxPackage, all, children, parseXml, toXml } from "../src/lib/presentation/template/package";
import { TEMPLATES } from "../src/lib/presentation/template/registry";

const ENGLISH: Record<string, string> = { sp: "Text", pic: "Picture", graphicFrame: "Content", cxnSp: "Line", grpSp: "Group" };

async function main() {
  const [key, original] = process.argv.slice(2);
  const tpl = TEMPLATES[key];
  if (!tpl || !original) throw new Error("Usage: prepare-deck-template.ts <key> <original.pptx>");
  const pkg = await PptxPackage.open(fs.readFileSync(original));
  const slides = pkg.slides();
  const made = pkg.arrange(Object.keys(tpl.index).map(Number).sort((a, b) => a - b).map((n) => slides[n - 1]));
  const grey = new Uint8Array(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#D5DAE1" } }).png().toBuffer());
  const placeholder = pkg.addMedia("grey", grey, "png");
  const mapped = new Map<string, Set<number>>();
  for (const l of tpl.layouts) {
    const part = made[tpl.index[l.slide] - 1];
    const ids = mapped.get(part) ?? new Set<number>();
    [...l.photos, ...(l.frame ? [l.frame.pic] : [])].forEach((i) => ids.add(i));
    mapped.set(part, ids);
  }
  for (const part of made) {
    const doc = parseXml(pkg.text(part));
    for (const el of all(doc, NS.p, "custDataLst")) el.parentNode!.removeChild(el);
    for (const el of all(doc, NS.p, "timing")) el.parentNode!.removeChild(el);
    for (const el of all(doc, NS.p, "cNvPr")) {
      const id = Number(el.getAttribute("id"));
      const shape = el.parentNode!.parentNode as Element;
      el.setAttribute("name", `${ENGLISH[shape.localName] ?? "Shape"} ${id}`);
      for (const a of ["descr", "title"]) el.removeAttribute(a);
      for (const x of children(el)) el.removeChild(x);
    }
    const rels = pkg.relsOf(part);
    const photoRels = new Set<string>();
    for (const blip of all(doc, NS.a, "blip")) {
      const ext = blip.getAttributeNS(NS.r, "embed");
      if (!ext) continue;
      photoRels.add(ext);
      for (const x of children(blip)) blip.removeChild(x);
    }
    pkg.setRels(
      part,
      rels
        .filter((r) => !/\/(tags|notesSlide|comments)$/.test(r.type))
        .map((r) => (photoRels.has(r.id) ? { ...r, target: placeholder } : r)),
    );
    pkg.set(part, toXml(doc), "application/vnd.openxmlformats-officedocument.presentationml.slide+xml");
  }
  // Tags and notes hang off the presentation, the master and the layouts too.
  for (const owner of pkg.names().filter((n) => /^ppt\/(presentation|slideMasters\/[^/]+|slideLayouts\/[^/]+|charts\/[^/]+)\.?.*xml$/.test(n))) {
    if (!pkg.relsOf(owner).some((r) => /\/(tags|notesMaster|commentAuthors)$/.test(r.type))) continue;
    const doc = parseXml(pkg.text(owner));
    for (const tag of ["custDataLst", "notesMasterIdLst"]) for (const el of all(doc, NS.p, tag)) el.parentNode!.removeChild(el);
    pkg.set(owner, toXml(doc));
    pkg.setRels(owner, pkg.relsOf(owner).filter((r) => !/\/(tags|notesMaster|commentAuthors)$/.test(r.type)));
  }
  // The original author, company and thumbnail do not belong in a client's file.
  pkg.setRels("", pkg.relsOf("").filter((r) => !/(thumbnail|custom-properties|extended-properties)$/.test(r.type)));
  const out = path.join("assets", "deck-templates", tpl.file);
  const buf = await pkg.save();
  fs.writeFileSync(out, buf);
  console.log(out, `${(buf.length / 1024).toFixed(0)} KB`, `${made.length} slides`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
