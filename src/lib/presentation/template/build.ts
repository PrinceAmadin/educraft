/**
 * Builds a deck on one of EduCraft's own templates: each planned slide takes
 * the template slide that suits it, its words go into the template's own text
 * boxes, photographs into its photo shapes, and diagrams, tables, charts and
 * equations are native and editable. Whatever a slide does not use is removed
 * with it, so no placeholder text or stock picture can reach a client.
 *
 * Server only.
 */

import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { withMorph } from "../inject-morph";
import type { CoverSlide, SlideSpec } from "../slide-types";
import { chartWorkbook, chartXml } from "./chart";
import { chooseLayouts, EQ_H, EQ_SIZE, eqNeeds, LEAD_SIZE, paraBox, pointsBox, sourceBox, type Content } from "./choose";
import { diagramShapes, layDiagram } from "./diagram";
import { BODY_MIN, fitRegion, fitText } from "./fit";
import { NS, PptxPackage, all, child, children, escapeXml, parseXml, toXml } from "./package";
import { heightOf, widthOf } from "./measure";
import { runs, SlideShapes } from "./shapes";
import type { DeckTemplate, Rect, Region, TemplateLayout } from "./types";

export interface DeckPicture {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
  /** "Photo: Name, Pexels", shown small when the licence asks for it. */
  credit?: string;
  alt?: string;
}

export interface TemplateDeckInput {
  template: DeckTemplate;
  slides: readonly SlideSpec[];
  /** The report's pictures by key. */
  media: ReadonlyMap<string, DeckPicture>;
  /** Topic photographs by the slide's `photo` words ("*" for the cover). Never the template's own. */
  photos: ReadonlyMap<string, readonly DeckPicture[]>;
  logo?: DeckPicture;
  /** The deck's main colour; the template's own when left out. */
  accent?: string;
  title: string;
  author: string;
}

export interface TemplateDeck {
  buffer: Buffer;
  slides: { layout: string; family: string; title: string; content: Content; photos: string[] }[];
  /** What a person should look at: text set below the normal size, a title too long. */
  notes: string[];
}

const W = 12192000 / 914400;
/** What the template's own sample text looks like; none of it may leave with a deck. */
export const SAMPLE = /^(your title here|the title goes here|title|click here to add text|presentations are communication tools.*|\d\d[、.]?|\d\d%)$/i;

const ink = (v: "light" | undefined) => (v ? "bg1" : undefined);
const fileFor = (t: DeckTemplate) => path.join(process.cwd(), "assets", "deck-templates", t.file);
const extFor = (mime: string) => (/jpe?g/.test(mime) ? "jpeg" : /gif/.test(mime) ? "gif" : "png");
const textOf = (el: Element) => all(el, NS.a, "t").map((t) => t.textContent ?? "").join("").trim();
const idOf = (el: Element) => Number(all(el, NS.p, "cNvPr")[0]?.getAttribute("id"));

/** A picture whole inside a box, centred. */
function contain(size: { width: number; height: number }, [x, y, w, h]: Rect): Rect {
  const k = Math.min(w / size.width, h / size.height);
  return [x + (w - size.width * k) / 2, y + (h - size.height * k) / 2, size.width * k, size.height * k];
}

type PicRel = (key: string, pic: DeckPicture) => Promise<string>;

