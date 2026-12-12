/**
 * The formatting engine's XML helpers: a Word document held as a DOM and changed
 * in place. Pure: no database, no network.
 */

import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { chapterWord } from "@/lib/assembly/text-rules";

export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export function parseXml(xml: string): Document {
  const errors: string[] = [];
  const doc = new DOMParser({
    errorHandler: { warning: () => undefined, error: (m: string) => errors.push(m), fatalError: (m: string) => errors.push(m) },
  }).parseFromString(xml, "text/xml");
  if (!doc?.documentElement) throw new Error(`the XML could not be read (${errors[0] ?? "empty"})`);
  return doc as unknown as Document;
}

export const serialize = (doc: Document): string => new XMLSerializer().serializeToString(doc as never);

export function kids(node: Node | null): Element[] {
  const out: Element[] = [];
  for (let c = node?.firstChild ?? null; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as Element);
  return out;
}

export const isW = (n: Node | null | undefined, local: string): boolean =>
  Boolean(n && n.nodeType === 1 && (n as Element).namespaceURI === W_NS && (n as Element).localName === local);

export const kid = (e: Element | null | undefined, local: string): Element | null => (e ? (kids(e).find((k) => isW(k, local)) ?? null) : null);

/** Every descendant with one of these local names, in document order. */
export function all(e: Element, ...locals: string[]): Element[] {
  const out: Element[] = [];
  const walk = (n: Element) => {
    for (const c of kids(n)) {
      if (locals.includes(c.localName)) out.push(c);
      walk(c);
    }
  };
  walk(e);
  return out;
}

export const val = (e: Element | null | undefined, name = "val"): string | null => {
  if (!e) return null;
  return e.getAttributeNS(W_NS, name) || e.getAttribute(`w:${name}`) || null;
};

/** A w:b / w:i toggle: present is on unless its value says off; null when absent. */
export function toggle(e: Element | null): boolean | null {
  if (!e) return null;
  const v = val(e);
  return !v || !["0", "false", "off", "none"].includes(v.toLowerCase());
}

export function el(doc: Document, local: string, attrs: Record<string, string | number> = {}, children: Node[] = []): Element {
  const e = doc.createElementNS(W_NS, `w:${local}`);
  for (const [k, v] of Object.entries(attrs)) e.setAttributeNS(W_NS, `w:${k}`, String(v));
  for (const c of children) e.appendChild(c);
  return e;
}

export const remove = (n: Node) => {
  n.parentNode?.removeChild(n);
};

export function unwrap(n: Element) {
  const parent = n.parentNode;
  if (!parent) return;
  while (n.firstChild) parent.insertBefore(n.firstChild, n);
  parent.removeChild(n);
}

const isFallback = (c: Element) => c.localName === "Fallback";
const DELETED = new Set(["del", "moveFrom", "delText", "instrText", "pPr", "rPr"]);

/** The visible text: what is typed, in order. Deleted text, field codes and repeated fallback copies never count. */
export function textOf(node: Element, sep = " "): string {
  let out = "";
  const walk = (n: Element) => {
    for (const c of kids(n)) {
      if (isFallback(c)) continue;
      if (c.namespaceURI === W_NS) {
        if (c.localName === "t") {
          out += c.textContent ?? "";
          continue;
        }
        if (["tab", "br", "cr"].includes(c.localName)) {
          if (n.localName === "r") out += sep;
          continue;
        }
        if (c.localName === "noBreakHyphen") {
          out += "-";
          continue;
        }
        if (DELETED.has(c.localName)) continue;
        if (c.localName === "p" || c.localName === "tc") {
          out += " ";
          walk(c);
          out += " ";
          continue;
        }
      }
      walk(c);
    }
  };
  walk(node);
  return out;
}

export const oneLine = (s: string) => s.replace(/[\s ]+/g, " ").trim();

export const hasDrawing = (e: Element) => all(e, "drawing", "pict", "object").length > 0;

/** The text nodes (w:t) of a paragraph, outside deleted text, text boxes and fallback copies. */
export function textNodes(p: Element): Element[] {
  const out: Element[] = [];
  const walk = (n: Element) => {
    for (const c of kids(n)) {
      if (isFallback(c) || ["del", "moveFrom", "txbxContent", "pPr", "rPr"].includes(c.localName)) continue;
      if (isW(c, "t")) out.push(c);
      else walk(c);
    }
  };
  walk(p);
  return out;
}

export const typed = (p: Element) => textNodes(p).map((t) => t.textContent ?? "").join("");

