/**
 * A .pptx opened as a package of parts: read a part as XML, follow and add
 * relationships, put slides in a new order (a template slide may be used more
 * than once), and save with only what the kept slides still reach, so nothing
 * of the template's unused pictures or notes travels with a client's deck.
 *
 * Server only (jszip, xmldom).
 */

import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";

export const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
} as const;

const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

export function parseXml(xml: string): Document {
  return new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;
}

export function toXml(node: Node): string {
  return new XMLSerializer().serializeToString(node as never);
}

/** An element parsed from a fragment that uses the a:, p:, r: and c: prefixes, owned by `doc`. */
export function fragment(doc: Document, xml: string): Element {
  const ns = Object.entries(NS)
    .map(([k, v]) => `xmlns:${k}="${v}"`)
    .join(" ");
  const root = parseXml(`<x ${ns}>${xml}</x>`).documentElement;
  for (let n = root.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) return doc.importNode(n, true) as Element;
  throw new Error("An empty fragment.");
}

export function children(el: Element, local?: string): Element[] {
  const out: Element[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && (!local || (n as Element).localName === local)) out.push(n as Element);
  return out;
}

export function child(el: Element, local: string): Element | null {
  return children(el, local)[0] ?? null;
}

export function all(el: Element | Document, ns: string, local: string): Element[] {
  return Array.from(el.getElementsByTagNameNS(ns, local) as unknown as ArrayLike<Element>);
}

