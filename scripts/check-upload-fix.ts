/**
 * "Fix these points" on an uploaded chapter (10 Dec 2026): proves, without a database or Claude,
 *
 *  - which failures can be fixed (a placeholder, a whole-report check and builder formatting cannot);
 *  - the code fixes: a file holding two chapters keeps only its own (EC-00010's "Chapter 5" file
 *    opened with the whole of Chapter Four), the wrong file is recognised, headings are renumbered by
 *    ST2's own rule and the chapter's own "section x.y" mentions follow them (another chapter's do not);
 *  - the last-resort introduction of a table or figure never mentioned, in the right place;
 *  - the precise instruction for each failure (the banned words themselves, even past the quote's cut;
 *    the citation to take out; the section to add and the words its heading must carry; the figures
 *    that do exist);
 *  - applying Claude's reply: the surgical repair's anchor rules, sections numbered by code under the
 *    right parent or at the chapter's end before References, and every refusal;
 *  - the "does not support" citation read again from the free citation matching;
 *  - the job's state: live lease, a dead process, costs hidden from the specialist.
 *
 * `npm run check:upload-fix`.
 */
import { parseChapter } from "@/lib/assembly/parse-chapter";
import {
  addSections,
  dropLoneRules,
  itemSkeleton,
  repairCaptionPairing,
  SKELETON_REFUSAL,
  anyFixable,
  applyFixOps,
  captionPhrase,
  captionsIn,
  chapterNumberOfLine,
  citedWork,
  fixInstructions,
  fixIsLive,
  fixRouteFor,
  fixSettingKey,
  FIX_TEXT,
  FIX_VIEW_TEXT,
  fixView,
  fullSentence,
  headingForLabel,
  isolateChapter,
  isSupportFailure,
  MAX_SECTION_PARAGRAPHS,
  parseFixOps,
  parseFixState,
  referToItems,
  renumberHeadings,
  sectionRefusal,
  supportStillCited,
  unreferencedItems,
  UPLOAD_FIX_STEP,
  voiceTrigger,
  wrongChapterFile,
  type UploadFixState,
} from "../src/lib/quality/upload-fix";
import type { QualityItem } from "../src/lib/quality/types";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}
function eq<T>(name: string, got: T, want: T) {
  check(name, JSON.stringify(got) === JSON.stringify(want), got);
}
const item = (id: string, message: string, quote: string | null = null, layer: QualityItem["layer"] = "structural"): QualityItem => ({
  id,
  layer,
  severity: "MAJOR",
  status: "FAIL",
  chapter: 5,
  message,
  locations: quote ? [{ chapter: 5, paragraph: 1, quote }] : [],
  fix: null,
});

// ─── Routes ──────────────────────────────────────────────────────────────────
eq("ST2 is fixed by code", fixRouteFor({ id: "ST2", layer: "structural" }).route, "code");
eq("VOICE goes to Claude", fixRouteFor({ id: "VOICE", layer: "voice" }).route, "ai");
eq("REF goes to Claude", fixRouteFor({ id: "REF", layer: "reference" }).route, "ai");
eq("a missing section goes to Claude", fixRouteFor({ id: "ST6", layer: "structural" }).route, "ai");
eq("a placeholder cannot be fixed", fixRouteFor({ id: "ST16", layer: "structural" }).route, "none");
eq("a whole-report check cannot be fixed", fixRouteFor({ id: "ST12", layer: "structural" }).route, "none");
eq("builder formatting cannot be fixed", fixRouteFor({ id: "F1", layer: "formatting" }).route, "none");
eq("text-driven formatting can", fixRouteFor({ id: "H4", layer: "formatting" }).route, "ai");
check("anyFixable: one placeholder alone → no button", !anyFixable([{ id: "ST16", layer: "structural" }]));
check("anyFixable: a placeholder and a VOICE → button", anyFixable([{ id: "ST16", layer: "structural" }, { id: "VOICE", layer: "voice" }]));
check("anyFixable: nothing → no button", !anyFixable([]));
check("support failure recognised", isSupportFailure({ id: "REF", message: "Kukkar (2020) does not support the sentence citing it: abstract is about bugs." }));
check("unverified citation is not a support failure", !isSupportFailure({ id: "REF", message: "Lizunov (2021) is cited but is not among the verified references." }));

