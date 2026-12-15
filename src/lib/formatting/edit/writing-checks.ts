/**
 * The writing half of the full check on an Editing & Formatting order (12 Dec 2026), as rules
 * beside the formatting ones, so one list says what still stops the document.
 *
 * Which of HQ's 89 report checks apply to a client's own document, and why the rest cannot, is
 * written in docs/BUILD_LOG.md (12 Dec 2026). In short: everything about the page, the voice
 * scan, citations, references, numbering, captions and blanks applies; the checks that ask
 * whether a report has the sections EduCraft would have written do not, because the client may
 * send a proposal, one chapter or a whole project. Pure.
 */

import { referenceDuplicateKey } from "@/lib/assembly/text-rules";
import { result, shortQuote, type CheckResult, type QualityIssue, type Severity } from "@/lib/quality/types";
import { voiceCheck } from "@/lib/quality/voice-scan";
import { blanksIn, citationsAgainstList, diagramCodeIn } from "../engine/content-issues";
import type { Structure } from "../engine/classify";
import { mustGo, scanParagraphs } from "./pass";
import { matchChecks, settled, type ReferenceCheck } from "./references";

export const WRITING_RULES: readonly { id: string; title: string; severity: Severity; fix: string }[] = [
  { id: "VOICE", title: "Nothing reads as machine-written or copied", severity: "MAJOR", fix: "Rewrite the sentence in plain, specific words." },
  { id: "CITES", title: "Every citation is in the reference list", severity: "CRITICAL", fix: "Add the full reference from the source itself, correct the name or year, or take the citation out. Never make up a reference." },
  { id: "SRC", title: "Every reference was checked against a published source", severity: "CRITICAL", fix: "Open the source. Correct the entry, or mark it as checked in the list of references on this tab." },
  { id: "BLANKS", title: "No blank is left to fill in", severity: "CRITICAL", fix: "Fill it in from the order's details, or ask the client." },
  { id: "DIAG", title: "No diagram shows as code", severity: "MAJOR", fix: "Draw the diagram and put the picture in its place, with a caption." },
];
/** Told, never blocked: taking a work out of the list is the client's decision. */
export const WRITING_ADVICE: readonly { id: string; title: string; severity: Severity; fix: string }[] = [
  { id: "UNCITED", title: "Every reference is cited", severity: "MINOR", fix: "Cite it where it was used, or ask the client whether it should come out." },
];

const rule = (id: string) => [...WRITING_RULES, ...WRITING_ADVICE].find((r) => r.id === id)!;

function make(id: string, issues: Omit<QualityIssue, "level" | "fix">[], na?: string): CheckResult {
  const r = rule(id);
  const all = issues.map((i): QualityIssue => ({ ...i, level: "FAIL", fix: r.fix, quote: i.quote ? shortQuote(i.quote, 200) : null }));
  return result({ id, layer: "voice", title: r.title, severity: r.severity }, all, { pass: r.title, fail: all.length === 1 ? all[0].message : `${all[0]?.message ?? ""} (${all.length} places)`, na }, { na: Boolean(na) && !all.length });
}

/**
 * The references, judged when they are looked at and not when the file was read: marking one as
 * checked counts at once. `checked` null: they were never looked up.
 */
export function sourceCheck(entries: readonly string[], checked: readonly ReferenceCheck[] | null): CheckResult {
  if (!entries.length) return make("SRC", [], "The document has no reference list.");
  if (checked === null) return make("SRC", [{ message: `The ${entries.length} references have not been checked yet.` }]);
  const { known, unknown } = matchChecks(entries, checked);
  const seen = new Set<string>();
  const once = (t: string) => {
    const k = referenceDuplicateKey(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  return make("SRC", [
    ...unknown.filter(once).map((e) => ({ message: "Not checked yet: this entry is new, or it was changed.", quote: e })),
    ...known.filter((k) => !settled(k) && once(k.text)).map((k) => ({ message: k.note, quote: k.text })),
  ]);
}

export const referenceEntries = (st: Structure): string[] => st.blocks.filter((b) => b.role === "reference" && b.text).map((b) => b.text);

/** Every writing check but the references (`sourceCheck`). */
export function writingChecks(st: Structure): CheckResult[] {
  const prose = st.blocks.filter((b) => b.region === "body" && (b.role === "body" || b.role === "list") && b.text.split(" ").length > 2);
  let section: string | null = null;
  const sections = new Map<unknown, string | null>();
  for (const b of st.blocks) {
    if (["h1", "h2", "h3"].includes(b.role)) section = b.text;
    sections.set(b, section);
  }
  const voice = voiceCheck(scanParagraphs(prose.map((b) => ({ chapter: b.chapter, section: sections.get(b) ?? null, role: b.role, region: "body" as const })), prose.map((b) => b.text)).filter(mustGo));

  const { missing, uncited } = citationsAgainstList(st, prose.some((b) => /\[\d{1,3}(?:[,\s–-]+\d{1,3})*\]/.test(b.text)) ? 3 : 1); // a work that cites by [1] has few names to match
  return [
    { ...voice, id: "VOICE", title: rule("VOICE").title, issues: voice.issues.filter((i) => i.level === "FAIL"), summary: voice.status === "FAIL" ? `${voice.issues.length} sentence${voice.issues.length === 1 ? "" : "s"} to rewrite.` : rule("VOICE").title },
    make("CITES", [...new Set(missing)].map((m) => ({ message: "Cited, but not in the reference list.", quote: m }))),
    make("BLANKS", blanksIn(st).map((b) => ({ message: "Still to be filled in.", quote: b }))),
    make("DIAG", diagramCodeIn(st).map((d) => ({ message: "The reader sees the drawing's code, not the drawing.", chapter: d.chapter, quote: d.text }))),
    make("UNCITED", uncited.map((u) => ({ message: "In the list, but never cited.", quote: u }))),
  ];
}