export const escapeXml = (s: string): string =>
  s
    // Characters XML 1.0 does not allow would make PowerPoint refuse the file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function relsPath(part: string): string {
  const i = part.lastIndexOf("/");
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`;
}

function resolve(part: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const stack = part.split("/").slice(0, -1);
  for (const s of target.split("/")) {
    if (s === "..") stack.pop();
    else if (s !== ".") stack.push(s);
  }
  return stack.join("/");
}

function relative(part: string, to: string): string {
  const from = part.split("/").slice(0, -1);
  const dest = to.split("/");
  let i = 0;
  while (i < from.length && i < dest.length - 1 && from[i] === dest[i]) i++;
  return [...from.slice(i).map(() => ".."), ...dest.slice(i)].join("/");
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const SLIDE_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const CHART_TYPE = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

export class PptxPackage {
  private parts = new Map<string, Uint8Array | string>();
  private rels = new Map<string, Rel[]>();
  private overrides = new Map<string, string>();
  private defaults = new Map<string, string>();
  private counter = 1;

  static async open(bytes: Uint8Array | Buffer): Promise<PptxPackage> {
    const zip = await JSZip.loadAsync(bytes);
    const pkg = new PptxPackage();
    for (const [name, f] of Object.entries(zip.files)) {
      if (f.dir) continue;
      if (name === "[Content_Types].xml") {
        const doc = parseXml(await f.async("string"));
        for (const el of children(doc.documentElement)) {
          if (el.localName === "Default") pkg.defaults.set(el.getAttribute("Extension")!.toLowerCase(), el.getAttribute("ContentType")!);
          else pkg.overrides.set(el.getAttribute("PartName")!.replace(/^\//, ""), el.getAttribute("ContentType")!);
        }
      } else if (name.endsWith(".rels")) {
        const doc = parseXml(await f.async("string"));
        const owner = name.replace(/_rels\/([^/]+)\.rels$/, "$1").replace(/_rels\/\.rels$/, "");
        pkg.rels.set(
          owner,
          children(doc.documentElement).map((r) => {
            const external = r.getAttribute("TargetMode") === "External";
            const target = r.getAttribute("Target")!;
            return { id: r.getAttribute("Id")!, type: r.getAttribute("Type")!, target: external ? target : resolve(owner, target), external };
          }),
        );
      } else pkg.parts.set(name, /\.(xml|vml)$/i.test(name) ? await f.async("string") : await f.async("uint8array"));
    }
    return pkg;
  }

  names(): string[] {
    return [...this.parts.keys()];
  }
  has(part: string): boolean {
    return this.parts.has(part);
  }
  text(part: string): string {
    const v = this.parts.get(part);
    if (typeof v !== "string") throw new Error(`${part} is not an XML part of this file.`);
    return v;
  }
  bytes(part: string): Uint8Array {
    const v = this.parts.get(part);
    if (v === undefined) throw new Error(`${part} is not in this file.`);
    return typeof v === "string" ? new TextEncoder().encode(v) : v;
  }
  set(part: string, data: string | Uint8Array, type?: string): void {
    this.parts.set(part, data);
    const ext = part.split(".").pop()!.toLowerCase();
    if (type) this.overrides.set(part, type);
    else if (TYPES[ext] && !this.defaults.has(ext)) this.defaults.set(ext, TYPES[ext]);
  }
  relsOf(part: string): Rel[] {
    return this.rels.get(part) ?? [];
  }
  setRels(part: string, rels: Rel[]): void {
    this.rels.set(part, rels);
  }
  addRel(part: string, kind: string, target: string): string {
    const list = this.rels.get(part) ?? [];
    let n = list.length + 1;
    while (list.some((r) => r.id === `rId${n}`)) n++;
    list.push({ id: `rId${n}`, type: `${REL}/${kind}`, target, external: false });
    this.rels.set(part, list);
    return `rId${n}`;
  }
  /** A new part name that nothing uses yet. */
  fresh(dir: string, stem: string, ext: string): string {
    for (;;) {
      const name = `${dir}/${stem}${this.counter++}.${ext}`;
      if (!this.parts.has(name)) return name;
    }
  }

  /** The slides in show order. */
  slides(): string[] {
    const rels = new Map(this.relsOf("ppt/presentation.xml").map((r) => [r.id, r.target]));
    return all(parseXml(this.text("ppt/presentation.xml")), NS.p, "sldId").map((el) => rels.get(el.getAttributeNS(NS.r, "id")!)!);
  }

  /**
   * Makes the deck exactly these template slides, in this order; a slide named
   * twice is copied (with its own copy of any chart). Returns the new part names.
   */
  arrange(sources: readonly string[]): string[] {
    // Read every source first: a prepared template's own slides carry these same names.
    const read = sources.map((src) => ({ text: this.text(src), rels: this.relsOf(src) }));
    const made = read.map((src, i) => {
      const part = `ppt/slides/deck${i + 1}.xml`;
      this.set(part, src.text, SLIDE_TYPE);
      this.setRels(
        part,
        src.rels.map((r) => {
          if (!r.type.endsWith("/chart")) return { ...r };
          const chart = this.fresh("ppt/charts", "deckChart", "xml");
          this.set(chart, this.text(r.target), CHART_TYPE);
          this.setRels(chart, this.relsOf(r.target).map((c) => ({ ...c })));
          return { ...r, target: chart };
        }),
      );
      return part;
    });
    const pres = "ppt/presentation.xml";
    const doc = parseXml(this.text(pres));
    const list = all(doc, NS.p, "sldIdLst")[0];
    while (list.firstChild) list.removeChild(list.firstChild);
    this.setRels(pres, this.relsOf(pres).filter((r) => !r.type.endsWith("/slide")));
    made.forEach((part, i) => {
      const el = doc.createElementNS(NS.p, "p:sldId");
      el.setAttribute("id", String(256 + i));
      el.setAttributeNS(NS.r, "r:id", this.addRel(pres, "slide", part));
      list.appendChild(el);
    });
    // Named sections point at slide ids that no longer exist.
    for (const ext of all(doc, NS.p, "ext")) if (/sectionLst/.test(toXml(ext))) ext.parentNode!.removeChild(ext);
    this.set(pres, toXml(doc));
    return made;
  }

  /** Adds a picture once; the same bytes are one file however many slides show them. */
  private media = new Map<string, string>();
  addMedia(key: string, data: Uint8Array, ext: string): string {
    const known = this.media.get(key);
    if (known) return known;
    const name = this.fresh("ppt/media", "picture", ext);
    this.set(name, data);
    this.media.set(key, name);
    return name;
  }

  async save(): Promise<Buffer> {
    const keep = new Set<string>();
    const walk = (part: string) => {
      if (part && keep.has(part)) return;
      if (part) {
        if (!this.parts.has(part)) return;
        keep.add(part);
      }
      for (const r of this.relsOf(part)) if (!r.external) walk(r.target);
    };
    walk("");
    const zip = new JSZip();
    const overrides = [...this.overrides].filter(([p]) => keep.has(p));
    zip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${[...this.defaults].map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join("")}${overrides.map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`).join("")}</Types>`,
    );
    for (const [owner, rels] of this.rels) {
      if (owner && !keep.has(owner)) continue;
      const live = rels.filter((r) => r.external || keep.has(r.target));
      if (!live.length) continue;
      zip.file(
        owner ? relsPath(owner) : "_rels/.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${REL_NS}">${live
          .map((r) => `<Relationship Id="${r.id}" Type="${escapeXml(r.type)}" Target="${escapeXml(r.external ? r.target : owner ? relative(owner, r.target) : r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`)
          .join("")}</Relationships>`,
      );
    }
    for (const p of keep) zip.file(p, this.parts.get(p)!);
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }
}