// ─── Code fix 1: two chapters in one file ────────────────────────────────────
const twoChapters = [
  "[H1] CHAPTER FOUR",
  "",
  "[H1] SYSTEM IMPLEMENTATION",
  "",
  "[H2] 4.0 Introduction",
  "",
  "Chapter four text.",
  "",
  "[H1] CHAPTER FIVE",
  "",
  "[H1] SUMMARY, CONCLUSION AND RECOMMENDATIONS",
  "",
  "[H2] 5.0 Introduction",
  "",
  "Chapter five text.",
  "",
].join("\n");
eq("CHAPTER FIVE line read", chapterNumberOfLine("[H1] CHAPTER FIVE"), 5);
eq("CHAPTER 3 line read", chapterNumberOfLine("[H1] Chapter 3"), 3);
eq("a heading that is not a chapter line", chapterNumberOfLine("[H1] REFERENCES"), null);
const iso = isolateChapter(twoChapters, 5);
check("Chapter 5 kept, Chapter 4 dropped", Boolean(iso && iso.text.startsWith("[H1] CHAPTER FIVE") && !iso.text.includes("Chapter four text") && iso.text.includes("Chapter five text.")), iso);
eq("the dropped chapter is named", iso?.dropped, [4]);
const iso4 = isolateChapter(twoChapters, 4);
check("uploaded as Chapter 4, the trailing Chapter 5 is dropped", Boolean(iso4 && iso4.text.includes("Chapter four text") && !iso4.text.includes("CHAPTER FIVE")), iso4);
eq("a single-chapter file is left alone", isolateChapter("[H1] CHAPTER FIVE\n\nText.\n", 5), null);
eq("a file without Chapter 5 is not 'isolated'", isolateChapter(twoChapters, 3), null);
eq("the wrong file is recognised", wrongChapterFile("[H1] CHAPTER FOUR\n\nText.\n", 5), 4);
eq("the right file is not the wrong file", wrongChapterFile(twoChapters, 5), null);
eq("a file with no CHAPTER line is not the wrong file", wrongChapterFile("[H2] 5.1 Intro\n", 5), null);
check("references after Chapter Five stay with it", (isolateChapter(`${twoChapters}[H1] REFERENCES\n\nA (2020). Title.\n`, 5)?.text ?? "").includes("[H1] REFERENCES"));

// ─── Code fix 2: heading numbers ─────────────────────────────────────────────
const wrongNumbers = ["[H1] CHAPTER FIVE", "[H2] 4.0 Introduction", "[H2] 4.1 Summary", "[H3] 4.1.1 What was built", "[H3] 4.1.3 Why", "[H2] 4.3 Conclusion", "As section 4.1 and section 2.3 say, and section 4.3 too."].join("\n");
const rn = renumberHeadings(wrongNumbers, 5);
eq(
  "headings renumbered in order",
  rn.text.split("\n").filter((l) => l.startsWith("[H")).slice(1),
  ["[H2] 5.0 Introduction", "[H2] 5.1 Summary", "[H3] 5.1.1 What was built", "[H3] 5.1.2 Why", "[H2] 5.2 Conclusion"],
);
check("another chapter's section mention is left alone", rn.text.includes("section 2.3"), rn.text);
check("a foreign chapter's number is not chased into the text", rn.text.includes("section 4.1 and"), rn.text);
const gaps = renumberHeadings(["[H2] 3.1 A", "[H2] 3.3 B", "See section 3.3 for B."].join("\n"), 3);
check("a gap closed, and this chapter's mention follows", gaps.text.includes("[H2] 3.2 B") && gaps.text.includes("section 3.2 for B"), gaps.text);
eq("a well-numbered chapter is unchanged", renumberHeadings("[H2] 2.0 Intro\n[H2] 2.1 Next\n[H3] 2.1.1 Sub\n", 2).changes, []);
eq("renumbering twice changes nothing more", renumberHeadings(rn.text, 5).changes, []);
const swap = renumberHeadings(["[H2] 5.1 A", "[H2] 5.3 B", "[H2] 5.4 C", "Sections 5.3 and section 5.4."].join("\n"), 5);
check("chained renumbers do not collide (5.3→5.2, 5.4→5.3)", swap.text.includes("Sections 5.2 and section 5.3."), swap.text);

