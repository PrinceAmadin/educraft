/**
 * The shape work behind a template slide: find a shape by its id, move it, set
 * its words in the template's own formatting, put a picture in it, copy it.
 *
 * Server only (xmldom).
 */

import { parseEquation, type MathNode } from "@/lib/assembly/equation-omml";
import { NS, all, child, children, escapeXml, fragment } from "./package";
import type { Rect } from "./types";

export const EMU = 914400;
const emu = (inches: number) => String(Math.round(inches * EMU));

export interface TextOpts {
  size: number;
  bold?: boolean;
  align?: "l" | "ctr" | "r";
  anchor?: "t" | "ctr" | "b";
  /** A theme colour ("accent1", "bg1") or a hex; the template's own when left out. */
  color?: string;
  /** Points after each paragraph. */
  after?: number;
  bullet?: boolean;
}

export class SlideShapes {
  readonly tree: Element;
  private next: number;
  constructor(readonly doc: Document) {
    this.tree = all(doc, NS.p, "spTree")[0];
    this.next = Math.max(1, ...all(doc, NS.p, "cNvPr").map((e) => Number(e.getAttribute("id")) || 0)) + 1;
  }

  get(id: number): Element {
    const el = all(this.doc, NS.p, "cNvPr").find((e) => Number(e.getAttribute("id")) === id);
    if (!el) throw new Error(`The template slide has no shape ${id}.`);
    return el.parentNode!.parentNode as Element;
  }
  remove(id: number): void {
    const el = this.get(id);
    el.parentNode!.removeChild(el);
  }
  rename(el: Element, name: string): void {
    all(el, NS.p, "cNvPr")[0].setAttribute("name", name);
  }

  /** A copy of a shape, placed straight after the last copy so the template's stacking holds. */
  copy(el: Element): Element {
    const c = el.cloneNode(true) as Element;
    el.parentNode!.appendChild(c);
    for (const e of all(c, NS.p, "cNvPr")) e.setAttribute("id", String(this.next++));
    return c;
  }
  add(xml: string): Element {
    const el = fragment(this.doc, xml);
    const ids = all(el, NS.p, "cNvPr");
    ids.forEach((e) => e.setAttribute("id", String(this.next++)));
    const ext = child(this.tree, "extLst");
    if (ext) this.tree.insertBefore(el, ext);
    else this.tree.appendChild(el);
    return el;
  }

  place(el: Element, [x, y, w, h]: Rect): void {
    if (el.localName === "graphicFrame") {
      let xf = child(el, "xfrm");
      if (!xf) {
        xf = this.doc.createElementNS(NS.p, "p:xfrm");
        el.insertBefore(xf, child(el, "graphic"));
      }
      this.setXfrm(xf, x, y, w, h);
      return;
    }
    const spPr = child(el, "spPr")!;
    let xf = child(spPr, "xfrm");
    if (!xf) {
      xf = this.doc.createElementNS(NS.a, "a:xfrm");
      spPr.insertBefore(xf, spPr.firstChild);
    }
    this.setXfrm(xf, x, y, w, h);
  }
  private setXfrm(xf: Element, x: number, y: number, w: number, h: number): void {
    for (const c of children(xf)) xf.removeChild(c);
    const off = this.doc.createElementNS(NS.a, "a:off");
    off.setAttribute("x", emu(x));
    off.setAttribute("y", emu(y));
    const ext = this.doc.createElementNS(NS.a, "a:ext");
    ext.setAttribute("cx", emu(w));
    ext.setAttribute("cy", emu(h));
    xf.appendChild(off);
    xf.appendChild(ext);
  }
  box(el: Element): Rect {
    const xf = all(el, NS.a, "xfrm")[0] ?? all(el, NS.p, "xfrm")[0];
    const o = child(xf, "off")!;
    const e = child(xf, "ext")!;
    const v = (n: Element, a: string) => Number(n.getAttribute(a)) / EMU;
    return [v(o, "x"), v(o, "y"), v(e, "cx"), v(e, "cy")];
  }

