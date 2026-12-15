/**
 * A system or process diagram: layers of boxes joined by arrows. One geometry,
 * two drawings: editable PowerPoint shapes in the template's colours, and an
 * SVG in Times New Roman's metrics for the report itself, so the slides and the
 * report show the panel the same diagram.
 *
 * Pure, browser-safe.
 */

import type { DiagramSlide } from "../slide-types";
import { linesOf, widestWord, widthOf } from "./measure";
import type { Rect } from "./types";

interface Placed {
  id: string;
  label: string;
  detail?: string;
  box: Rect;
  layer: number;
  col: number;
}
export interface DiagramGeometry {
  bands: { name: string; box: Rect; nameBox: Rect }[];
  boxes: Placed[];
  arrows: { points: [number, number][]; label?: string; labelAt?: Rect }[];
  labelSize: number;
  detailSize: number;
  nameSize: number;
}

/** Between two layers: room for one arrow, then for each more; a layer is never squeezed below LAYER_MIN for it. */
const GAP = 0.42;
const LANE = 0.24;
const LAYER_MIN = 1.02;
const LABEL_H = 0.22;

/** One arrow's way through one gap between layers. `y` is set once the lanes are shared out. */
interface Hop {
  x0: number;
  x1: number;
  lane: number;
}
const turns = (h: Hop) => Math.abs(h.x0 - h.x1) > 0.05;
const inside = (v: number, a: number, b: number) => v > Math.min(a, b) - 0.07 && v < Math.max(a, b) + 0.07;

/** How often the arrows of one gap cross or run over each other, lanes counted downwards. */
function crossings(hops: readonly Hop[]): number {
  let n = 0;
  for (const a of hops)
    for (const b of hops) {
      if (a === b || !turns(b)) continue;
      if (turns(a) ? (b.lane <= a.lane && inside(a.x0, b.x0, b.x1)) : inside(a.x0, b.x0, b.x1)) n++;
      if (turns(a) && b.lane >= a.lane && inside(a.x1, b.x0, b.x1)) n++;
    }
  return n;
}

/** Gives every arrow of a gap its lane, with the fewest crossings and then the fewest lanes. Returns how many lanes. */
function shareLanes(hops: Hop[]): number {
  const t = hops.filter(turns);
  if (t.length <= 1) return t.length;
  if (t.length > 6) {
    t.forEach((h, i) => (h.lane = i));
    return t.length;
  }
  let best: number[] = t.map((_, i) => i);
  let bestCost = Infinity;
  let count = t.length;
  for (let lanes = 1; lanes <= Math.min(4, t.length); lanes++)
    for (let code = 0; code < lanes ** t.length; code++) {
      t.forEach((h, i) => (h.lane = Math.floor(code / lanes ** i) % lanes));
      const cost = crossings(hops) * 10 + lanes;
      if (cost < bestCost) {
        bestCost = cost;
        best = t.map((h) => h.lane);
        count = lanes;
      }
    }
  t.forEach((h, i) => (h.lane = best[i]));
  return count;
}

export interface DiagramDrawing extends Pick<DiagramSlide, "layers" | "links"> {
  /** Left to right: each layer is a column. */
  across?: boolean;
}

type Labelled = { label: string; detail?: string; box: Rect };

/** The largest lettering every box can hold. */
function lettering(boxes: readonly Labelled[], max: number): { labelSize: number; detailSize: number } {
  const detail = (s: number) => Math.max(13, s - 2);
  const fits = (s: number) =>
    boxes.every((b) => {
      const tw = b.box[2] - 0.24;
      const word = widestWord(b.label, s, true);
      const lines = linesOf(b.label, tw, s, true) * s * 1.2 + (b.detail ? linesOf(b.detail, tw, detail(s)) * detail(s) * 1.2 : 0);
      return word <= tw * 0.98 && lines / 72 <= b.box[3] - 0.08;
    });
  let labelSize = max;
  while (labelSize > 13 && !fits(labelSize)) labelSize--;
  return { labelSize, detailSize: detail(labelSize) };
}