export function setText(t: Element, text: string) {
  while (t.firstChild) t.removeChild(t.firstChild);
  t.appendChild(t.ownerDocument!.createTextNode(text));
  if (/^\s|\s$/.test(text)) t.setAttribute("xml:space", "preserve");
}

/** Replace characters [start, end) of the paragraph's typed text, whichever runs they are split over. */
export function spliceText(p: Element, start: number, end: number, text: string) {
  let at = 0;
  let placed = false;
  for (const t of textNodes(p)) {
    const s = t.textContent ?? "";
    const a = Math.max(start, at);
    const b = Math.min(end, at + s.length);
    const insertHere = !placed && start === end && start >= at && start <= at + s.length;
    if (a < b || insertHere) {
      const from = a - at;
      const to = Math.max(from, b - at);
      setText(t, s.slice(0, from) + (placed ? "" : text) + s.slice(to));
      placed = true;
    }
    at += s.length;
  }
}

/** Swap letters for the same number of letters (a change of case), run by run. */
export function recase(p: Element, next: string) {
  let at = 0;
  for (const t of textNodes(p)) {
    const s = t.textContent ?? "";
    const piece = next.slice(at, at + s.length);
    if (piece !== s) setText(t, piece);
    at += s.length;
  }
}

// ─── Styles ──────────────────────────────────────────────────────────────────

export interface StyleDef {
  id: string;
  name: string;
  type: string;
  basedOn: string | null;
  isDefault: boolean;
  pPr: Element | null;
  rPr: Element | null;
  el: Element;
}

export interface StyleSheet {
  byId: Map<string, StyleDef>;
  defaultParagraph: StyleDef | null;
  docRPr: Element | null;
  docPPr: Element | null;
  chain(id: string | null): StyleDef[];
}

export function readStyles(xml: string | null): StyleSheet {
  const byId = new Map<string, StyleDef>();
  let docRPr: Element | null = null;
  let docPPr: Element | null = null;
  let defaultParagraph: StyleDef | null = null;
  if (xml) {
    const root = parseXml(xml).documentElement;
    const defaults = kid(root, "docDefaults");
    docRPr = kid(kid(defaults, "rPrDefault"), "rPr");
    docPPr = kid(kid(defaults, "pPrDefault"), "pPr");
    for (const s of kids(root).filter((k) => isW(k, "style"))) {
      const id = val(s, "styleId") ?? "";
      const def: StyleDef = {
        id,
        name: (val(kid(s, "name")) ?? id).trim(),
        type: val(s, "type") ?? "paragraph",
        basedOn: val(kid(s, "basedOn")),
        isDefault: ["1", "true", "on"].includes(val(s, "default") ?? ""),
        pPr: kid(s, "pPr"),
        rPr: kid(s, "rPr"),
        el: s,
      };
      byId.set(id, def);
      if (def.type === "paragraph" && def.isDefault) defaultParagraph = def;
    }
  }
  const cache = new Map<string, StyleDef[]>();
  const fallbackId = (defaultParagraph as StyleDef | null)?.id ?? null;
  return {
    byId,
    defaultParagraph,
    docRPr,
    docPPr,
    chain(id) {
      const start = id && byId.has(id) ? id : fallbackId;
      if (!start) return [];
      const hit = cache.get(start);
      if (hit) return hit;
      const out: StyleDef[] = [];
      let cur: string | null = start;
      while (cur && out.length < 14) {
        const s: StyleDef | undefined = byId.get(cur);
        if (!s || out.includes(s)) break;
        out.push(s);
        cur = s.basedOn;
      }
      cache.set(start, out);
      return out;
    },
  };
}

export const styleIdOf = (p: Element): string | null => val(kid(kid(p, "pPr"), "pStyle"));

/** One attribute of a paragraph property as Word applies it: the paragraph's own, its styles', the document's. */
export function paraAttr(p: Element, local: string, name: string, styles: StyleSheet): string | null {
  const own = val(kid(kid(p, "pPr"), local), name);
  if (own !== null) return own;
  for (const s of styles.chain(styleIdOf(p))) {
    const v = val(kid(s.pPr, local), name);
    if (v !== null) return v;
  }
  return val(kid(styles.docPPr, local), name);
}

/** A run property as Word applies it. */
export function runProp(r: Element, p: Element, local: string, styles: StyleSheet): Element | null {
  const rPr = kid(r, "rPr");
  const own = kid(rPr, local);
  if (own) return own;
  const rStyle = val(kid(rPr, "rStyle"));
  if (rStyle && styles.byId.has(rStyle)) {
    for (const s of styles.chain(rStyle)) {
      const e = kid(s.rPr, local);
      if (e) return e;
    }
  }
  for (const s of styles.chain(styleIdOf(p))) {
    const e = kid(s.rPr, local);
    if (e) return e;
  }
  return kid(styles.docRPr, local);
}