export async function buildTemplateDeck(input: TemplateDeckInput): Promise<TemplateDeck> {
  const { template: tpl, media } = input;
  const notes: string[] = [];

  // A slide's own photograph first, then the ones found for its words. Each is shown once in a deck.
  const named = new Map([...input.photos].map(([words, list]) => [words, list.map((pic, i) => ({ key: `photo:${words}:${i}`, pic }))]));
  const picOf = new Map([...named.values()].flat().map((p) => [p.key, p.pic]));
  const taken = new Set<string>();
  const front = ["cover", "contents", "closing"];
  const photosFor = (c: Content): string[] => {
    const words = front.includes(c.spec.kind) ? "*" : "photo" in c.spec ? c.spec.photo : undefined;
    const found = ((words && named.get(words)) || []).map((p) => p.key);
    const unused = found.filter((k) => !taken.has(k));
    // With only one to go round, the closing slide returns to the cover's photograph.
    const mine = c.spec.kind === "closing" && !unused.length ? found.slice(0, 1) : unused;
    // Enough is left for the closing slide: an outline without a photograph still reads well, a closing one does not.
    const free = c.spec.kind === "contents" ? mine.slice(1) : mine;
    return [...(c.ownPhoto && media.has(c.ownPhoto.key) && !taken.has(c.ownPhoto.key) ? [c.ownPhoto.key] : []), ...free];
  };
  const chosen = chooseLayouts(tpl, input.slides, { photosFor, take: (keys) => keys.forEach((k) => taken.add(k)), sizes: media });

  const pkg = await PptxPackage.open(fs.readFileSync(fileFor(tpl)));
  if (input.accent) recolour(pkg, input.accent);
  const base = pkg.slides();
  const parts = pkg.arrange(chosen.map((c) => base[tpl.index[c.layout.slide] - 1]));

  const picRel = async (part: string, key: string, pic: DeckPicture, photo = false, mirrored = false): Promise<string> => {
    let { data, mime } = pic;
    // Photographs are brought down to screen size; the report's own drawings are left exactly as they are.
    if (photo || data.byteLength > 3_000_000) {
      const alpha = (await sharp(data).metadata()).hasAlpha;
      const img = sharp(data).rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).flop(mirrored);
      data = new Uint8Array(alpha ? await img.png().toBuffer() : await img.jpeg({ quality: 84 }).toBuffer());
      mime = alpha ? "image/png" : "image/jpeg";
    }
    return pkg.addRel(part, "image", pkg.addMedia(mirrored ? `${key}:mirrored` : key, data, extFor(mime)));
  };

  for (let i = 0; i < chosen.length; i++) {
    const part = parts[i];
    const { content: c, layout: l } = chosen[i];
    const s = new SlideShapes(parseXml(pkg.text(part)));
    const rel: PicRel = (k, p) => picRel(part, k, p);
    for (const id of l.drop ?? []) s.remove(id);
    for (const [id, box] of Object.entries(l.move ?? {})) s.place(s.get(Number(id)), box);
    const originals = children(s.tree);

    const credits: string[] = [];
    for (let k = 0; k < l.photos.length; k++) {
      const key = chosen[i].photos[k];
      if (!key) {
        s.colourIn(s.get(l.photos[k]));
        continue;
      }
      const p = { key, pic: (picOf.get(key) ?? media.get(key))! };
      const shape = s.get(l.photos[k]);
      // A flipped template shape would show the photograph back to front, so the photograph is flipped to meet it.
      const mirrored = all(shape, NS.a, "xfrm")[0]?.getAttribute("flipH") === "1";
      s.picture(shape, await picRel(part, p.key, p.pic, true, mirrored), p.pic, p.pic.alt ?? c.ownPhoto?.caption ?? "");
      if (p.pic.credit) credits.push(p.pic.credit);
    }

    if (c.spec.kind === "cover") await cover(s, l, c.spec, input, rel);
    else {
      if (l.title) titleOf(s, l, c, notes);
      const src = sourceBox(l, c.source);
      if (src) s.textBox("References", src, [c.source!], { size: 12, color: "595959" });
      switch (c.role) {
        case "points":
        case "contents":
          points(s, l, c, notes, originals);
          break;
        case "statement":
          statement(s, l, c, notes);
          break;
        case "closing":
          closing(s, l, c);
          break;
        case "figure":
          await figure(s, l, c, media, notes, rel, originals);
          break;
        case "wide":
          await wide(s, c, media, rel, notes);
          break;
        case "table":
          table(s, l, c, notes);
          break;
        case "chart":
          await chart(s, l, c, pkg, part);
          break;
        default:
          break;
      }
      const shapes = originals.filter((el) => el.parentNode && el.localName === "sp" && !l.photos.includes(idOf(el)));
      furniture(s, l, i + 1, credits, shapes, c.ownPhoto?.caption);
      if (input.logo) await logo(s, l, input.logo, rel, shapes);
    }
    // Last look: an empty placeholder or a sample sentence never leaves with the file.
    for (const el of originals) {
      if (!el.parentNode || el.localName !== "sp") continue;
      const text = textOf(el);
      if (SAMPLE.test(text) || (!text && all(el, NS.p, "ph").length)) el.parentNode.removeChild(el);
    }
    pkg.set(part, withMorph(toXml(s.doc)));
  }
  pkg.set(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(input.title)}</dc:title><dc:creator>${escapeXml(input.author)}</dc:creator></cp:coreProperties>`,
  );
  return {
    buffer: await pkg.save(),
    slides: chosen.map((x) => ({ layout: x.layout.id, family: x.layout.family, title: x.content.title, content: x.content, photos: x.photos })),
    notes,
  };
}

/** A colour mixed towards white (or black, below zero). */
function mix(hex: string, towards: number): string {
  const to = towards >= 0 ? 255 : 0;
  return [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16))
    .map((v) => Math.round(v + (to - v) * Math.abs(towards)).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** The template's main colour becomes the deck's, and its side colours shades of it: the theme changes, no shape is touched. */
function recolour(pkg: PptxPackage, colour: string): void {
  const hex = colour.replace("#", "").toUpperCase();
  const set: Record<string, string> = { accent1: hex, accent4: mix(hex, 0.3), accent5: mix(hex, -0.35), accent6: mix(hex, 0.5) };
  for (const name of pkg.names().filter((n) => /^ppt\/theme\/theme\d+\.xml$/.test(n))) {
    let xml = pkg.text(name);
    for (const [k, v] of Object.entries(set)) xml = xml.replace(new RegExp(`(<a:${k}>)[\\s\\S]*?(</a:${k}>)`), `$1<a:srgbClr val="${v}"/>$2`);
    pkg.set(name, xml);
  }
}

function titleOf(s: SlideShapes, l: TemplateLayout, c: Content, notes: string[]): void {
  const t = l.title!;
  const el = s.get(t.id);
  const box = t.box ?? s.box(el);
  s.place(el, box);
  const size = fitText([c.title], box[2], box[3], t.size ?? 32, 22, true);
  if (!size) notes.push(`The title "${c.title}" is long for its slide.`);
  s.write(el, [c.title], { size: size ?? 22, bold: true, align: t.align ?? "l", anchor: box[3] > 1.5 ? "ctr" : "b", color: ink(t.ink) ?? "tx1" });
  s.rename(el, "Title");
}

const fillOf = (el: Element) => children(child(el, "spPr") ?? el).find((e) => e.localName === "solidFill" || e.localName === "gradFill");
const filled = (el: Element): boolean => Boolean(fillOf(el));
/** The template's coloured shape lying under a box, if any. */
function under(s: SlideShapes, shapes: readonly Element[], [x, y, w, h]: Rect): Element | undefined {
  return shapes.find((el) => {
    if (!filled(el)) return false;
    const b = s.box(el);
    return b[0] < x + w && b[0] + b[2] > x && b[1] < y + h && b[1] + b[3] > y;
  });
}

type Role = "num" | "head" | "text" | "card";

function points(s: SlideShapes, l: TemplateLayout, given: Content, notes: string[], originals: readonly Element[]): void {
  const r = l.region!;
  // Steps and objectives keep their numbers on a layout that has no number shapes.
  const c =
    given.ordered && r.proto.num === undefined
      ? { ...given, items: given.items.map((it, i) => (it.head ? { ...it, head: `${given.startAt + i}. ${it.head}` } : { ...it, text: it.text.map((t, k) => (k ? t : `${given.startAt + i}. ${t}`)) })) }
      : given;
  const { box, leadH } = pointsBox(l, c);
  let fit = fitRegion(r, c.items, box, { stats: c.stats });
  if (!fit) {
    fit = fitRegion(r, c.items, box, { stats: c.stats, min: 10 });
    notes.push(`"${c.title}" is set below the normal text size; shorten a point.`);
  }
  if (!fit) throw new Error(`"${c.title}" does not fit its slide.`);
  if (c.lead) s.textBox("Lead", [r.box[0], r.box[1], r.box[2], leadH - 0.2], [c.lead], { size: LEAD_SIZE, bold: true, color: ink(r.ink) ?? "accent1" });

  const proto: Partial<Record<Role, Element>> = {};
  const at: Partial<Record<Role, Rect>> = {};
  for (const k of ["num", "head", "text", "card"] as const) {
    const id = r.proto[k];
    if (id === undefined) continue;
    proto[k] = s.get(id);
    at[k] = s.box(proto[k]!);
  }
  const left = Math.min(at.num?.[0] ?? Infinity, at.card?.[0] ?? Infinity);
  const gutter = proto.num ? (r.gutter ?? 0) : 0;
  const numSize = proto.num ? Number(all(proto.num, NS.a, "rPr")[0]?.getAttribute("sz") ?? 2000) / 100 : 0;
  const align = r.align ?? "l";
  const light = ink(r.ink);
  const row = r.flow === "rows";
  const pad = proto.card ? (r.pad ?? 0.16) : 0;

  c.items.forEach((it, i) => {
    const b = fit!.items[i];
    if (proto.card) {
      const el = s.copy(proto.card);
      const dx = at.card![0] - left;
      s.place(el, [b.x + dx, b.y, b.w - dx, b.h]);
      s.rename(el, `Panel ${i + 1}`);
    }
    const tx = b.x + (row ? gutter : 0);
    const tw = b.w - (row ? gutter : 0) - (pad ? 0.35 : 0);
    const block = b.headH + b.textH;
    const nh = at.num?.[3] ?? 0;
    // Beside its number, a short point is centred on it; a long one starts level with it.
    const numY = row && (pad > 0 || block <= nh) ? b.y + (b.h - nh) / 2 : b.y;
    let y = b.y;
    if (row && pad) y = b.y + (b.h - block) / 2;
    else if (row && gutter && block < nh) y = numY + (nh - block) / 2;
    if (proto.num) {
      const el = s.copy(proto.num);
      s.place(el, [b.x + (row && at.card ? at.num![0] - left : 0), numY, at.num![2], nh]);
      s.write(el, [String(c.startAt + i).padStart(2, "0")], { size: Math.min(numSize, 44), align: "ctr", anchor: "ctr", color: filled(el) ? "bg1" : "accent1" });
      s.rename(el, `Number ${i + 1}`);
    }
    if (it.head) {
      const hx = !row && gutter ? b.x + gutter : tx;
      const hb: Rect = [hx, y, !row ? tw - gutter : tw, b.headH];
      const o = { size: fit!.headSize, bold: true, align, anchor: row ? ("t" as const) : gutter ? ("ctr" as const) : ("b" as const), color: light ?? "accent1" };
      const el = proto.head ? s.copy(proto.head) : s.textBox("Heading", hb, [it.head], o);
      if (proto.head) {
        s.place(el, hb);
        s.write(el, [it.head], o);
      }
      s.rename(el, `Heading ${i + 1}`);
    }
    if (it.text.length) {
      const bulleted = it.text.length > 1;
      const tb: Rect = [tx, y + b.headH, tw, b.textH];
      const o = { size: fit!.size, bold: false, align, bullet: bulleted, after: bulleted ? 4 : 0, color: light ?? "tx1" };
      const el = proto.text ? s.copy(proto.text) : s.textBox("Text", tb, it.text, o);
      if (proto.text) {
        s.place(el, tb);
        s.write(el, it.text, o);
      }
      s.rename(el, `Point ${i + 1}`);
    }
  });
  clearSamples(s, l, proto, originals);
  if (c.equation) s.equation([r.box[0], Math.min(fit.bottom + 0.35, box[1] + box[3] + 0.3), Math.min(r.box[2], Math.max(eqNeeds(c.equation), 4.2)), EQ_H], c.equation, EQ_SIZE);
}

/** The template's own points go once the copies are in: their sample words, and the numbers and panels beside them. */
function clearSamples(s: SlideShapes, l: TemplateLayout, proto: Partial<Record<Role, Element>>, originals: readonly Element[]): void {
  const look = (el: Element) => {
    const b = s.box(el);
    return `${all(el, NS.a, "prstGeom")[0]?.getAttribute("prst") ?? "custom"}:${b[2].toFixed(1)}:${b[3].toFixed(1)}`;
  };
  const looks = new Set([proto.card, proto.num].filter((e): e is Element => Boolean(e)).map(look));
  const keep = new Set<number | undefined>([l.title?.id, ...l.photos, ...Object.keys(l.move ?? {}).map(Number)]);
  const mine = Object.values(proto);
  for (const el of originals) {
    if (!el.parentNode || el.localName !== "sp" || keep.has(idOf(el))) continue;
    const text = textOf(el);
    if (mine.includes(el) || SAMPLE.test(text) || (!text && looks.has(look(el)))) el.parentNode.removeChild(el);
  }
}

function statement(s: SlideShapes, l: TemplateLayout, c: Content, notes: string[]): void {
  const p = l.para!;
  const box = paraBox(l, c);
  const paras = c.statement!;
  const size = fitText(paras, box[2], box[3], p.size.max, p.size.min);
  if (!size) notes.push(`"${c.title}" is set below the normal text size; shorten it.`);
  const z = size ?? fitText(paras, box[2], box[3], p.size.min, 14) ?? 14;
  if (p.head) s.remove(p.head);
  const o = { size: z, bold: false, after: Math.round(z * 0.5), anchor: p.ink ? ("ctr" as const) : ("t" as const), color: ink(p.ink) ?? "tx1" };
  if (!p.text) {
    s.textBox("Statement", box, paras, o);
    return;
  }
  const el = s.get(p.text);
  s.place(el, box);
  s.write(el, paras, o);
  s.rename(el, "Statement");
}

function closing(s: SlideShapes, l: TemplateLayout, c: Content): void {
  const line = c.spec.kind === "closing" ? c.spec.line : undefined;
  const p = l.para!;
  if (!line) {
    s.remove(p.text);
    return;
  }
  const el = s.get(p.text);
  s.place(el, p.box);
  s.write(el, line.split("\n"), { size: p.size.max, bold: false, color: ink(p.ink) ?? "tx1" });
  s.rename(el, "Closing line");
}

async function cover(s: SlideShapes, l: TemplateLayout, spec: CoverSlide, input: TemplateDeckInput, rel: PicRel): Promise<void> {
  const t = l.title!;
  const [x, y, w, h] = t.box!;
  const school = spec.institution?.split("\n") ?? [];
  if (input.logo) s.addPicture("School logo", await rel("logo", input.logo), contain(input.logo, [x, 0.4, 0.85, 0.95]), "School logo");
  const sx = input.logo ? x + 1.05 : x;
  if (school.length) s.textBox("School", [sx, 0.4, w - (sx - x), 0.95], school, { size: 16, bold: true, anchor: "ctr" });
  const el = s.get(t.id);
  s.place(el, [x, y, w, h]);
  s.write(el, [spec.title], { size: fitText([spec.title], w, h, t.size ?? 34, 22, true) ?? 22, bold: true, anchor: "ctr", color: "tx1" });
  s.rename(el, "Title");
  // The template's filled tab carries what kind of defence this is.
  const tab = Object.keys(l.move ?? {}).map(Number)[0];
  if (tab && spec.subtitle) {
    const b = s.box(s.get(tab));
    s.place(s.get(tab), [b[0], b[1], Math.min(w, widthOf(spec.subtitle, 16, true) + 0.5), b[3]]);
    s.write(s.get(tab), [spec.subtitle], { size: 16, bold: true, align: "ctr", anchor: "ctr", color: "bg1" });
    s.rename(s.get(tab), "Occasion");
  } else if (tab) s.remove(tab);
  const lines = [spec.presenter, spec.supervisor, spec.date].filter((v): v is string => Boolean(v)).flatMap((v) => v.split("\n"));
  const p = s.get(l.para!.text);
  s.place(p, l.para!.box);
  s.write(p, lines, { size: fitText(lines, l.para!.box[2], l.para!.box[3], l.para!.size.max, l.para!.size.min) ?? 14, bold: false, after: 5, color: "tx1" });
  s.rename(p, "Presenter");
}

async function figure(s: SlideShapes, l: TemplateLayout, c: Content, media: ReadonlyMap<string, DeckPicture>, notes: string[], rel: PicRel, originals: readonly Element[]): Promise<void> {
  const f = c.figures![0];
  const pic = media.get(f.key)!;
  const [x, y, w, h] = l.frame!.box;
  if (!l.frame!.pic) {
    // The tall layout: the drawing has the whole height, so its caption goes under the points.
    s.addPicture("Figure", await rel(f.key, pic), contain(pic, [x, y, w, h]), f.caption);
    const r = l.region!.box;
    if (f.caption) s.textBox("Caption", [r[0], 6.25, r[2] - 0.7, 0.6], [f.caption], { size: 14 });
    if (c.items.length) points(s, l, { ...c, role: "points" }, notes, originals);
    return;
  }
  const capH = f.caption ? Math.min(0.6, heightOf(f.caption, w, 14)) : 0;
  s.remove(l.frame!.pic);
  s.addPicture("Figure", await rel(f.key, pic), contain(pic, [x, y, w, h - capH - 0.05]), f.caption);
  if (capH) s.textBox("Caption", [x, y + h - capH, w, capH], [f.caption], { size: 14, align: "ctr" });
  points(s, l, { ...c, role: "points" }, notes, originals);
}

/** The whole page under the title: a diagram, one wide picture, or two to four side by side. */
const WIDE: Rect = [0.75, 1.55, 11.85, 5.3];

async function wide(s: SlideShapes, c: Content, media: ReadonlyMap<string, DeckPicture>, rel: PicRel, notes: string[]): Promise<void> {
  const [x, y, w] = WIDE;
  let h = WIDE[3] - (c.source ? 0.4 : 0);
  if (c.spec.kind === "method" && c.spec.flow) {
    // How the method runs, drawn; what it is, how it was set and why it was chosen, underneath.
    const tall = Math.max(...c.spec.flow.layers.map((k) => k.boxes.length));
    const dh = tall > 2 ? 2.6 : tall > 1 ? 2.1 : 1.35;
    const region: Region = { flow: c.items.length > 3 ? "grid" : "cols", box: [x, y + dh + 0.45, w, h - dh - 0.45], proto: {} };
    const fit = fitRegion(region, c.items, region.box) ?? fitRegion(region, c.items, region.box, { min: 12 });
    if (!fit) throw new Error(`"${c.title}" does not fit its slide.`);
    if (fit.size < BODY_MIN) notes.push(`"${c.title}" is set below the normal text size; shorten a point.`);
    for (const xml of diagramShapes(layDiagram({ ...c.spec.flow, across: true }, [x, y + 0.12, w, dh]))) s.add(xml);
    c.items.forEach((it, i) => {
      const b = fit.items[i];
      if (it.head) s.textBox(`Heading ${i + 1}`, [b.x, b.y, b.w, b.headH], [it.head], { size: fit.headSize, bold: true, color: "accent1" });
      s.textBox(`Point ${i + 1}`, [b.x, b.y + b.headH, b.w, b.textH], it.text, { size: fit.size });
    });
    return;
  }
  if (c.spec.kind === "diagram") {
    for (const xml of diagramShapes(layDiagram(c.spec, [x, y, w, h - (c.caption ? 0.4 : 0)]))) s.add(xml);
    if (c.caption) s.textBox("Caption", [x, y + h - 0.32, w, 0.34], [c.caption], { size: 14, align: "ctr" });
    return;
  }
  const figs = c.figures ?? [];
  const line = c.items.map((i) => i.text.join(" ")).join(" ");
  if (line) {
    const th = heightOf(line, w, 18);
    s.textBox("Takeaway", [x, y + h - th, w, th], [line], { size: 18 });
    h -= th + 0.15;
  }
  const cols = figs.length === 4 ? 2 : Math.max(1, figs.length);
  const gap = 0.35;
  const rows = Math.ceil(figs.length / cols);
  const cw = (w - gap * (cols - 1)) / cols;
  const ch = (h - gap * (rows - 1)) / rows;
  for (let i = 0; i < figs.length; i++) {
    const pic = media.get(figs[i].key)!;
    const cx = x + (i % cols) * (cw + gap);
    const cy = y + Math.floor(i / cols) * (ch + gap);
    const cap = figs[i].caption;
    const capH = cap ? heightOf(cap, cw, 14) + 0.05 : 0;
    s.addPicture(`Figure ${i + 1}`, await rel(figs[i].key, pic), contain(pic, [cx, cy, cw, ch - capH]), cap);
    if (cap) s.textBox(`Caption ${i + 1}`, [cx, cy + ch - capH + 0.03, cw, capH], [cap], { size: 14, align: "ctr" });
  }
}

function table(s: SlideShapes, l: TemplateLayout, c: Content, notes: string[]): void {
  if (c.spec.kind !== "table") return;
  const { header, rows } = c.spec;
  const frame = s.get(l.table!.id);
  const [x, y0, w] = l.table!.box;
  let y = y0;
  if (c.caption) {
    s.textBox("Caption", [x, y, w, 0.36], [c.caption], { size: 16, bold: true });
    y += 0.46;
  }
  let line = c.items.map((i) => i.text.join(" ")).join(" ");
  const lineH = line ? heightOf(line, w, 20) : 0;
  const room = (c.source ? 6.8 : 6.95) - y - (line ? lineH + 0.3 : 0);
  const grid = [header, ...rows];
  const total = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
  // A column of sentences needs more of the width than a column of names: the sharing that gives the shortest table wins.
  const shares = [38, 52, 70, 95].map((cap) => {
    const weight = header.map((_, k) => Math.min(cap, Math.max(7, ...grid.map((r) => (r[k] ?? "").length))));
    return weight.map((v) => (v / total(weight)) * w);
  });
  const rowsAt = (widths: readonly number[], pt: number) => grid.map((r, ri) => Math.max((pt * 1.2) / 72 + 0.1, ...r.map((t, k) => heightOf(t, widths[k] - 0.24, pt, ri === 0) + 0.1)));
  let cw = shares[0];
  let size = 20;
  let hs: number[] = [];
  for (; size >= 14; size--) {
    hs = [];
    for (const widths of shares) {
      const made = rowsAt(widths, size);
      if (!hs.length || total(made) < total(hs) - 0.02) [cw, hs] = [widths, made];
    }
    if (total(hs) <= room) break;
  }
  if (size < 14) {
    size = 14;
    notes.push(`The table on "${c.title}" is too long for one slide; take out a row or shorten a cell.`);
    // The line under it gives way before anything is set over anything else.
    if (total(hs) > room) line = "";
  }
  // A short table is given taller rows, so it fills the page instead of sitting at the top of it.
  const spare = room - hs.reduce((a, b) => a + b, 0);
  if (spare > 0) hs = hs.map((v) => v + Math.min(0.32, spare / hs.length));
  const figures = header.map((_, k) => k > 0 && rows.every((r) => !r[k]?.trim() || /^[-+−]?[\d.,%₦\s]+$/.test(r[k].trim())));
  const cell = (t: string, ri: number, k: number) =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${figures[k] ? "ctr" : "l"}"/>${runs(t).map((r) => `<a:r><a:rPr lang="en-GB" sz="${size * 100}"${ri === 0 ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""}${r.sub ? ' baseline="-25000"' : ""} dirty="0"><a:latin typeface="+mn-lt"/></a:rPr><a:t>${escapeXml(r.text)}</a:t></a:r>`).join("") || '<a:endParaRPr lang="en-GB"/>'}</a:p></a:txBody><a:tcPr marL="109728" marR="109728" marT="45720" marB="45720" anchor="ctr"/></a:tc>`;
  const tbl = all(frame, NS.a, "tbl")[0];
  const style = child(child(tbl, "tblPr")!, "tableStyleId")?.textContent ?? "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";
  const made = parseXml(
    `<x xmlns:a="${NS.a}"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>${style}</a:tableStyleId></a:tblPr><a:tblGrid>${cw.map((v) => `<a:gridCol w="${Math.round(v * 914400)}"/>`).join("")}</a:tblGrid>${grid.map((r, ri) => `<a:tr h="${Math.round(hs[ri] * 914400)}">${r.map((t, k) => cell(t, ri, k)).join("")}</a:tr>`).join("")}</a:tbl></x>`,
  ).documentElement.firstChild!;
  tbl.parentNode!.replaceChild(s.doc.importNode(made, true), tbl);
  const tall = hs.reduce((a, b) => a + b, 0);
  s.place(frame, [x, y, w, tall]);
  if (line) s.textBox("Takeaway", [x, y + tall + 0.28, w, lineH], [line], { size: 20 });
}