// ─── Code fix 3: a table or figure never mentioned ──────────────────────────
eq("caption phrase: source stripped, first word lower-cased", captionPhrase("Comparison of techniques for text similarity (Author, 2026)."), "the comparison of techniques for text similarity");
eq("caption phrase: an acronym kept", captionPhrase("TF-IDF weights per field"), "the TF-IDF weights per field");
eq("caption phrase: an article kept", captionPhrase("The profile wizard, step three"), "the profile wizard, step three");
const withTable = ["[H2] 2.3 Tools", "", "The tools were chosen for reasons of cost.", "", "Table 2.1: Comparison of techniques (Author, 2026)", "", "| A | B |", "|---|---|", "| 1 | 2 |"].join("\n");
const rt = referToItems(withTable, [{ kind: "Table", num: "2.1" }]);
check("table: sentence added to the paragraph before it", rt.text.includes("cost. Table 2.1 presents the comparison of techniques."), rt.text);
eq("table: reported", rt.added, ["Table 2.1"]);
const withFigure = ["Screens follow.", "", "[IMAGE: word/media/image5.png | 600x400]", "", "Figure 4.5: The profile wizard, step three (Author, 2026)."].join("\n");
const rf = referToItems(withFigure, [{ kind: "Figure", num: "4.5" }]);
check("figure: sentence added before the picture, to the paragraph", rf.text.startsWith("Screens follow. Figure 4.5 shows the profile wizard, step three."), rf.text);
const afterHeading = ["[H2] 4.5 Testing", "", "[IMAGE: word/media/image28.png | 600x454]", "", "Figure 4.28: The suite passing (Author, 2026)."].join("\n");
const rh = referToItems(afterHeading, [{ kind: "Figure", num: "4.28" }]);
check("figure under a heading: its own line before the picture", rh.text.includes("[H2] 4.5 Testing\n\nFigure 4.28 shows the suite passing.\n\n[IMAGE:"), rh.text);
eq("an item with no caption is skipped", referToItems("Text.", [{ kind: "Table", num: "9.9" }]).added, []);
eq(
  "unreferenced items read from ST14",
  unreferencedItems([item("ST14", "Figure 4.28 is never referred to in the text."), item("ST14", "The text refers to Figure 4.31, which does not exist."), item("VOICE", "x")]),
  [{ kind: "Figure", num: "4.28" }],
);
eq("captions listed", captionsIn(afterHeading + "\nFigure 4.29: Audit", "Figure").map((c) => c.num), ["4.28", "4.29"]);