/** Columns joined by arrows, left to right: how a method runs. */
function layAcross(d: DiagramDrawing, [x, y, w, h]: Rect): DiagramGeometry {
  const n = d.layers.length;
  const gap = n > 4 ? 0.5 : 0.7;
  const bw = Math.min(2.9, (w - gap * (n - 1)) / n);
  const left = x + (w - (bw * n + gap * (n - 1))) / 2;
  const boxes: Placed[] = d.layers.flatMap((l, i) => {
    const k = l.boxes.length;
    const vgap = 0.16;
    const bh = Math.min(k === 1 ? 1.35 : 1.05, (h - vgap * (k - 1)) / k);
    const top = y + (h - (bh * k + vgap * (k - 1))) / 2;
    return l.boxes.map((b, j): Placed => ({ ...b, box: [left + i * (bw + gap), top + j * (bh + vgap), bw, bh], layer: i, col: j }));
  });
  const at = new Map(boxes.map((b) => [b.id, b]));
  const arrows: DiagramGeometry["arrows"] = [];
  for (const l of d.links) {
    const a = at.get(l.from);
    const b = at.get(l.to);
    if (!a || !b || a === b) continue;
    const ay = a.box[1] + a.box[3] / 2;
    const by = b.box[1] + b.box[3] / 2;
    if (a.layer === b.layer) {
      const down = by > ay;
      const cx = a.box[0] + a.box[2] / 2;
      arrows.push({ points: [[cx, down ? a.box[1] + a.box[3] : a.box[1]], [cx, down ? b.box[1] : b.box[1] + b.box[3]]] });
      continue;
    }
    const ax = a.box[0] + a.box[2];
    const bx = b.box[0];
    const mx = bx - gap / 2;
    arrows.push({ points: Math.abs(ay - by) < 0.03 ? [[ax, ay], [bx, by]] : [[ax, ay], [mx, ay], [mx, by], [bx, by]] });
  }
  return { bands: [], boxes, arrows, nameSize: 16, ...lettering(boxes, 20) };
}

const meets = (a: Rect, b: Rect) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/**
 * An arrow's words sit on its own level stretch, or beside it where it falls, and only where they
 * cover no other arrow, box or words. Words with nowhere to go are left out: the boxes say enough.
 */
function placeLabels(arrows: DiagramGeometry["arrows"], boxes: readonly Rect[], bands: readonly Rect[], page: Rect): void {
  const legs = (a: { points: [number, number][] }): Rect[] =>
    a.points.slice(1).map((p, i) => {
      const q = a.points[i];
      return [Math.min(p[0], q[0]) - 0.05, Math.min(p[1], q[1]) - 0.05, Math.abs(p[0] - q[0]) + 0.1, Math.abs(p[1] - q[1]) + 0.1];
    });
  const set: Rect[] = [];
  for (const a of arrows) {
    if (!a.label) continue;
    const lw = Math.min(2.8, widthOf(a.label, 13) * 1.06 + 0.16);
    const others = arrows.filter((o) => o !== a).flatMap(legs);
    const clear = (r: Rect) => r[0] >= page[0] && r[0] + r[2] <= page[0] + page[2] && ![...others, ...set, ...boxes, ...bands].some((o) => meets(r, o));
    const spots: Rect[] = [];
    a.points.slice(1).forEach((p, i) => {
      const q = a.points[i];
      if (Math.abs(p[1] - q[1]) < 0.01) {
        const lo = Math.min(p[0], q[0]) + 0.18;
        const hi = Math.max(p[0], q[0]) - 0.18 - lw;
        for (let k = 0; hi - lo >= 0 && k <= 10; k++) spots.push([(lo + hi) / 2 + ((k % 2 ? -1 : 1) * Math.ceil(k / 2) * (hi - lo)) / 10, p[1] - LABEL_H / 2, lw, LABEL_H]);
      }
    });
    a.points.slice(1).forEach((p, i) => {
      const q = a.points[i];
      if (Math.abs(p[0] - q[0]) > 0.01) return;
      for (const part of [0.5, 0.35, 0.65]) for (const left of [p[0] + 0.07, p[0] - 0.07 - lw]) spots.push([left, q[1] + (p[1] - q[1]) * part - LABEL_H / 2, lw, LABEL_H]);
    });
    const free = spots.find(clear);
    if (free) set.push((a.labelAt = free));
    else a.label = undefined;
  }
}