  /** Replaces a shape's words, keeping the template's own run formatting (colour, weight, spacing). */
  write(el: Element, paras: readonly string[], o: TextOpts): void {
    const body = child(el, "txBody")!;
    const run = all(body, NS.a, "rPr")[0] ?? all(body, NS.a, "endParaRPr")[0];
    const fill = run ? children(run).find((c) => c.localName === "solidFill") : undefined;
    const bold = o.bold ?? run?.getAttribute("b") === "1";
    const bp = child(body, "bodyPr")!;
    for (const c of children(bp)) bp.removeChild(c);
    for (const [k, v] of Object.entries({ wrap: "square", lIns: "0", rIns: "0", tIns: "0", bIns: "0", anchor: o.anchor ?? "t" })) bp.setAttribute(k, v);
    bp.removeAttribute("numCol");
    for (const p of children(body, "p")) body.removeChild(p);
    const color = o.color ? (/^[0-9A-F]{6}$/i.test(o.color) ? `<a:solidFill><a:srgbClr val="${o.color}"/></a:solidFill>` : `<a:solidFill><a:schemeClr val="${o.color}"/></a:solidFill>`) : "";
    paras.forEach((text) => {
      const spc = `<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.round((o.after ?? 0) * 100)}"/></a:spcAft>`;
      const p = fragment(
        this.doc,
        `<a:p><a:pPr algn="${o.align ?? "l"}"${o.bullet ? ' marL="228600" indent="-228600"' : ' marL="0" indent="0"'}><a:lnSpc><a:spcPct val="100000"/></a:lnSpc>${spc}${o.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' : "<a:buNone/>"}</a:pPr>${runs(text)
          .map((r) => `<a:r><a:rPr lang="en-GB" sz="${o.size * 100}" b="${bold ? 1 : 0}" spc="0"${r.italic ? ' i="1"' : ""}${r.sub ? ' baseline="-25000"' : ""} dirty="0">${color || "<a:FILL/>"}<a:latin typeface="+mn-lt"/></a:rPr><a:t>${escapeXml(r.text)}</a:t></a:r>`)
          .join("")}</a:p>`,
      );
      for (const f of all(p, NS.a, "FILL")) {
        if (fill) f.parentNode!.insertBefore(fill.cloneNode(true), f);
        f.parentNode!.removeChild(f);
      }
      body.appendChild(p);
    });
  }

  /** A plain text box in the theme's body font. */
  textBox(name: string, box: Rect, paras: readonly string[], o: TextOpts): Element {
    const el = this.add(
      `<p:sp><p:nvSpPr><p:cNvPr id="0" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm/><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`,
    );
    this.place(el, box);
    this.write(el, paras, { color: "tx1", ...o });
    return el;
  }

  /** Fills a picture frame, or a shape with a picture fill, cropped to the frame's proportions. */
  picture(el: Element, relId: string, size: { width: number; height: number }, alt: string, whole = false): void {
    const blip = all(el, NS.a, "blip")[0];
    if (!blip) throw new Error("The template shape meant for a photograph holds no picture.");
    blip.setAttributeNS(NS.r, "r:embed", relId);
    const fill = blip.parentNode as Element;
    for (const c of children(fill)) if (c !== blip) fill.removeChild(c);
    const [, , w, h] = this.box(el);
    const src = size.width / Math.max(1, size.height);
    const dst = w / h;
    // Crop evenly; a tall crop keeps a little more of the top, where faces and headings are.
    const x = whole || src <= dst ? 0 : Math.round(((1 - dst / src) / 2) * 100000);
    const y = whole || src >= dst ? 0 : Math.round((1 - src / dst) * 100000);
    fill.appendChild(fragment(this.doc, `<a:srcRect l="${x}" r="${x}" t="${Math.round(y * 0.4)}" b="${Math.round(y * 0.6)}"/>`));
    fill.appendChild(fragment(this.doc, "<a:stretch><a:fillRect/></a:stretch>"));
    all(el, NS.p, "cNvPr")[0].setAttribute("descr", alt.slice(0, 250));
  }