async function chart(s: SlideShapes, l: TemplateLayout, c: Content, pkg: PptxPackage, part: string): Promise<void> {
  if (c.spec.kind !== "chart") return;
  const rel = pkg.relsOf(part).find((r) => r.type.endsWith("/chart"))!;
  const book = pkg.fresh("ppt/embeddings", "deckWorkbook", "xlsx");
  pkg.set(book, await chartWorkbook(c.spec));
  pkg.setRels(rel.target, []);
  const bookRel = pkg.addRel(rel.target, "package", book);
  pkg.set(rel.target, chartXml(c.spec, bookRel), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
  const line = c.items.map((i) => i.text.join(" ")).join(" ");
  const [x, y, w, h] = l.chart!.box;
  const full: Rect = line ? [x, y, w, h - 0.45] : [0.75, y, 11.85, h - 0.45];
  s.place(s.get(l.chart!.id), full);
  if (c.caption) s.textBox("Caption", [full[0], y + h - 0.36, full[2], 0.36], [c.caption], { size: 14, align: "ctr" });
  if (line) {
    const b = l.region!.box;
    const tw = b[2] - 0.3;
    s.textBox("Takeaway", [b[0], b[1] + 0.5, tw, b[3] - 1.2], [line], { size: fitText([line], tw, b[3] - 1.2, 26, 18) ?? 18 });
  }
}

/** A plain slide number on the side the picture is not, and a photo credit where the licence asks for one. */
function furniture(s: SlideShapes, l: TemplateLayout, n: number, credits: string[], shapes: readonly Element[], caption?: string): void {
  const left = l.side === "right" && l.photos.length > 0;
  const at: Rect = [left ? 0.2 : W - 0.72, 7.06, 0.5, 0.28];
  const on = under(s, shapes, at);
  // Grey on the page, white on a strong colour, dark on a pale one.
  const colour = !on ? "7F7F7F" : all(fillOf(on)!, NS.a, "lumOff").length ? "404040" : "FFFFFF";
  if (l.side !== "full") s.textBox("Slide number", at, [String(n)], { size: 12, align: left ? "l" : "r", color: colour });
  const small = [caption, ...credits].filter(Boolean).join("  ");
  if (!small || !l.photos.length) return;
  const b = s.box(s.get(l.photos[0]));
  const right = l.side !== "left";
  s.textBox("Photo credit", [right ? W - 4.2 : 0.15, Math.min(7.22, b[1] + b[3] - 0.26), 4.05, 0.22], [small], { size: 10, align: right ? "r" : "l", color: "bg1" });
}

/** The school's badge, small, top right of every slide; on a photograph it sits on a white plate. */
async function logo(s: SlideShapes, l: TemplateLayout, pic: DeckPicture, rel: PicRel, shapes: readonly Element[]): Promise<void> {
  const box: Rect = [W - 0.95, 0.22, 0.66, 0.74];
  const onPhoto = l.photos.some((id) => {
    const b = s.box(s.get(id));
    return b[0] + b[2] > box[0] && b[1] < box[1] + box[3];
  });
  if (onPhoto || under(s, shapes, box)) {
    const plate = s.add(
      `<p:sp><p:nvSpPr><p:cNvPr id="0" name="Logo plate"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm/><a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 12000"/></a:avLst></a:prstGeom><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>`,
    );
    s.place(plate, [box[0] - 0.08, box[1] - 0.07, box[2] + 0.16, box[3] + 0.14]);
  }
  s.addPicture("School logo", await rel("logo", pic), contain(pic, box), "School logo");
}
