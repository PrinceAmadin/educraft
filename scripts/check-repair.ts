/**
 * "Fix only what failed" (17 Dec 2026): the shared repair engine's rules, with no database and no Claude.
 *   npm run check:repair
 */
import { applyPatches, codeFixes, lockViolation, MAX_ROUNDS, parseEdits, shouldContinue } from "../src/lib/repair/engine";
import { fixSentenceDashes } from "../src/lib/assembly/text-rules";
import { applyReportFixes } from "../src/lib/repair/report-fixes";
import { chapterTextHash } from "../src/lib/quality/chapter-hash";
import { reportFailure } from "../src/lib/repair/report-repair";
import { entFailure } from "../src/lib/ent/ent-repair";
import { slidesNamed } from "../src/lib/presentation/deck-repair";
import { openLines, paperFailure } from "../src/lib/publication/paper-repair";
import type { PaperCheck } from "../src/lib/publication/paper-rules";

let passed = 0;
const failures: string[] = [];
const check = (label: string, ok: boolean, detail = "") => (ok ? passed++ : failures.push(detail ? `${label} — ${detail}` : label));
const none = new Set<string>();

// Locks
check("a reworded sentence keeps its numbers and citations", lockViolation({ find: "Accuracy rose to 82.9% (Bello, 2020).", replace: "Accuracy reached 82.9% (Bello, 2020)." }, none) === null);
check("a changed number is refused", /number/.test(lockViolation({ find: "Accuracy rose to 82.9% here.", replace: "Accuracy rose to 85.0% here." }, none) ?? ""));
check("an added number is refused", /number/.test(lockViolation({ find: "Accuracy rose sharply here.", replace: "Accuracy rose by 12% here." }, none) ?? ""));
check("a removed number is refused unless the failure allows it", /removes/.test(lockViolation({ find: "It took 41 mice in all.", replace: "It took the mice in all." }, none) ?? ""));
check("a report's cross-reference may go (EC-00035)", lockViolation({ find: "consistent with the role that Section 3.1 and Section 3.4 indicate in the study.", replace: "consistent with the research-support role set out in the method." }, none) === null);
check("dropping a cross-reference never frees a result beside it", /removes/.test(lockViolation({ find: "As Table 3.54 shows, it gives 82.9% accuracy.", replace: "The model's accuracy is high." }, none) ?? ""));
check("a changed cross-reference number is not a finding either", lockViolation({ find: "as Chapter 4 shows", replace: "as the results show" }, none) === null);
check("... and allowed when it does (an abstract cut to length)", lockViolation({ find: "It took 41 mice in all.", replace: "It took the mice in all." }, new Set(["numbers"])) === null);
check("an added citation is refused", /citation/.test(lockViolation({ find: "This is well known in the field.", replace: "This is well known in the field [7]." }, none) ?? ""));
check("a changed citation is refused", /citation/.test(lockViolation({ find: "as shown before (Ade, 2019).", replace: "as shown before (Ade, 2021)." }, none) ?? ""));
check("a heading line is refused", /heading/.test(lockViolation({ find: "[H2] Results and discussion", replace: "[H2] Results" }, none) ?? ""));
check("a figure marker is refused", /figure/.test(lockViolation({ find: "[IMAGE: word/media/a.png | 500x300]", replace: "" }, none) ?? ""));
check("a table row is refused", Boolean(lockViolation({ find: "| Logistic regression | 82.9 |", replace: "| LR | 82.9 |" }, none)));
check("new paragraphs are refused", /paragraphs/.test(lockViolation({ find: "One sentence here.", replace: "One.\n\nTwo.\n\nThree." }, none) ?? ""));

// Applying edits
const doc = { body: "The model was trained on the data. The model was tested on held-out mice.", abstract: "Short abstract here, with 41 mice." };
const a = applyPatches(doc, [
  { part: "body", find: "The model was", replace: "It was" },
  { part: "body", find: "tested on held-out mice.", replace: "evaluated on held-out mice." },
  { part: "abstract", find: "Short", replace: "Brief" },
  { part: "nope", find: "anything at all", replace: "x" },
  { part: "abstract", find: "with 41 mice.", replace: "with 40 mice." },
], none);
check("an anchor that occurs twice is refused", a.refused.some((r) => /appears 2 times/.test(r.reason)));
check("an exact, unique anchor is applied", a.doc.body.endsWith("evaluated on held-out mice."));
check("a too-short anchor is refused", a.refused.some((r) => /shorter/.test(r.reason)));
check("an unknown part is refused", a.refused.some((r) => /no part/.test(r.reason)));
check("a changed number is refused when applying", a.refused.some((r) => /number/.test(r.reason)) && a.doc.abstract.includes("41 mice"));
check("a refused edit changes nothing", a.doc.abstract === doc.abstract);
check("a rewrite in disguise is refused", applyPatches({ b: "A short anchor text." }, [{ part: "b", find: "A short anchor text.", replace: "x ".repeat(400) }], none).refused.length === 1);

// Free code fixes
const fixed = codeFixes({ body: "A train–test split was used — it was small.\n[H2] Data – overview\nWong et al reported it.  Twice." }, [{ id: "P2" }, { id: "P4" }]);
check("a compound dash becomes a hyphen", fixed.doc.body.includes("train-test"));
check("a separator dash becomes a comma", fixed.doc.body.includes("used, it was small."));
check("a heading line is never touched by code", fixed.doc.body.includes("[H2] Data – overview"));
check("et al. gets its full stop", fixed.doc.body.includes("et al. reported"));
check("double spaces go", fixed.doc.body.includes("it.  Twice") === false);
check("the builder hyphenates en-dash compounds", fixSentenceDashes("a train–test split").text === "a train-test split" && fixSentenceDashes("2000–2023").text === "2000–2023");

