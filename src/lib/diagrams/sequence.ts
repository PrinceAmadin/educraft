/**
 * UML sequence diagrams (15 Dec 2026, founder: a computing report's Chapter Three is
 * requirements and explained UML diagrams). Graphviz cannot lay out lifelines, so a
 * sequence diagram is described as plain data (who takes part, then the messages in
 * order) and drawn here: actors as stick figures, objects as boxes, dashed lifelines,
 * activation bars, solid arrows for calls, dashed ones for replies, and alt/opt/loop
 * frames. Same house style as the Graphviz figures: black on white, Times.
 *
 * Pure: data in, SVG out. render.ts turns the SVG into the report's picture.
 */

export interface SequenceParticipant {
  id: string;
  label: string;
  /** A person or outside system, drawn as a stick figure. */
  actor?: boolean;
}

export type SequenceStep =
  | { type: "message" | "reply"; from: string; to: string; text: string }
  | { type: "alt" | "opt" | "loop"; text: string }
  | { type: "else"; text: string }
  | { type: "end" };

export interface SequenceSpec {
  participants: SequenceParticipant[];
  steps: SequenceStep[];
}

export class SequenceRejected extends Error {}

export const MAX_PARTICIPANTS = 7;
export const MAX_STEPS = 40;

const FRAMES = new Set(["alt", "opt", "loop"]);
const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The model's reply (or a stored one) as a checked spec; throws SequenceRejected saying what is wrong. */
export function parseSequence(raw: unknown): SequenceSpec {
  const o = (raw ?? {}) as { participants?: unknown; steps?: unknown };
  const list = Array.isArray(o.participants) ? (o.participants as Record<string, unknown>[]) : [];
  const participants = list.map((p) => ({ id: text(p?.id), label: text(p?.label) || text(p?.id), actor: p?.actor === true }));
  if (participants.length < 2) throw new SequenceRejected("A sequence diagram needs at least two participants.");
  if (participants.length > MAX_PARTICIPANTS) throw new SequenceRejected(`At most ${MAX_PARTICIPANTS} participants fit on the page; merge or leave some out.`);
  const ids = new Set(participants.map((p) => p.id));
  if (ids.size !== participants.length || ids.has("")) throw new SequenceRejected("Every participant needs its own id.");

  const steps: SequenceStep[] = [];
  const open: string[] = [];
  let messages = 0;
  for (const s of Array.isArray(o.steps) ? (o.steps as Record<string, unknown>[]) : []) {
    const type = text(s?.type);
    if (type === "message" || type === "reply") {
      const from = text(s.from), to = text(s.to);
      for (const id of [from, to]) if (!ids.has(id)) throw new SequenceRejected(`"${id}" is not one of the participants.`);
      if (!text(s.text)) throw new SequenceRejected(`The message from "${from}" to "${to}" has no text.`);
      steps.push({ type, from, to, text: text(s.text) });
      messages++;
    } else if (FRAMES.has(type)) {
      steps.push({ type: type as "alt", text: text(s.text) });
      open.push(type);
    } else if (type === "else") {
      if (open.at(-1) !== "alt") throw new SequenceRejected('An "else" must be inside an "alt".');
      steps.push({ type, text: text(s.text) });
    } else if (type === "end") {
      if (!open.pop()) throw new SequenceRejected('An "end" closes no frame.');
      steps.push({ type });
    } else throw new SequenceRejected(`"${type}" is not a kind of step.`);
  }
  if (open.length) throw new SequenceRejected(`The "${open.at(-1)}" frame is never closed with an "end".`);
  if (!messages) throw new SequenceRejected("The diagram has no messages.");
  if (steps.length > MAX_STEPS) throw new SequenceRejected(`The diagram has ${steps.length} steps; ${MAX_STEPS} at most fit on one page.`);
  return { participants, steps };
}

const FONT = 13;
const LINE = 15;
const HEAD_W = 112;
const LABEL_W = 170;
const PAD = 14;
/** How far a frame reaches past the outermost lifeline in it. */
const FRAME = 58;