// ─── Instructions ────────────────────────────────────────────────────────────
eq("trigger: remains as a linking verb", voiceTrigger("In most departments this remains manual: students consult supervisors."), "remains");
eq("trigger: remain the dominant", voiceTrigger("Hybrid combinations remain the dominant algorithmic families."), "remain the dominant");
eq("trigger: promotional word", voiceTrigger("A cutting-edge tool was built."), "cutting-edge");
eq("trigger: banned opener", voiceTrigger("It is important to note that the tool works."), "It is important to note");
eq("trigger: none for clean text", voiceTrigger("The tool was built in Python."), null);
const longText = "Intro. The narrower problem embeddings were considered for, two topics describing the same idea in different words, is addressed here by a department maintained list of term aliases that maps known equivalents onto a single canonical term before vectorisation; a subword embedding representation remains available as a later extension. Next sentence.";
const cut = "The narrower problem embeddings were considered for, two topics describing the same idea in different words, is addressed here by a department maintained list of term aliases that maps known equivalents…";
check("full sentence recovered past the quote's cut", fullSentence(longText, cut).endsWith("remains available as a later extension."), fullSentence(longText, cut));
const voiceLine = fixInstructions([item("VOICE", "Promotional language in 2.3.2 Techniques.", cut, "voice")], 2, longText)[0];
check("the instruction names the banned word found past the cut", voiceLine.includes('"remains"'), voiceLine);
const xref = fixInstructions([item("VOICE", "Section cross-references instead of explanation in 2.4.1 Software development methodology.", "section 2.2.3; Chapter Three (2 references in one paragraph)", "voice")], 2)[0];
check("cross-references: both mentions named, keep one", xref.includes('"section 2.2.3"') && xref.includes('"Chapter Three"') && xref.includes("at most ONE"), xref);
const refLine = fixInstructions([item("REF", "Lizunov (2021) is cited but is not among the verified references.", "Lizunov and others (2021) developed…", "reference")], 2)[0];
check("unverified citation: remove it everywhere, or a listed work", refLine.includes("Remove that citation everywhere") && refLine.includes("Lizunov (2021)"), refLine);
const supLine = fixInstructions([item("REF", "Kukkar (2020) does not support the sentence citing it: abstract is about bugs.", "This also echoes Kukkar et al. (2020)…", "reference")], 5)[0];
check("support: take the citation out of that sentence", supLine.includes("Take that citation out of that sentence"), supLine);
const secLine = fixInstructions([item("ST6", 'Chapter Four has no "System / Acceptance Testing" section.')], 4)[0];
check("missing section: the heading to use", secLine.includes('"System and Acceptance Testing"'), secLine);
check("the suggested headings satisfy the required-section rules", /system test|acceptance/i.test(headingForLabel("System / Acceptance Testing")) && /unit test/i.test(headingForLabel("Unit Testing")) && /implementation/i.test(headingForLabel("System Implementation")) && /further (?:study|studies)/i.test(headingForLabel("Suggestions for Further Study")));
const absentLine = fixInstructions([item("ST14", "The text refers to Figure 4.31, which does not exist.")], 4, afterHeading)[0];
check("absent figure: the figures that exist are listed", absentLine.includes('4.28 "The suite passing'), absentLine);
const eqLine = fixInstructions([item("ST15", "An equation's symbols are not defined after it.", "tf(t) = sum w_f")], 3)[0];
check("equation: a 'where' paragraph directly after the equation line", eqLine.includes('begins with the word "where"') && eqLine.includes("equation's own line"), eqLine);
eq("no instruction for what cannot be fixed", fixInstructions([item("ST16", "A placeholder is left.")], 3), []);
check("generic line keeps the gate's own words", fixInstructions([item("ST13", "Chapter Five cites a source the earlier chapters never used.", "A sentence.")], 5)[0].startsWith("[ST13] Chapter Five cites"));

// ─── Claude's reply ──────────────────────────────────────────────────────────
eq("parse: object", parseFixOps({ edits: [{ find: "a", replace: "b" }], sections: [] }).edits.length, 1);
eq("parse: JSON string", parseFixOps(JSON.stringify({ edits: [{ find: "aaaaaaaaaa", replace: "b" }], sections: [{ under: "", heading: "X", paragraphs: ["p"] }] })).sections.length, 1);
eq("parse: junk", parseFixOps("not json"), { edits: [], sections: [] });
eq("parse: missing fields", parseFixOps({ edits: [{ find: 1 }], sections: [{ paragraphs: [] }] }), { edits: [], sections: [] });
const para = "The suite comprises 760 test cases across 30 files. Each engine function is tested against hand computed values. All pass before a change is accepted.";
check("section: a good one passes", sectionRefusal({ under: "", heading: "Unit Testing", paragraphs: [para] }) === null);
check("section: a numbered heading refused", sectionRefusal({ under: "", heading: "4.5.1 Unit Testing", paragraphs: [para] }) !== null);
check("section: a marker refused", sectionRefusal({ under: "", heading: "[H3] Unit Testing", paragraphs: [para] }) !== null);
check("section: empty refused", sectionRefusal({ under: "", heading: "Unit Testing", paragraphs: [" "] }) !== null);
check("section: too many paragraphs refused", sectionRefusal({ under: "", heading: "Unit Testing", paragraphs: Array(MAX_SECTION_PARAGRAPHS + 1).fill(para) }) !== null);
check("section: table markup refused", sectionRefusal({ under: "", heading: "Unit Testing", paragraphs: ["| a | b |"] }) !== null);