export function layDiagram(d: DiagramDrawing, [x, y, w, h]: Rect): DiagramGeometry {
  if (d.across) return layAcross(d, [x, y, w, h]);
  const n = d.layers.length;
  const one = n === 1;
  const nameW = one ? 0 : 2.05;
  const most = Math.max(...d.layers.map((l) => l.boxes.length));
  const inner = w - nameW - 0.3;
  const hGap = most >= 4 ? 0.36 : 0.55;
  const boxW = Math.min(2.6, (inner - hGap * (most - 1)) / most);
  const bands: DiagramGeometry["bands"] = [];
  const boxes: Placed[] = [];
  d.layers.forEach((l, i) => {
    const k = l.boxes.length;
    // Few boxes spread out rather than sitting small in a corner.
    const bw = Math.min(k === 1 ? 4.6 : 2.9, k === 1 ? inner * 0.5 : k < most ? Math.min(boxW * 1.15, (inner - hGap * (k - 1)) / k) : boxW);
    const gap = k > 1 ? Math.min(1.1, (inner - bw * k) / (k - 1)) : 0;
    const left = x + nameW + (inner - (bw * k + gap * (k - 1))) / 2 + 0.05;
    l.boxes.forEach((b, j) => boxes.push({ ...b, box: [left + j * (bw + gap), 0, bw, 0], layer: i, col: j }));
  });
  const at = new Map(boxes.map((b) => [b.id, b]));
  const mid = (b: Placed) => b.box[0] + b.box[2] / 2;
  const joined = d.links.flatMap((l) => {
    const a = at.get(l.from);
    const b = at.get(l.to);
    return a && b && a !== b ? [{ ...l, a, b }] : [];
  });
  // Between layers: the arrows at one side of a box each have their own point, in the order of where they go.
  const between = joined.filter((l) => l.a.layer !== l.b.layer).map((l) => ({ l, high: l.a.layer < l.b.layer ? l.a : l.b, low: l.a.layer < l.b.layer ? l.b : l.a, hops: [] as Hop[] }));
  const port = (w0: (typeof between)[number], end: "high" | "low"): number => {
    const box = w0[end];
    const other = end === "high" ? "low" : "high";
    const here = between.filter((o) => o[end] === box).sort((p, q) => mid(p[other]) - mid(q[other]) || between.indexOf(p) - between.indexOf(q));
    return mid(box) + (here.indexOf(w0) - (here.length - 1) / 2) * Math.min(0.6, (box.box[2] * 0.72) / here.length);
  };
  for (const b of between) {
    let x0 = port(b, "high");
    const end = port(b, "low");
    for (let k = b.high.layer; k < b.low.layer; k++) {
      let x1 = end;
      if (k + 1 < b.low.layer) {
        // Past a layer it does not stop at: through the nearest opening between that layer's boxes.
        const row = boxes.filter((o) => o.layer === k + 1);
        const edges = [x + nameW - 0.02, ...row.flatMap((o) => [o.box[0], o.box[0] + o.box[2]]), x + w - 0.04];
        const openings = Array.from({ length: edges.length / 2 }, (_, i) => [edges[2 * i], edges[2 * i + 1]]).filter(([p, q]) => q - p > 0.2).map(([p, q]) => (p + q) / 2);
        x1 = openings.sort((p, q) => Math.abs(p - x0) + Math.abs(p - end) - Math.abs(q - x0) - Math.abs(q - end))[0] ?? x0;
      } else if (Math.abs(x0 - end) < (between.filter((o) => o.low === b.low).length === 1 ? 0.3 : 0.2)) x1 = x0; // no kink for so little
      b.hops.push({ x0, x1, lane: 0 });
      x0 = x1;
    }
  }
  const hopsIn = (k: number) => between.flatMap((b) => (k >= b.high.layer && k < b.low.layer ? [b.hops[k - b.high.layer]] : []));
  const laneCounts = Array.from({ length: Math.max(0, n - 1) }, (_, k) => shareLanes(hopsIn(k)));
  const wish = Math.max(GAP, LANE * Math.max(1, ...laneCounts) + 0.14);
  const gapH = one ? 0 : Math.max(GAP, Math.min(wish, (h - LAYER_MIN * n) / (n - 1)));
  const bandH = Math.min(one ? 2.6 : 2.2, (h - gapH * (n - 1)) / n);
  const top = y + (h - (bandH * n + gapH * (n - 1))) / 2;
  d.layers.forEach((l, i) => {
    const by = top + i * (bandH + gapH);
    bands.push({ name: l.name, box: [x, by, w, bandH], nameBox: [x + 0.2, by + 0.1, nameW - 0.35, bandH - 0.2] });
    for (const b of boxes) if (b.layer === i) b.box = [b.box[0], by + 0.15, b.box[2], bandH - 0.3];
  });
  const size = lettering(boxes, 20);

  const arrows: DiagramGeometry["arrows"] = [];
  for (const { a, b, from, to } of joined) {
    if (a.layer !== b.layer) continue;
    const fwd = b.col > a.col;
    const cy = a.box[1] + a.box[3] / 2;
    if (Math.abs(a.col - b.col) === 1) {
      const both = d.links.some((o) => o.from === to && o.to === from);
      const yy = both ? cy + (fwd ? -0.14 : 0.14) : cy;
      arrows.push({ points: fwd ? [[a.box[0] + a.box[2], yy], [b.box[0], yy]] : [[a.box[0], yy], [b.box[0] + b.box[2], yy]] });
    } else {
      const up = a.box[1] - 0.1;
      arrows.push({ points: [[mid(a), a.box[1]], [mid(a), up], [mid(b), up], [mid(b), b.box[1]]] });
    }
  }
  for (const b of between) {
    const points: [number, number][] = [[b.hops[0].x0, b.high.box[1] + b.high.box[3]]];
    b.hops.forEach((hop, i) => {
      if (!turns(hop)) return;
      const k = b.high.layer + i;
      const yy = bands[k].box[1] + bandH + ((hop.lane + 0.5) * gapH) / Math.max(1, laneCounts[k]);
      points.push([hop.x0, yy], [hop.x1, yy]);
    });
    points.push([b.hops[b.hops.length - 1].x1, b.low.box[1]]);
    arrows.push({ points: b.l.a === b.high ? points : points.reverse(), label: b.l.label });
  }
  placeLabels(arrows, boxes.map((b) => b.box), bands.map((b) => b.box), [x, y, w, h]);
  let nameSize = 16;
  while (nameSize > 12 && bands.some((b) => (linesOf(b.name, b.nameBox[2], nameSize, true) * nameSize * 1.2) / 72 > b.nameBox[3] - 0.08)) nameSize--;
  return { bands: one ? [] : bands, boxes, arrows, ...size, nameSize };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const E = (v: number) => Math.round(v * 914400);

/** The diagram as PowerPoint shapes (fragments for the slide's shape tree). */
export function diagramShapes(g: DiagramGeometry): string[] {
  const out: string[] = [];
  const xfrm = (r: Rect) => `<a:xfrm><a:off x="${E(r[0])}" y="${E(r[1])}"/><a:ext cx="${Math.max(1, E(r[2]))}" cy="${Math.max(1, E(r[3]))}"/></a:xfrm>`;
  const tint = (m: number) => `<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="${m}"/><a:lumOff val="${100000 - m}"/></a:schemeClr></a:solidFill>`;
  const para = (t: string, size: number, bold: boolean, color: string, algn = "ctr") =>
    `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="en-GB" sz="${size * 100}" b="${bold ? 1 : 0}" dirty="0"><a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:latin typeface="+mn-lt"/></a:rPr><a:t>${esc(t)}</a:t></a:r></a:p>`;
  const sp = (name: string, r: Rect, geom: string, fill: string, paras: string, anchor = "ctr", inset = 0.08, line = "<a:ln><a:noFill/></a:ln>") =>
    `<p:sp><p:nvSpPr><p:cNvPr id="0" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(r)}${geom}${fill}${line}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${E(inset)}" rIns="${E(inset)}" tIns="${E(0.04)}" bIns="${E(0.04)}" anchor="${anchor}"/><a:lstStyle/>${paras || "<a:p/>"}</p:txBody></p:sp>`;
  const rect = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  const round = '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 7000"/></a:avLst></a:prstGeom>';
  for (const b of g.bands) {
    out.push(sp(`Layer ${b.name}`, b.box, rect, tint(10000), ""));
    out.push(sp(`${b.name} name`, b.nameBox, rect, "<a:noFill/>", para(b.name, g.nameSize, true, "accent1", "l"), "ctr", 0));
  }
  for (const a of g.arrows) {
    const xs = a.points.map((p) => p[0]);
    const ys = a.points.map((p) => p[1]);
    const r: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    const w = Math.max(1, E(r[2]));
    const h = Math.max(1, E(r[3]));
    const pt = (p: [number, number]) => `<a:pt x="${E(p[0] - r[0])}" y="${E(p[1] - r[1])}"/>`;
    out.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="0" name="Arrow"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(r)}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${w}" h="${h}" fill="none"><a:moveTo>${pt(a.points[0])}</a:moveTo>${a.points.slice(1).map((p) => `<a:lnTo>${pt(p)}</a:lnTo>`).join("")}</a:path></a:pathLst></a:custGeom><a:noFill/><a:ln w="22225"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill><a:round/><a:tailEnd type="triangle" w="med" len="med"/></a:ln></p:spPr></p:sp>`,
    );
  }
  for (const b of g.boxes) out.push(sp(b.label, b.box, round, '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', para(b.label, g.labelSize, true, "bg1") + (b.detail ? para(b.detail, g.detailSize, false, "bg1") : ""), "ctr", 0.1));
  for (const a of g.arrows) if (a.label && a.labelAt) out.push(sp(`Arrow label`, a.labelAt, rect, '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>', para(a.label, 13, false, "tx1"), "ctr", 0.03));
  return out;
}