/** Width of a line of Times at `size`, near enough to lay out by. */
export function textWidth(s: string, size = FONT): number {
  let w = 0;
  for (const c of s) w += /[iljtf.,;:'|!()[\] ]/.test(c) ? 0.31 : /[mwMW@%]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.69 : 0.49;
  return w * size;
}

export function wrap(s: string, max: number, size = FONT): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  return lines;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A UML actor standing in a box `w` wide whose top is y: 44 high, the label goes under it. */
export function stickFigure(cx: number, y: number): string {
  return (
    `<circle cx="${r1(cx)}" cy="${r1(y + 7)}" r="7" fill="white" stroke="black"/>` +
    `<path d="M${r1(cx)},${r1(y + 14)} V${r1(y + 30)} M${r1(cx - 13)},${r1(y + 20)} H${r1(cx + 13)} M${r1(cx)},${r1(y + 30)} L${r1(cx - 11)},${r1(y + 44)} M${r1(cx)},${r1(y + 30)} L${r1(cx + 11)},${r1(y + 44)}" fill="none" stroke="black"/>`
  );
}

const label = (lines: string[], x: number, y: number, anchor: "start" | "middle", opts = "") =>
  lines.map((l, i) => `<text x="${r1(x)}" y="${r1(y + i * LINE)}" text-anchor="${anchor}" font-family="Times New Roman" font-size="${FONT}"${opts}>${esc(l)}</text>`).join("");

interface Frame {
  type: string;
  top: number;
  lo: number;
  hi: number;
  depth: number;
  /** The right edge a self-message's label needs. */
  reach: number;
  guard: string;
  dividers: { y: number; text: string }[];
}

/** The spec as an SVG (points, like Graphviz's) with its size. */
export function sequenceSvg(raw: unknown): { svg: string; width: number; height: number } {
  const { participants, steps } = parseSequence(raw);
  const at = new Map(participants.map((p, i) => [p.id, i]));
  const heads = participants.map((p) => {
    const lines = wrap(p.label, HEAD_W - 16);
    return { lines, w: Math.max(p.actor ? 60 : 84, ...lines.map((l) => textWidth(l) + 18)) };
  });

  // Columns: far enough apart for the boxes, then for every message's label.
  const gap = heads.slice(1).map((h, i) => (h.w + heads[i].w) / 2 + 18);
  let right = heads.at(-1)!.w / 2;
  for (const s of steps) {
    if (s.type !== "message" && s.type !== "reply") continue;
    const a = at.get(s.from)!, b = at.get(s.to)!;
    const need = Math.max(...wrap(s.text, LABEL_W).map((l) => textWidth(l)));
    if (a === b) {
      if (a < gap.length) gap[a] = Math.max(gap[a], need + 52);
      else right = Math.max(right, need + 46);
      continue;
    }
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const have = gap.slice(lo, hi).reduce((t, g) => t + g, 0);
    const short = need + 26 - have;
    if (short > 0) for (let i = lo; i < hi; i++) gap[i] += short / (hi - lo);
  }
  const left = Math.max(heads[0].w / 2, FRAME) + PAD;
  const x = [left];
  for (const g of gap) x.push(x.at(-1)! + g);
  const width = x.at(-1)! + Math.max(right, FRAME) + PAD + 12;

  const headH = Math.max(...participants.map((p, i) => (p.actor ? 48 : 12) + heads[i].lines.length * LINE + (p.actor ? 2 : 8)));
  const top = PAD;
  let y = top + headH + 12;

  const body: string[] = [];
  const frames: string[] = [];
  const span = new Map<number, { from: number; to: number }>();
  const touch = (i: number, yy: number, opens: boolean) => {
    if (participants[i].actor) return;
    const s = span.get(i);
    if (s) s.to = Math.max(s.to, yy);
    else if (opens) span.set(i, { from: yy, to: yy });
  };
  const stack: Frame[] = [];
  const edge = (i: number, towards: number) => (participants[i].actor ? 0 : 4 * Math.sign(towards));

  for (const s of steps) {
    if (s.type === "message" || s.type === "reply") {
      const a = at.get(s.from)!, b = at.get(s.to)!;
      for (const f of stack) {
        f.lo = Math.min(f.lo, a, b);
        f.hi = Math.max(f.hi, a, b);
      }
      const lines = wrap(s.text, LABEL_W);
      const dash = s.type === "reply" ? ` stroke-dasharray="6 4"` : "";
      y += lines.length * LINE + 6;
      if (a === b) {
        const x0 = x[a] + edge(a, 1);
        body.push(`<path d="M${r1(x0)},${r1(y - 8)} h26 v14 h-20" fill="none" stroke="black"${dash}/>`, arrow(x0, y + 6, -1, false), label(lines, x0 + 32, y - (lines.length - 1) * LINE + 2, "start"));
        touch(a, y - 12, true);
        touch(a, y + 12, true);
        for (const f of stack) f.reach = Math.max(f.reach, x0 + 40 + Math.max(...lines.map((l) => textWidth(l))));
        y += 14;
      } else {
        const dir = b > a ? 1 : -1;
        const x0 = x[a] + edge(a, dir), x1 = x[b] - edge(b, dir);
        body.push(`<line x1="${r1(x0)}" y1="${r1(y)}" x2="${r1(x1 - (s.type === "reply" ? 0 : dir * 6))}" y2="${r1(y)}" stroke="black"${dash}/>`, arrow(x1, y, dir, s.type === "reply"));
        const ly = y - 5 - (lines.length - 1) * LINE;
        const lw = Math.max(...lines.map((l) => textWidth(l)));
        // A white ground, so a lifeline the label crosses does not run through the words.
        if (Math.abs(a - b) > 1) body.push(`<rect x="${r1((x0 + x1) / 2 - lw / 2 - 3)}" y="${r1(ly - 11)}" width="${r1(lw + 6)}" height="${r1(lines.length * LINE - 1)}" fill="white"/>`);
        body.push(label(lines, (x0 + x1) / 2, ly, "middle"));
        touch(a, y, s.type === "message");
        touch(b, y, s.type === "message");
        y += 6;
      }
    } else if (s.type === "else") {
      const f = stack.at(-1)!;
      y += 10;
      f.dividers.push({ y, text: s.text });
      y += LINE + 2;
    } else if (s.type === "end") {
      const f = stack.pop()!;
      y += 10;
      const inset = 6 * f.depth;
      const fx = x[Math.min(f.lo, participants.length - 1)] - FRAME + inset;
      const fw = Math.max(f.hi >= f.lo ? x[f.hi] + FRAME - inset : 0, f.reach + 6 - inset, fx + FRAME) - fx;
      const tab = textWidth(f.type) + 16;
      frames.push(
        `<rect x="${r1(fx)}" y="${r1(f.top)}" width="${r1(fw)}" height="${r1(y - f.top)}" fill="none" stroke="black"/>`,
        `<path d="M${r1(fx)},${r1(f.top)} h${r1(tab)} v12 l-6,6 h${r1(6 - tab)} z" fill="#f2f2f2" stroke="black"/>`,
        label([f.type], fx + 6, f.top + 13, "start", ` font-weight="bold"`),
        ...f.dividers.map((d) => `<line x1="${r1(fx)}" y1="${r1(d.y)}" x2="${r1(fx + fw)}" y2="${r1(d.y)}" stroke="black" stroke-dasharray="6 4"/>`),
      );
      body.push(guard(f.guard, Math.max(fx + tab + 8, x[f.lo] + 10), f.top + 13), ...f.dividers.map((d) => guard(d.text, fx + 10, d.y + 14)));
      y += 6;
    } else {
      y += 12;
      stack.push({ type: s.type, top: y, lo: participants.length, hi: -1, depth: stack.length, reach: 0, guard: s.text, dividers: [] });
      y += LINE + 4;
    }
  }
  const bottom = y + 14;
  const height = bottom + PAD;

  const out: string[] = [];
  participants.forEach((p, i) => {
    out.push(`<line x1="${r1(x[i])}" y1="${r1(top + headH)}" x2="${r1(x[i])}" y2="${r1(bottom)}" stroke="black" stroke-dasharray="5 4" stroke-width="0.8"/>`);
    const { lines, w } = heads[i];
    if (p.actor) out.push(stickFigure(x[i], top + headH - lines.length * LINE - 50), label(lines, x[i], top + headH - (lines.length - 1) * LINE - 5, "middle"));
    else {
      const h = lines.length * LINE + 14;
      out.push(`<rect x="${r1(x[i] - w / 2)}" y="${r1(top + headH - h)}" width="${r1(w)}" height="${h}" fill="white" stroke="black"/>`, label(lines, x[i], top + headH - h + 19, "middle"));
    }
  });
  out.push(...frames);
  for (const [i, s] of span) out.push(`<rect x="${r1(x[i] - 4)}" y="${r1(s.from - 3)}" width="8" height="${r1(Math.max(10, s.to - s.from + 6))}" fill="white" stroke="black"/>`);

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(width)}pt" height="${r1(height)}pt" viewBox="0 0 ${r1(width)} ${r1(height)}"><rect width="100%" height="100%" fill="white"/>${out.join("")}${body.join("")}</svg>`,
    width,
    height,
  };
}