// When to stop
check("round 1 always runs", shouldContinue([5], 0));
check("a round that shrank the failures earns another", shouldContinue([5, 3], 1));
check("a round that fixed nothing ends it", !shouldContinue([5, 5], 1) && !shouldContinue([5, 6], 1));
check("the same failure, measurably moved, earns another round", shouldContinue([["PQ3: 281 words"], ["PQ3: 260 words"]], 1));
check("the same failure, unchanged, ends it", !shouldContinue([["PQ3: 260 words"], ["PQ3: 260 words"]], 1));
check(`never more than ${MAX_ROUNDS} rounds`, !shouldContinue([9, 7, 5, 3], MAX_ROUNDS));

// Claude's reply
check("edits are read from the tool's object", parseEdits({ edits: [{ part: "body", find: "abc defgh", replace: "x" }] }).length === 1);
check("... or from a JSON string", parseEdits(JSON.stringify({ edits: [{ part: "body", find: "abc defgh", replace: "x" }] })).length === 1);
check("malformed edits are dropped", parseEdits({ edits: [{ part: "body" }, null, 3] }).length === 0);

// Papers: what the engine may fix
const c = (id: string, details: string[] = [], summary = "s"): PaperCheck => ({ id, title: id, status: "FAIL", summary, details });
check("an abstract too long is fixable, numbers may go", paperFailure(c("PQ3"))[0]?.part === "abstract" && paperFailure(c("PQ3"))[0]?.mayDrop?.includes("numbers") === true);
check("report wording is fixable", paperFailure(c("PQ10", ["Chapter Three"])).length === 1);
check("a missing section needs a person", paperFailure(c("PQ5")).length === 0);
check("blanks need a person", paperFailure(c("BLANKS")).length === 0);
check("only text-driven formatting rules are fixable", paperFailure(c("FORMAT", ["P2 No dashes: x", "PN1 Roman numerals: y"])).map((f) => f.id).join() === "P2");
check("a passed check is never 'fixed'", paperFailure({ ...c("PQ3"), status: "PASS" }).length === 0);
check("progress counts each failed formatting rule", openLines([c("FORMAT", ["P2 a", "P4 b"]), c("PQ3"), { ...c("PQ4"), status: "WARN" }]).length === 3);

// The full report: fixes kept as corrected copies, tied to the text they were made from
{
  const fixes = { "2": { baseHash: chapterTextHash("old chapter two"), text: "fixed chapter two", at: "" } };
  const out = applyReportFixes([{ number: 1, text: "one" }, { number: 2, text: "old chapter two" }], fixes);
  check("a report fix applies while its chapter is unchanged", out.chapters[1].text === "fixed chapter two" && out.applied.join() === "2");
  check("a chapter approved again drops its old fix", applyReportFixes([{ number: 2, text: "newly approved text" }], fixes).chapters[0].text === "newly approved text");
  const item = (id: string, layer: string, chapter: number | null, status: "FAIL" | "WARN" = "FAIL") => ({ id, layer, severity: "MAJOR", status, chapter, message: "m", locations: [{ chapter, paragraph: 1, quote: "q" }], fix: null }) as never;
  check("a voice failure in a chapter is fixed in that chapter", reportFailure(item("VOICE", "voice", 3))[0]?.part === "chapter 3");
  check("a REF failure may only remove a citation", reportFailure(item("REF", "references", 2))[0]?.mayDrop?.join() === "citations");
  check("a missing section needs a person", reportFailure(item("ST3", "structure", 2)).length === 0);
  check("a builder formatting rule needs a person (our defect)", reportFailure(item("PN1", "formatting", 1)).length === 0);
  check("a text-driven formatting rule is fixable", reportFailure(item("P2", "formatting", 1)).length === 1);
  check("a failure with no chapter is not guessed at", reportFailure(item("VOICE", "voice", null)).length === 0);
  check("a warning is never 'fixed'", reportFailure(item("VOICE", "voice", 3, "WARN")).length === 0);
}
// ENT: tables are code's, only the prose is edited
{
  const c = (id: string, details: string[] = []) => ({ id, title: id, status: "FAIL" as const, summary: "s", details });
  check("ENT figures not in a table may be removed, never changed", entFailure(c("ENT4", ["₦5,000"]))[0]?.mayDrop?.join() === "numbers");
  check("ENT citations may be removed", entFailure(c("ENT7"))[0]?.mayDrop?.join() === "citations");
  check("ENT tables that do not add up need code, not edits", entFailure(c("ENT3")).length === 0);
  check("ENT missing sections need a person", entFailure(c("ENT1")).length === 0);
}
// Decks: the slide a fit failure names, by its title
{
  const named = slidesNamed(['"Results" is set below the normal text size; shorten a point.', 'The title "Nowhere" is long'], [{ title: "Intro" }, { title: "Results" }]);
  check("a fit failure names its slide by title", [...named.keys()].join() === "1");
}

if (failures.length) {
  console.error(`check:repair — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:repair — all ${passed} checks passed`);