const ch4 = ["[H1] CHAPTER FOUR", "", "[H2] 4.5 Testing", "", "The system is tested.", "", "[H2] 4.6 Evaluation Results", "", "[H3] 4.6.1 Accuracy", "", "Results.", "", "[H1] REFERENCES", "", "A (2020). T."].join("\n");
const add = addSections(
  ch4,
  [
    { under: "4.5 Testing", heading: "Unit Testing", paragraphs: [para] },
    { under: "Testing", heading: "Integration Testing", paragraphs: [para] },
    { under: "", heading: "Summary of Testing", paragraphs: [para] },
    { under: "Accuracy", heading: "Precision", paragraphs: [para] },
  ],
  4,
);
eq("sections numbered by code", add.added, ["4.5.1 Unit Testing", "4.5.2 Integration Testing", "4.7 Summary of Testing", "4.6.2 Precision"]);
check("sub-sections sit inside their section, before the next one", add.text.indexOf("[H3] 4.5.2 Integration Testing") < add.text.indexOf("[H2] 4.6 Evaluation Results"), add.text);
check("a new section goes before References", add.text.indexOf("[H2] 4.7 Summary of Testing") < add.text.indexOf("[H1] REFERENCES"), add.text);
check("under a sub-section means under its section", add.text.indexOf("[H3] 4.6.2 Precision") > add.text.indexOf("[H3] 4.6.1 Accuracy") && add.text.indexOf("[H3] 4.6.2 Precision") < add.text.indexOf("[H2] 4.7"), add.text);
check("blank lines around the added blocks", add.text.includes("\n\n[H3] 4.5.1 Unit Testing\n\n") && !/\n{3,}/.test(add.text));
const unknownParent = addSections("[H2] 5.1 A\n\nText.\n", [{ under: "Nonexistent", heading: "Suggestions for Further Study", paragraphs: [para] }], 5);
eq("an unknown parent falls back to the chapter's end", unknownParent.added, ["5.2 Suggestions for Further Study"]);
eq("an unnumbered chapter gets an unnumbered heading", addSections("[H2] Intro\n\nText.\n", [{ under: "", heading: "Further Study", paragraphs: [para] }], 5).added, ["Further Study"]);

const base = "Hybrid combinations remain the dominant algorithmic families. Another sentence here. Another sentence here.";
const ops = applyFixOps(
  base,
  {
    edits: [
      { find: "Hybrid combinations remain the dominant algorithmic families.", replace: "Hybrid combinations are the most common algorithmic families." },
      { find: "Another sentence here.", replace: "Changed." },
      { find: "short", replace: "x" },
    ],
    sections: [],
  },
  1,
);
eq("only the safe edit is applied", ops.edits, 1);
check("the ambiguous anchor is refused", ops.refused.some((r) => /appears 2 times/.test(r.reason)), ops.refused);
check("the result carries the edit", ops.text.startsWith("Hybrid combinations are the most common"));
check("an edit's line for the second call", ops.applied.length === 1);

// ─── A "does not support" citation read again ────────────────────────────────
eq("cited work: narrative", citedWork("Kukkar (2020) does not support the sentence citing it"), { surname: "Kukkar", year: "2020" });
eq("cited work: possessive", citedWork("Porter's (1980) is cited but is not among the verified references."), { surname: "Porter", year: "1980" });
eq("cited work: bracketed with et al.", citedWork("(Lizunov et al., 2021) is cited but"), { surname: "Lizunov", year: "2021" });
const support = item("REF", "Kukkar (2020) does not support the sentence citing it: abstract is about bugs.", "This also echoes Kukkar et al. (2020), whose reported accuracy degraded when a model met text from another domain…", "reference");
const stillThere = [{ use: { sentence: "This also echoes Kukkar et al. (2020), whose reported accuracy degraded when a model met text from another domain.", author: "Kukkar", year: "2020" } }];
check("still cited in that sentence", supportStillCited(support, stillThere));
check("removed from that sentence", !supportStillCited(support, [{ use: { sentence: "Another sentence cites Kukkar et al. (2020).", author: "Kukkar", year: "2020" } }]));
check("no matches at all: gone", !supportStillCited(support, []));

