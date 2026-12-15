/**
 * The free list a Formatting client gets: what we noticed in the writing and did
 * not touch. Plain words for students, never a rule's number and never how it
 * was found (CLAUDE.md: internal automation is not shown to clients). Pure.
 */

import { citationsIn, nameKey, writtenBlanks } from "@/lib/assembly/text-rules";
import type { ProseParagraph } from "@/lib/quality/prose";
import { scanVoice, type VoiceRule } from "@/lib/quality/voice-scan";
import type { CheckResult } from "@/lib/quality/types";
import type { Structure } from "./classify";

/** An industrial training report is the student's own account: "I" belongs in it. */
export const ownAccount = (text: string) => /\bSIWES\b|industrial (?:training|work)|\bIT report\b/i.test(text);

export interface ContentIssue {
  id: string;
  title: string;
  /** What it means for the student. */
  note: string;
  count: number;
  examples: string[];
}

const EXAMPLES = 5;
const group = (id: string, title: string, note: string, all: string[]): ContentIssue[] => {
  const unique = [...new Set(all.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean))];
  return unique.length ? [{ id, title, note, count: unique.length, examples: unique.slice(0, EXAMPLES).map((x) => (x.length > 220 ? `${x.slice(0, 219).trimEnd()}…` : x)) }] : [];
};

/** Which findings of the writing scan are worth a student's time; a thin paragraph or a weak verb is an editor's business. */
const STOCK: ReadonlySet<VoiceRule> = new Set(["opener", "promotional", "transition", "meta", "hollow"]);

/**
 * Citations against the reference list, both ways, only where the work cites by author and year.
 * `atLeast`: how many citations and entries there must be before that is taken as settled.
 */
export function citationsAgainstList(st: Structure, atLeast = 3): { missing: string[]; uncited: string[] } {
  const text = st.blocks.filter((b) => b.region === "body" && b.role !== "contents").map((b) => b.text).join("\n");
  const refs = st.blocks.filter((b) => b.role === "reference").map((b) => b.text);
  const keys = refs.map((r) => nameKey(r));
  // "Denning's (1987) model" cites Denning.
  const cites = citationsIn(text).map((c) => ({ ...c, name: nameKey(c.author.replace(/['’]s$/, "")) }));
  if (cites.length < atLeast || refs.length < atLeast) return { missing: [], uncited: [] };
  const yearIn = (key: string, year: string) => (/^n/i.test(year) ? /nd/.test(key) : key.includes(year.replace(/[a-z]$/, "")));
  const said = nameKey(text);
  return {
    missing: cites.filter((c) => c.name.length > 2 && !keys.some((r) => r.includes(c.name) && yearIn(r, c.year))).map((c) => c.raw),
    uncited: refs.filter((r) => {
      const lead = nameKey(/^[^,.(]+/.exec(r)?.[0] ?? "");
      return lead.length > 2 && !said.includes(lead) && !(lead.length > 25 && cites.some((c) => lead.includes(c.name)));
    }),
  };
}

/** Blanks nobody filled in: "[SUPERVISOR_NAME]", "[Student Name]", "(Accessed: [date])". */
const BLANK = /\[(?:insert|enter|type|add|your|student|matric|department|supervisor|name|date|institution|university|faculty|school|title|topic|month|year|day|signature|page|session|state|company|organi[sz]ation)\b[^\]\d]{0,60}\]|\b(?:lorem ipsum|TBD|XX{2,})\b/gi;
export const blanksIn = (st: Structure): string[] => {
  const text = st.blocks.filter((b) => b.role !== "contents").map((b) => b.text).join("\n");
  return [...new Set([...writtenBlanks(text), ...(text.match(BLANK) ?? [])])];
};

/** A diagram still in the code of a drawing tool ("flowchart LR A[…] --> B[…]"): a reader sees the code, not a picture. */
const DIAGRAM_CODE = /^\s*(?:flowchart|graph|sequenceDiagram|classDiagram|erDiagram|stateDiagram(?:-v2)?|gantt)\s+(?:(?:LR|RL|TB|TD|BT)\b)?.*(?:-->|---|->>|\[|\{)/;
export const isDiagramCode = (text: string) => DIAGRAM_CODE.test(text);
export const diagramCodeIn = (st: Structure): { text: string; chapter: number | null }[] => st.blocks.filter((b) => b.region === "body" && isDiagramCode(b.text)).map((b) => ({ text: b.text, chapter: b.chapter }));

export function contentIssues(st: Structure, checks: readonly CheckResult[]): ContentIssue[] {
  const prose: ProseParagraph[] = [];
  let section: string | null = null;
  let first = false;
  const index = new Map<number, number>();
  for (const b of st.blocks) {
    if (b.region !== "body") continue;
    if (["h1", "h2", "h3"].includes(b.role)) {
      section = b.text;
      first = true;
    } else if (b.role === "body" && b.text.length > 60) {
      const chapter = b.chapter ?? 1;
      const i = (index.get(chapter) ?? 0) + 1;
      index.set(chapter, i);
      prose.push({ chapter, index: i, section, text: b.text, firstInSection: first });
      first = false;
    }
  }
  const voice = scanVoice(prose);
  const where = (f: { chapter: number; quote: string }) => (st.chapters.length ? `Chapter ${f.chapter}: "${f.quote}"` : `"${f.quote}"`);

  const { missing, uncited } = citationsAgainstList(st);
  const failed = (id: string) => checks.find((c) => c.id === id)?.issues ?? [];
  const quoted = (id: string) => failed(id).map((i) => i.message + (i.quote ? ` "${i.quote}"` : ""));

  return [
    ...group("missing-references", "Citations that are not in your reference list", "A supervisor checks these first. Add the full reference for each one, or take the citation out.", missing),
    ...group("uncited-references", "References you never cite", "Every work in the list should be cited somewhere in your chapters. Cite it, or remove it.", uncited),
    ...group("double-references", "Works listed twice", "Keep one entry for each work.", failed("R6").map((i) => i.quote ?? "")),
    ...group("blanks", "Blanks still to be filled", "These look like gaps you meant to come back to.", blanksIn(st)),
    ...group("diagram-code", "Diagrams that show as code", "The drawing did not come through: the reader sees its instructions instead of the picture. Put the picture itself in its place.", diagramCodeIn(st).map((d) => d.text)),
    ...group("captions", "Tables and pictures with no caption", "Give each one a title, so it appears in your lists of tables and figures.", [...quoted("T5"), ...quoted("FG1")]),
    ...group("mentions", "Tables and figures the text does not match", "Either the number in the sentence is wrong, or the table or figure is missing or never mentioned.", [...quoted("C1"), ...quoted("C2")]),
    ...group("sources", "Figures that do not say where they came from", "Add the source, or (Author, Year) if you made the figure yourself.", failed("FG4").map((i) => i.quote ?? "")),
    ...group("stock-phrases", "Sentences that read as machine-written or copied", "Examiners notice stock phrases. Say the same thing in your own plain words.", voice.filter((f) => STOCK.has(f.rule)).map(where)),
    // An industrial training report is the student's own account: "I" belongs in it.
    ...group("first-person", "First person in the main chapters", 'Most departments expect "the researcher" or "the study" instead of "I" or "we".', ownAccount(st.blocks.map((b) => b.text).join("\n")) ? [] : voice.filter((f) => f.rule === "first_person").map(where)),
    ...group("no-source", "Claims with no source", "Add a citation, or say how you know.", voice.filter((f) => f.rule === "unsupported_claim").map(where)),
  ];
}