function arrow(x: number, y: number, dir: number, open: boolean): string {
  const bx = x - dir * 8;
  return open
    ? `<path d="M${r1(bx)},${r1(y - 4)} L${r1(x)},${r1(y)} L${r1(bx)},${r1(y + 4)}" fill="none" stroke="black"/>`
    : `<path d="M${r1(x)},${r1(y)} L${r1(bx)},${r1(y - 4)} V${r1(y + 4)} Z" fill="black" stroke="black"/>`;
}

function guard(s: string, x: number, y: number): string {
  if (!s) return "";
  const t = `[${s.replace(/^\[|\]$/g, "")}]`;
  return `<rect x="${r1(x - 2)}" y="${r1(y - 11)}" width="${r1(textWidth(t) + 6)}" height="14" fill="white"/>${label([t], x, y, "start", ` font-style="italic"`)}`;
}

export const SEQUENCE_SCHEMA = {
  type: "object",
  properties: {
    participants: {
      type: "array",
      description: "Who takes part, left to right in the order they are first used; the user first.",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "A short id used by the steps." },
          label: { type: "string", description: "The name on the box, as the chapter names it." },
          actor: { type: "boolean", description: "true for a person or outside system, drawn as a stick figure." },
        },
        required: ["id", "label"],
      },
    },
    steps: {
      type: "array",
      description: 'The messages from top to bottom. A frame opens with "alt", "opt" or "loop" (text is its condition), may switch with "else" (alt only), and closes with "end".',
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["message", "reply", "alt", "opt", "loop", "else", "end"] },
          from: { type: "string" },
          to: { type: "string" },
          text: { type: "string", description: "The call, the data returned, or the frame's condition. Ten words at most." },
        },
        required: ["type"],
      },
    },
  },
  required: ["participants", "steps"],
} as const;