  /** The shape in the deck's main colour, where no photograph was found for it. */
  colourIn(el: Element): void {
    const blip = all(el, NS.a, "blip")[0];
    const fill = blip?.parentNode as Element | undefined;
    if (!fill?.parentNode) return;
    const solid = fragment(this.doc, '<a:solidFill><a:schemeClr val="accent5"/></a:solidFill>');
    if (el.localName === "pic") {
      // A picture cannot be filled, so a plain shape of its size takes its place, under its id.
      const id = all(el, NS.p, "cNvPr")[0].getAttribute("id");
      const [x, y, w, h] = this.box(el).map((v) => Math.round(v * 914400));
      const sp = fragment(
        this.doc,
        `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Colour"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent5"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
      );
      // The template's own outline (a pentagon, a slanted edge) and the way it is turned stay.
      const was = children(el).find((c) => c.localName === "spPr");
      const now = children(sp).find((c) => c.localName === "spPr")!;
      const shape = was && children(was).find((c) => c.localName === "custGeom" || c.localName === "prstGeom");
      if (shape) now.replaceChild(shape.cloneNode(true), children(now).find((c) => c.localName === "prstGeom")!);
      const turned = was && children(was).find((c) => c.localName === "xfrm");
      for (const k of ["flipH", "flipV", "rot"]) if (turned?.getAttribute(k)) children(now).find((c) => c.localName === "xfrm")!.setAttribute(k, turned.getAttribute(k)!);
      el.parentNode?.replaceChild(sp, el);
    } else fill.parentNode.replaceChild(solid, fill);
  }

  addPicture(name: string, relId: string, box: Rect, alt: string): Element {
    const el = this.add(
      `<p:pic><p:nvPicPr><p:cNvPr id="0" name="${escapeXml(name)}" descr="${escapeXml(alt.slice(0, 250))}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm/><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    );
    this.place(el, box);
    return el;
  }

  /**
   * A native PowerPoint equation (double-click to edit). PowerPoint 2010 and
   * later read the math; anything older shows the same equation as text.
   */
  equation(box: Rect, linear: string, size: number): void {
    const math = `<m:oMath>${slideMath(parseEquation(linear).nodes, size)}</m:oMath>`;
    const sp = (id: string, inner: string) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Equation"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(box[0])}" y="${emu(box[1])}"/><a:ext cx="${emu(box[2])}" cy="${emu(box[3])}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="10000"/><a:lumOff val="90000"/></a:schemeClr></a:solidFill></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" rIns="91440" tIns="45720" bIns="45720" anchor="ctr"/><a:lstStyle/><a:p>${inner}</a:p></p:txBody></p:sp>`;
    const id = String(this.next++);
    this.add(
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">${sp(id, `<a:pPr algn="ctr"/><a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${math}</m:oMathPara></a14:m>`)}</mc:Choice><mc:Fallback>${sp(id, `<a:pPr algn="ctr"/><a:r><a:rPr lang="en-GB" sz="${size * 100}" dirty="0"/><a:t>${escapeXml(linear.replace(/[{}]/g, ""))}</a:t></a:r>`)}</mc:Fallback></mc:AlternateContent>`,
    );
  }
}

/** "et al." and anything between single asterisks (a species name) is set in italics; the asterisk in STAR*D is a letter. */
export function runs(text: string): { text: string; italic: boolean; sub?: boolean }[] {
  return text
    .split(/((?<!\w)\*[^*\s][^*]*\*(?!\w)|\bet al\.?|(?<![\p{L}\d_])(?:\p{L}_[\p{L}\d]|[φϕ][ij])(?![\p{L}\d_]))/u)
    .filter(Boolean)
    .flatMap((t) => {
      // "φ_j" in a sentence: the letter, then its subscript.
      if (/^(?:\p{L}_[\p{L}\d]|[φϕ][ij])$/u.test(t)) return [{ text: t[0], italic: true }, { text: t[t.length - 1], italic: true, sub: true }];
      const marked = /^\*[^*]+\*$/.test(t);
      return [{ text: marked ? t.slice(1, -1) : t, italic: marked || /^et al\.?$/.test(t) }];
    });
}

/** An equation's parts as PowerPoint sets them: letters italic, words and numbers upright, sums with their limits. */
function slideMath(nodes: readonly MathNode[], size: number): string {
  const run = (text: string, italic: boolean) => {
    const t = text === " " ? "\u2004" : /^ .* $/.test(text) ? text.trim() : text;
    return `<m:r>${italic ? "" : '<m:rPr><m:sty m:val="p"/></m:rPr>'}<a:rPr lang="en-GB" sz="${size * 100}" dirty="0"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/></a:rPr><m:t>${escapeXml(t)}</m:t></m:r>`;
  };
  const all = (n: readonly MathNode[]) => slideMath(n, size);
  let out = "";
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if ((n.t === "sub" || n.t === "subsup") && n.base.length === 1 && n.base[0].t === "run" && /^[∑∏]$/.test(n.base[0].text)) {
      const end = nodes.findIndex((x, k) => k > i && x.t === "run" && x.text.trim() === "=");
      const body = nodes.slice(i + 1, end < 0 ? undefined : end);
      out += `<m:nary><m:naryPr><m:chr m:val="${n.base[0].text}"/><m:limLoc m:val="undOvr"/>${n.t === "sub" ? '<m:supHide m:val="1"/>' : ""}</m:naryPr><m:sub>${all(n.sub)}</m:sub><m:sup>${n.t === "subsup" ? all(n.sup) : ""}</m:sup><m:e>${all(body)}</m:e></m:nary>`;
      i += body.length;
      continue;
    }
    switch (n.t) {
      case "run":
        out += run(n.text, n.italic);
        break;
      case "frac":
        out += `<m:f><m:num>${all(n.num)}</m:num><m:den>${all(n.den)}</m:den></m:f>`;
        break;
      case "sub":
        out += `<m:sSub><m:e>${all(n.base)}</m:e><m:sub>${all(n.sub)}</m:sub></m:sSub>`;
        break;
      case "sup":
        out += `<m:sSup><m:e>${all(n.base)}</m:e><m:sup>${all(n.sup)}</m:sup></m:sSup>`;
        break;
      case "subsup":
        out += `<m:sSubSup><m:e>${all(n.base)}</m:e><m:sub>${all(n.sub)}</m:sub><m:sup>${all(n.sup)}</m:sup></m:sSubSup>`;
        break;
      case "rad":
        out += `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${all(n.body)}</m:e></m:rad>`;
    }
  }
  return out;
}