// ─── The job's state ─────────────────────────────────────────────────────────
const now = new Date("2026-12-10T12:00:00Z");
const state: UploadFixState = {
  status: "RUNNING",
  stage: "checking",
  round: 1,
  sourceVersionId: "v1",
  latestVersionId: "v2",
  startedAt: "2026-12-10T11:58:00Z",
  lockedUntil: "2026-12-10T12:10:00Z",
  finishedAt: null,
  byUserId: "u",
  byRole: "ADMIN",
  approveIfPassed: true,
  outcome: null,
  fixed: ["x"],
  left: [],
  error: null,
  costNaira: 123.4,
};
check("live while the lease holds", fixIsLive(state, now));
check("dead once the lease has passed", !fixIsLive(state, new Date("2026-12-10T12:11:00Z")));
check("a finished job is not live", !fixIsLive({ ...state, status: "DONE" }, now));
eq("view: running stage shown", fixView(state, now, true)?.stage, "checking");
const dead = fixView(state, new Date("2026-12-10T13:00:00Z"), true);
check("view: a dead job says it stopped", dead?.live === false && dead.outcome === "error" && dead.error === FIX_VIEW_TEXT.stopped, dead);
check("view: the specialist never sees the cost", !("costNaira" in (fixView(state, now, false) ?? {})));
eq("view: staff see the cost", fixView({ ...state, status: "DONE", outcome: "passed" }, now, true)?.costNaira, 123.4);
eq("state: round trip", parseFixState(JSON.stringify(state))?.sourceVersionId, "v1");
eq("state: junk", parseFixState("{oops"), null);
eq("state: wrong shape", parseFixState(JSON.stringify({ a: 1 })), null);
eq("setting key", fixSettingKey("p1", 3), "chapter_fix:p1:3");

// ─── Pictures stay with their captions (EC-00010 Chapter 4, 10 Dec 2026) ──────
{
  const healthy = [
    "[H1] CHAPTER FOUR", "", "[H2] 4.1 Screens", "",
    "The wizard has four steps.", "",
    "[IMAGE: a.png | 10x10]", "", "Figure 4.1: Step one (Author, 2026).", "",
    "[IMAGE: b.png | 10x10]", "", "Figure 4.2: Step two (Author, 2026).", "",
    "[IMAGE: c.png | 10x10]", "", "Figure 4.3: Step three (Author, 2026).", "",
    "Table 4.1: Results", "| a | b |", "|---|---|", "| 1 | 2 |", "",
    "[H2] 4.2 Next", "", "More text.", "",
  ].join("\n");
  // A sentence between a picture and its caption is refused; at the end of a paragraph it is applied.
  const bad = applyFixOps(healthy, { edits: [{ find: "[IMAGE: b.png | 10x10]", replace: "[IMAGE: b.png | 10x10]\n\nFigure 4.2 shows the second step." }], sections: [] }, 4);
  check("guard: a sentence between a picture and its caption is refused", bad.text === healthy && bad.refused[0]?.reason === SKELETON_REFUSAL);
  const ok = applyFixOps(healthy, { edits: [{ find: "The wizard has four steps.", replace: "The wizard has four steps, shown in Figures 4.1 to 4.3." }], sections: [] }, 4);
  check("guard: an ordinary edit still applies", ok.edits === 1 && ok.text.includes("Figures 4.1 to 4.3"));
  const tbl = applyFixOps(healthy, { edits: [{ find: "Table 4.1: Results\n| a | b |", replace: "Table 4.1: Results\n\nTable 4.1 lists them.\n\n| a | b |" }], sections: [] }, 4);
  check("guard: text between a table caption and its rows is refused", tbl.edits === 0);
  const caption = applyFixOps(healthy, { edits: [{ find: "Figure 4.2: Step two (Author, 2026).", replace: "Figure 4.2: The second step (Author, 2026)." }], sections: [] }, 4);
  check("guard: rewording a caption keeps its place", caption.edits === 1);
  check("guard: 'Figure 4.2 shows …' is a sentence, not a caption", itemSkeleton("[IMAGE: b.png | 1x1]\n\nFigure 4.2 shows the step.").join() === "image b.png > text");
  check("guard: a caption without a colon is still a caption", itemSkeleton("[IMAGE: b.png | 1x1]\n\nFigure 4.2 The second step").join() === "image b.png > Figure 4.2,Figure 4.2 < image");
  check("healthy text: captions untouched", repairCaptionPairing(healthy).text === healthy);

  // What the earlier fix left: empty captions and every later caption one picture down.
  const damaged = [
    "[H2] 4.1 Screens", "", "The wizard has four steps.", "",
    "[IMAGE: a.png | 10x10]", "", "Figure 4.1: Step one (Author, 2026).", "",
    "[IMAGE: b.png | 10x10]", "", "Figure 4.2", "", "Figure 4.2", "", "Figure 4.2 shows the second step.", "",
    "[IMAGE: c.png | 10x10]", "", "Figure 4.2: Step two (Author, 2026).", "",
    "[IMAGE: d.png | 10x10]", "", "Figure 4.3: Step three (Author, 2026).", "",
    "Figure 4.4: Step four (Author, 2026).", "",
    "[H2] 4.2 Next", "",
  ].join("\n");
  const fixed = repairCaptionPairing(damaged);
  const L = fixed.text.split("\n").filter((l) => l.trim());
  const under = (img: string) => L[L.findIndex((l) => l.includes(img)) + 1];
  check("repair: empty captions removed", !L.includes("Figure 4.2") && fixed.repaired[0] === "2 empty caption lines removed");
  check("repair: each picture has its own caption again", under("b.png").startsWith("Figure 4.2: Step two") && under("c.png").startsWith("Figure 4.3:") && under("d.png").startsWith("Figure 4.4:"));
  check("repair: the sentence moves above its picture", L.indexOf("Figure 4.2 shows the second step.") === L.findIndex((l) => l.includes("b.png")) - 1);
  check("repair: nothing after the heading moves", fixed.text.endsWith("[H2] 4.2 Next\n") || fixed.text.trimEnd().endsWith("[H2] 4.2 Next"));
  check("repair: a run that does not come out one for one is left alone", repairCaptionPairing("[IMAGE: a.png | 1x1]\n\ntext\n\n[IMAGE: b.png | 1x1]\n\nFigure 4.1: x\n\n[H2] 4.2 y").repaired.length === 0);

  // The rule line under a piped equation is never a paragraph, and is dropped by the fix.
  const eq = "Given by Equation 3.1.\n\n| y = a + bx | 3.1 |\n|---|---|\n\nwhere y is the output.\n";
  const blocks = parseChapter(`[H1] CHAPTER THREE\n\n[H2] 3.1 A\n\n${eq}`, 3).blocks;
  const after = blocks[blocks.findIndex((b) => b.kind === "equation") + 1];
  check("parser: the lone rule line under an equation is dropped", after?.kind === "paragraph" && after.text.startsWith("where"));
  check("fix: lone rule lines dropped, a table's own kept", dropLoneRules(eq).dropped === 1 && dropLoneRules("| a | b |\n|---|---|\n| 1 | 2 |").dropped === 0);
  check("fix: a read-back rule line under [EQ] dropped", dropLoneRules("[EQ] y = x | 3.1 [/EQ]\n\n|---|---|\n\nwhere y").dropped === 1);

  // Every equation ST15 names gets its own instruction.
  const st15 = fixInstructions([{ id: "ST15", layer: "structural", severity: "MAJOR", status: "FAIL", chapter: 3, message: "An equation's symbols are not defined after it.", locations: [{ chapter: 3, paragraph: null, quote: "tf(t) = x" }, { chapter: 3, paragraph: null, quote: "idf(t) = y" }], fix: null }], 3);
  check("ST15: one instruction per equation", st15.length === 2 && st15[1].includes("idf(t) = y"));
  check("ST15: the instruction no longer points past a rule line", !st15[0].includes("|---|---|"));
}