/** The runs of a paragraph that print words (outside text boxes). */
export function textRuns(p: Element): Element[] {
  return [...new Set(textNodes(p).filter((t) => (t.textContent ?? "").trim()).map((t) => t.parentNode as Element))];
}

// ─── Word's own numbering, counted as Word counts it ─────────────────────────

interface Level {
  fmt: string;
  text: string;
  start: number;
}

const ROMAN: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
const roman = (value: number): string => {
  let out = "";
  let n = value;
  for (const [v, s] of ROMAN) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
};
const letter = (n: number): string => (n > 0 ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1) : "");

function shown(n: number, fmt: string): string {
  if (fmt === "lowerRoman") return roman(n);
  if (fmt === "upperRoman") return roman(n).toUpperCase();
  if (fmt === "lowerLetter") return letter(n);
  if (fmt === "upperLetter") return letter(n).toUpperCase();
  if (fmt === "decimalZero") return String(n).padStart(2, "0");
  if (fmt === "cardinalText" || fmt === "ordinalText") return chapterWord(n);
  if (fmt === "none") return "";
  return String(n);
}

export class Numbering {
  private abstracts = new Map<string, Level[]>();
  private nums = new Map<string, string>();
  private overrides = new Map<string, Map<number, number>>();
  private counters = new Map<string, (number | undefined)[]>();

  constructor(xml: string | null) {
    if (!xml) return;
    const root = parseXml(xml).documentElement;
    for (const a of kids(root).filter((k) => isW(k, "abstractNum"))) {
      const levels: Level[] = [];
      for (const l of kids(a).filter((k) => isW(k, "lvl"))) {
        const i = Number(val(l, "ilvl") ?? levels.length);
        levels[i] = { fmt: val(kid(l, "numFmt")) ?? "decimal", text: val(kid(l, "lvlText")) ?? "", start: Number(val(kid(l, "start")) ?? 1) };
      }
      this.abstracts.set(val(a, "abstractNumId") ?? "", levels);
    }
    for (const n of kids(root).filter((k) => isW(k, "num"))) {
      const id = val(n, "numId") ?? "";
      this.nums.set(id, val(kid(n, "abstractNumId")) ?? "");
      for (const o of kids(n).filter((k) => isW(k, "lvlOverride"))) {
        const s = val(kid(o, "startOverride"));
        if (s === null) continue;
        const m = this.overrides.get(id) ?? new Map<number, number>();
        m.set(Number(val(o, "ilvl") ?? 0), Number(s));
        this.overrides.set(id, m);
      }
    }
  }

  /** The marker of the next paragraph with this numbering ("2.1", "iv.", "•"). Call once per paragraph, in order. */
  next(numId: string, ilvl: number): { marker: string; bullet: boolean } | null {
    const abstract = this.nums.get(numId);
    const levels = abstract === undefined ? undefined : this.abstracts.get(abstract);
    const level = levels?.[ilvl];
    if (numId === "0" || !levels || !level) return null;
    if (level.fmt === "bullet") return { marker: "•", bullet: true };
    const own = this.overrides.get(numId);
    const key = own ? `n${numId}` : `a${abstract}`;
    const c = this.counters.get(key) ?? [];
    const start = (i: number) => own?.get(i) ?? levels[i]?.start ?? 1;
    for (let i = 0; i < ilvl; i++) c[i] ??= start(i);
    const cur = c[ilvl];
    c[ilvl] = cur === undefined ? start(ilvl) : cur + 1;
    c.length = ilvl + 1;
    this.counters.set(key, c);
    const marker = level.text.replace(/%([1-9])/g, (_m, d: string) => {
      const i = Number(d) - 1;
      return shown(c[i] ?? start(i), levels[i]?.fmt ?? "decimal");
    });
    return { marker, bullet: false };
  }
}

export function numberingOf(p: Element, styles: StyleSheet): { numId: string; ilvl: number } | null {
  const own = kid(kid(p, "pPr"), "numPr");
  let numId = val(kid(own, "numId"));
  if (numId === "0") return null;
  let ilvl = val(kid(own, "ilvl"));
  for (const s of styles.chain(styleIdOf(p))) {
    const n = kid(s.pPr, "numPr");
    if (!n) continue;
    numId ??= val(kid(n, "numId"));
    ilvl ??= val(kid(n, "ilvl"));
  }
  return numId && numId !== "0" ? { numId, ilvl: Number(ilvl ?? 0) } : null;
}
