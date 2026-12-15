/** Word-level difference between two versions of one paragraph. Pure and safe in the browser (the change list shows it). */

export interface Hunk {
  /** Characters [from, to) of the first text … */
  from: number;
  to: number;
  /** … replaced by these. */
  text: string;
}

const tokens = (s: string) => s.match(/[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu) ?? [];
/** Past this the middle is one change: a paragraph that different was rewritten. */
const MAX_CELLS = 1_500_000;

/** The places where `after` differs from `before`, in order, whole words at a time. */
export function wordDiff(before: string, after: string): Hunk[] {
  const a = tokens(before);
  const b = tokens(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const start = a.slice(0, head).join("").length;
  if (!x.length && !y.length) return [];
  if (!x.length || !y.length || x.length * y.length > MAX_CELLS) return [{ from: start, to: start + x.join("").length, text: y.join("") }];

  const w = y.length + 1;
  const len = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  const raw: Hunk[] = [];
  let at = start;
  let open: Hunk | null = null;
  for (let i = 0, j = 0; i < x.length || j < y.length; ) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      if (open) raw.push(open);
      open = null;
      at += x[i].length;
      i++;
      j++;
      continue;
    }
    open ??= { from: at, to: at, text: "" };
    if (j >= y.length || (i < x.length && len[(i + 1) * w + j] >= len[i * w + j + 1])) {
      at += x[i].length;
      open.to = at;
      i++;
    } else {
      open.text += y[j];
      j++;
    }
  }
  if (open) raw.push(open);
  // Changes with only a space between them read as one ("is comprised of" -> "consists of").
  const out: Hunk[] = [];
  for (const h of raw) {
    const last = out[out.length - 1];
    const gap = last ? before.slice(last.to, h.from) : "";
    if (last && /^\s*$/.test(gap)) {
      last.text += gap + h.text;
      last.to = h.to;
    } else out.push({ ...h });
  }
  return out;
}

export interface DiffPart {
  kind: "same" | "gone" | "new";
  text: string;
}

/** The two versions as one line of kept, removed and added pieces. */
export function diffParts(before: string, after: string): DiffPart[] {
  const out: DiffPart[] = [];
  let at = 0;
  for (const h of wordDiff(before, after)) {
    if (h.from > at) out.push({ kind: "same", text: before.slice(at, h.from) });
    if (h.to > h.from) out.push({ kind: "gone", text: before.slice(h.from, h.to) });
    if (h.text) out.push({ kind: "new", text: h.text });
    at = h.to;
  }
  if (at < before.length) out.push({ kind: "same", text: before.slice(at) });
  return out;
}