// ─── Prompt ──────────────────────────────────────────────────────────────────
check("usage step is upload_fix", UPLOAD_FIX_STEP === "upload_fix");
check("prompt: only the points listed", FIX_TEXT.system.includes("fix ONLY the points listed"));
check("prompt: anchors verbatim", FIX_TEXT.system.includes("CHARACTER FOR CHARACTER"));
check("prompt: never invent", FIX_TEXT.system.includes("never invent results") && FIX_TEXT.system.includes("Never invent a source"));
check("prompt: code numbers the sections", FIX_TEXT.system.includes("never write a number or a [H2]/[H3] marker"));
check("prompt: the banned words listed", FIX_TEXT.system.includes("remain/remains as a linking verb"));
const user = FIX_TEXT.user({ chapter: 4, title: "T", text: "body", lines: ["[VOICE] x"], references: [], aim: null, objectives: [], previous: ['"a" → "b"'] });
check("prompt: a second call says what is still found", user.includes("STILL FINDS THESE POINTS") && user.includes('"a" → "b"'));
check("prompt: an empty verified list says none", user.includes("(none)"));
check("prompt: the chapter is fenced", user.includes("<<<CHAPTER") && user.includes("CHAPTER>>>"));

if (failures.length) {
  console.error(`check:upload-fix — ${failures.length} failed, ${passed} passed:`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:upload-fix — all ${passed} checks passed`);