/** The same diagram in black and white for the report (inches → 96-dpi pixels). */
export function diagramSvg(g: DiagramGeometry, w: number, h: number): string {
  const P = (v: number) => (v * 96).toFixed(1);
  const pt = (s: number) => ((s * 96) / 72).toFixed(1);
  // Times in bold runs wider than the slide's typeface, which the sizes were measured in.
  const wide = (t: string, size: number, bold: boolean) => widthOf(t, size, bold) * (bold ? 1.12 : 1.04);
  const wrap = (t: string, width: number, size: number, bold: boolean): string[] => {
    const lines: string[] = [];
    let cur = "";
    for (const word of t.split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && wide(next, size, bold) > width) {
        lines.push(cur);
        cur = word;
      } else cur = next;
    }
    return cur ? [...lines, cur] : lines;
  };
  const block = (r: Rect, given: { text: string; size: number; bold: boolean }[], anchor: "middle" | "start", free = false) => {
    const pad = free ? 0 : 0.2;
    const set = (less: number) => given.flatMap((i) => wrap(i.text, r[2] - pad, i.size - less, i.bold).map((text) => ({ ...i, size: i.size - less, text })));
    const height = (ls: { size: number }[]) => ls.reduce((a, l) => a + (l.size * 1.2) / 72, 0);
    let less = 0;
    while (!free && less < 6 && (height(set(less)) > r[3] - 0.08 || set(less).some((l) => wide(l.text, l.size, l.bold) > r[2] - pad))) less++;
    const lines = set(less);
    const total = height(lines);
    let yy = r[1] + (r[3] - total) / 2;
    return lines
      .map((l) => {
        yy += (l.size * 1.2) / 72;
        return `<text x="${P(anchor === "middle" ? r[0] + r[2] / 2 : r[0])}" y="${P(yy - (l.size * 0.28) / 72)}" font-family="Tinos" font-size="${pt(l.size)}" font-weight="${l.bold ? 700 : 400}" text-anchor="${anchor}">${esc(l.text)}</text>`;
      })
      .join("");
  };
  const box = (r: Rect, fill: string, dash = "") => `<rect x="${P(r[0])}" y="${P(r[1])}" width="${P(r[2])}" height="${P(r[3])}" fill="${fill}" stroke="#000" stroke-width="1.4"${dash}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${P(w)}" height="${P(h)}"><defs><marker id="t" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs><rect width="100%" height="100%" fill="#fff"/>${g.bands.map((b) => box(b.box, "#f4f4f4", ' stroke-dasharray="5 4"') + block(b.nameBox, [{ text: b.name, size: g.nameSize, bold: true }], "start")).join("")}${g.arrows.map((a) => `<polyline points="${a.points.map((p) => `${P(p[0])},${P(p[1])}`).join(" ")}" fill="none" stroke="#000" stroke-width="1.6" marker-end="url(#t)"/>`).join("")}${g.boxes.map((b) => box(b.box, "#fff") + block(b.box, [{ text: b.label, size: g.labelSize, bold: true }, ...(b.detail ? [{ text: b.detail, size: g.detailSize, bold: false }] : [])], "middle")).join("")}${g.arrows.filter((a) => a.label && a.labelAt).map((a) => `<rect x="${P(a.labelAt![0])}" y="${P(a.labelAt![1])}" width="${P(a.labelAt![2])}" height="${P(a.labelAt![3])}" fill="#fff"/>` + block(a.labelAt!, [{ text: a.label!, size: 12, bold: false }], "middle", true)).join("")}</svg>`;
}
