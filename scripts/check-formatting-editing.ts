/**
 * Proves the Editing & Formatting stage (12 Dec 2026), no database, no Claude, no network, no Word.
 * Runs with `npm run check:formatting`.
 *
 * A student's file is edited in place, formatted and must pass the edit tier's gate. Then one thing
 * at a time is broken and exactly its rule must fail, every unsafe edit must be refused, and every
 * loss must show in the report of what changed: a check that cannot fail proves nothing.
 */
import JSZip from "jszip";
import { altered, p, run, student, STUDENT } from "./fixtures/formatting-fixture";
import { changeReport, needsALook } from "../src/lib/formatting/edit/changes";
import { applyProposed, capFor, chunksOf, chunkText, editRefusal, mechanicalEdits, mustGo, parseEdits, scanParagraphs } from "../src/lib/formatting/edit/pass";
import { isWebPage, judgeEntry, matchChecks, parseEntry, settled, type ReferenceCheck } from "../src/lib/formatting/edit/references";
import { diffParts } from "../src/lib/formatting/edit/word-diff";
import { applyEdits, editableOf, editScript, isCode } from "../src/lib/formatting/edit/word-edits";
import { referenceEntries, sourceCheck, writingChecks, WRITING_RULES } from "../src/lib/formatting/edit/writing-checks";
import { checkDocument } from "../src/lib/formatting/engine/checks";
import { contentIssues } from "../src/lib/formatting/engine/content-issues";
import { compareWords } from "../src/lib/formatting/engine/fidelity";
import { formatDocument } from "../src/lib/formatting/engine/format";
import { blockingFailures, canWaive, requiredFor, ruleTitle } from "../src/lib/formatting/required-rules";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)?.slice(0, 700)}` : ""}`);
}

const CRIB = "The crib in Figure 2.1 stands on raised posts that keep rats away from the grain.";
const CITED = "Hermetic bags cut insect damage by more than half (Adeyemi, 2019), while open cribs lost a third of the grain in one rainy season.";
const ADEYEMI = "Adeyemi, F. (2019). Hermetic storage of maize in southern Nigeria. Crop Science Review, 8(1), 3-19.";
const xmlOf = async (b: Uint8Array) => (await JSZip.loadAsync(b)).file("word/document.xml")!.async("string");

/** Every reference as a person confirmed it. */
const confirmed = (entries: string[]): ReferenceCheck[] => entries.map((e) => ({ ...judgeEntry(e, parseEntry(e), []), verdict: "confirmed" as const }));

async function gate(bytes: Uint8Array, known?: ReferenceCheck[]) {
  const { checks, structure } = await checkDocument(bytes, { fidelity: null });
  const entries = referenceEntries(structure);
  const all = [...checks.filter((c) => c.id !== "W1"), ...writingChecks(structure), sourceCheck(entries, known ?? confirmed(entries))];
  return { blocking: blockingFailures(all, requiredFor("EDIT_AND_FORMAT", null)).map((c) => c.id), all, structure, checks };
}

async function main() {
  const original = await student();

  // ─── What may be edited ────────────────────────────────────────────────────
  const script = await editScript(original);
  const paras = editableOf(script);
  const shown = paras.map((x) => x.text);
  check("body paragraphs may be edited", shown.includes(CRIB) && shown.includes(CITED), shown);
  check("the dedication may be edited", shown.some((t) => /dedicated to my parents/.test(t)));
  for (const [what, re] of [["a heading", /Background to the study/], ["a caption", /^(Table|Figure) 2\.1/], ["a table cell", /^Maize$/], ["a reference", /Crop Science Review/], ["a contents line", /\.{5}/]] as const) {
    check(`${what} may not be edited`, !shown.some((t) => re.test(t)), shown.filter((t) => re.test(t)));
  }
  check("every editable paragraph is found again in the file", new Set(paras.map((x) => x.i)).size === paras.length);

  // ─── Edits made in the student's own file ──────────────────────────────────
  const edit = (text: string, after: string) => ({ i: paras.find((x) => x.text === text)!.i, before: text, after });
  const done = await applyEdits(original, [edit(CRIB, CRIB.replace("stands on raised posts", "rests on raised wooden posts"))]);
  const doneXml = await xmlOf(done.buffer);
  check("an edit is made", done.applied === 1 && done.missed === 0 && doneXml.includes("rests on raised wooden posts"), done);
  check("the picture and the table are still there", doneXml.includes("rIdPic") && doneXml.includes("w:tbl>"));
  const stale = await applyEdits(original, [{ ...edit(CRIB, "x"), before: "something else" }]);
  check("an edit whose paragraph reads differently is left out, not forced", stale.applied === 0 && stale.missed === 1 && (await compareWords(original, stale.buffer)).ok);
  check("no edits: the same file", (await applyEdits(original, [])).buffer === original);

  const rich = `<w:p>${run("The yield was ")}${run("very high", "<w:b/>")}${run(" in the trial of maize")}<w:r><w:footnoteReference w:id="2"/></w:r>${run(" at the farm in Iyamho.")}</w:p>`;
  const link = `<w:p>${run("Read the guide on ")}<w:hyperlink r:id="rId9">${run("the ministry page")}</w:hyperlink>${run(" before the harvest begins.")}</w:p>`;
  const richFile = await student(STUDENT.replace(p(CRIB), p(CRIB) + rich + link));
  const rs = await editScript(richFile);
  const rp = editableOf(rs);
  const rText = rp.map((x) => x.text);
  const rk = rText.findIndex((t) => t.startsWith("The yield was"));
  const lk = rText.findIndex((t) => t.startsWith("Read the guide"));
  check("a note shows as a mark", /maize⟦1⟧ at/.test(rText[rk] ?? ""), rText[rk]);
  const propose = (k: number, find: string, replace: string) => applyProposed(rp, rText, rp.map((_, n) => n), [{ paragraph: k + 1, find, replace }]);
  const okEdit = propose(rk, "very high in the trial", "high during the trial");
  check("an edit across bold and plain text is made", okEdit.made === 1, okEdit.refused);
  check("an edit that drops a note is refused", propose(rk, "maize⟦1⟧ at", "maize at").made === 0);
  check("an edit inside a link is refused", propose(lk, "ministry page", "ministry site").made === 0);
  const richDone = await applyEdits(richFile, [{ i: rp[rk].i, before: rp[rk].text, after: rText[rk] }]);
  const richXml = await xmlOf(richDone.buffer);
  check("the note keeps its place and the bold stays", richDone.applied === 1 && /maize<\/w:t><\/w:r><w:r><w:footnoteReference/.test(richXml) && /<w:b\/>[\s\S]{0,60}high/.test(richXml));

  for (const c of ["flowchart LR A[Traffic] --> B[Capture]", "Precision = TP / (TP + FP)", 'alert tcp any any -> $HOME_NET 22 (msg:"SSH"; sid:1001;)', "def train(x):", "sudo apt-get install suricata"]) check(`code is not prose: ${c.slice(0, 24)}`, isCode(c));
  for (const c of [CRIB, CITED, "The return on investment (ROI) was 12% in 2021; costs fell by ₦4,000."]) check(`prose is not code: ${c.slice(0, 24)}`, !isCode(c));

  // ─── What an edit may never do ─────────────────────────────────────────────
  const no = (name: string, before: string, after: string, why: RegExp) => {
    const r = editRefusal(before, after);
    check(`refused: ${name}`, r !== null && why.test(r), r);
  };
  no("a figure changed", "Loss was 4.5% in 2021.", "Loss was 5.4% in 2021.", /figure/);
  no("a figure dropped", "Loss was 4.5% in 2021.", "Loss fell in 2021.", /figure/);
  no("a figure added", "Loss fell in 2021.", "Loss fell by 12% in 2021.", /figure/);
  no("a number word changed", "We visited forty farms.", "We visited fifty farms.", /figure/);
  no("a citation dropped", CITED, CITED.replace(" (Adeyemi, 2019)", ""), /figure|citation/);
  no("a citation given to someone else", CITED, CITED.replace("Adeyemi", "Okafor"), /citation/);
  no("a quotation changed", 'He said "the crib was full" that day.', 'He said "the crib was empty" that day.', /quotation/);
  no("the meaning turned round", "The bags did not reduce loss.", "The bags did reduce loss.", /not/);
  no("a name nobody wrote", "The farmers stored maize at home.", "The farmers in Kaduna stored maize at home.", /Kaduna/);
  no("an abbreviation nobody wrote", "The farmers stored maize at home.", "The FAO farmers stored maize at home.", /FAO/);
  no("a picture dropped", "See ⟦1⟧ for the crib.", "See the crib.", /picture/);
  no("padding", "Maize was stored.", `Maize was stored. ${"It was kept in the house for a long time by the farmer. ".repeat(3)}`, /longer/);
  no("a paragraph emptied", "Maize was stored.", "", /empty/);
  no("a place put in, though the student names it elsewhere", "The farmers stored maize at home.", "The farmers in Iyamho stored maize at home.", /Iyamho/);
  no("a claim softened", "Their harvest is lost before the market.", "Their harvest is often lost before the market.", /often/);
  check("a promotional word may go", editRefusal("The bags significantly reduced the loss.", "The bags reduced the loss.") === null);
  check("dont is do not", editRefusal("Farmers dont treat the grain.", "Farmers do not treat the grain.") === null);
  check("a figure written in words is the same figure", editRefusal("It was kept for about 6 month.", "It was kept for about six months.") === null);
  check("a name given its capital is allowed", editRefusal("The crib was built in nigeria last year.", "The crib was built in Nigeria last year.") === null);
  check("a plain correction is allowed", editRefusal("The farmers was storing there maize at home.", "The farmers were storing their maize at home.") === null);
  check("a spelling slip in a name is allowed", editRefusal("The Federal Minstry of Agriculture paid.", "The Federal Ministry of Agriculture paid.") === null);
  const t2 = [...shown];
  const all = paras.map((_, n) => n);
  const crib = paras.findIndex((x) => x.text === CRIB);
  const tried = applyProposed(paras, t2, [crib], [
    { paragraph: crib + 1, find: "not in the text", replace: "x" },
    { paragraph: crib + 1, find: "at", replace: "to" },
    { paragraph: 1, find: "work", replace: "project" },
    { paragraph: crib + 1, find: "raised posts", replace: "wooden posts — raised" },
  ]);
  check("unknown words, words found twice and other paragraphs are refused", tried.refused.length === 3 && tried.made === 1, tried);
  check("a long dash is never put in", !t2[crib].includes("—") && t2[crib].includes("wooden posts, raised"), t2[crib]);

  const reply = parseEdits({ edits: JSON.stringify([{ paragraph: "2", find: "a", replace: "b" }, { paragraph: 3 }]), notes: [{ paragraph: 1, note: " x  y " }, "junk"] });
  check("a reply wrapped as text is read, junk is dropped", reply.edits.length === 1 && reply.edits[0].paragraph === 2 && reply.notes.length === 1 && reply.notes[0].note === "x y", reply);
  check("an empty reply is no edits", parseEdits(null).edits.length === 0 && parseEdits("oops").notes.length === 0);
  const chunks = chunksOf(paras, 40);
  check("the pieces hold every paragraph once, in order", JSON.stringify(chunks.flat()) === JSON.stringify(all) && chunks.length > 1, chunks);
  const sent = chunkText(script, shown, [crib]);
  check("a piece shows its own paragraph only, by its number", sent.includes(`¶${crib + 1} ${CRIB}`) && (sent.match(/¶/g) ?? []).length === 1, sent);

  // ─── The limit ─────────────────────────────────────────────────────────────
  check("the limit: never under ₦600, ₦30 a page after that, the founder's own figure first", capFor(16, null) === 600 && capFor(100, null) === 3000 && capFor(100, 250) === 250 && capFor(null, 0) === 0);

  // ─── The gate ──────────────────────────────────────────────────────────────
  const clean = (await formatDocument(done.buffer)).buffer;
  const good = await gate(clean);
  check("an edited, formatted file with checked references passes", good.blocking.length === 0, good.all.filter((c) => good.blocking.includes(c.id)).map((c) => [c.id, c.issues.slice(0, 2)]));
  check("the Formatting tier would refuse the same file: its words changed", !(await compareWords(original, clean)).ok);

  const fails = async (id: string, name: string, change: (x: string) => string, also: string[] = []) => {
    const g = await gate(await altered(Buffer.from(clean), change), confirmed(referenceEntries(good.structure)));
    check(`${id}: ${name}`, g.blocking.includes(id) && g.blocking.every((b) => b === id || also.includes(b)), g.blocking);
  };
  const POSTS = "keep rats away from the grain.";
  await fails("VOICE", "a stock phrase", (x) => x.replace(POSTS, `${POSTS} It is important to note that this approach plays a crucial role in storage.`));
  await fails("CITES", "a citation with no entry", (x) => x.replace(POSTS, "keep rats away from the grain (Ibrahim, 2020)."));
  await fails("SRC", "an entry changed after it was checked", (x) => x.replace("Hermetic storage of maize in southern Nigeria", "Hermetic storage of maize in northern Nigeria"));
  await fails("BLANKS", "a blank left to fill in", (x) => x.replace(POSTS, "keep rats away from the grain of [Student Name]."));
  await fails("DIAG", "a diagram left as code", (x) => x.replace(/The yield of yam was higher[^<]*/, "flowchart LR A[Harvest] --&gt; B[Store]"));
  await fails("C1", "a table that is not there", (x) => x.replace("keep rats away", "keep rats away, as Table 2.7 shows"));
  await fails("F1", "another font", (x) => x.replace("The Federal Ministry", 'The</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr><w:t xml:space="preserve"> Federal Ministry'));
  check("SRC: references nobody looked up", sourceCheck([ADEYEMI], null).status === "FAIL");
  check("SRC: a document with no reference list is not judged", sourceCheck([], null).status === "NA");
  for (const r of WRITING_RULES) check(`${r.id} passes on the good file`, good.all.find((c) => c.id === r.id)?.status !== "FAIL");
  const possessive = await gate(await altered(Buffer.from(clean), (x) => x.replace("keep rats away from the grain.", "keep rats away, which supports Adeyemi's (2019) result.")));
  check("CITES: Adeyemi's (2019) is Adeyemi", !possessive.blocking.includes("CITES"), possessive.all.find((c) => c.id === "CITES")?.issues);
  const own = await student(STUDENT.replace(p(CRIB), p(`${CRIB} I joined the SIWES programme and I wired the panel.`)));
  check("\"I\" is allowed in an industrial training report", !(await gate((await formatDocument(own)).buffer)).blocking.includes("VOICE"));

  // ─── The two lists of required rules ───────────────────────────────────────
  const fo = requiredFor("FORMAT_ONLY", null);
  const ef = requiredFor("EDIT_AND_FORMAT", null);
  check("changed words stop a Formatting order only", fo.has("W1") && !ef.has("W1"));
  check("the writing rules stop an Editing order only", WRITING_RULES.every((r) => ef.has(r.id) && !fo.has(r.id)));
  check("the writing rules cannot be switched off with the formatting ones", WRITING_RULES.every((r) => requiredFor("EDIT_AND_FORMAT", "[]").has(r.id)));
  check("what only the student can settle never stops either", !ef.has("C3") && !ef.has("FG4") && !ef.has("UNCITED"));
  check("the founder may let through only what can stop the order", canWaive("EDIT_AND_FORMAT", "SRC") && !canWaive("FORMAT_ONLY", "SRC") && !canWaive("EDIT_AND_FORMAT", "W1") && !canWaive("EDIT_AND_FORMAT", "NOPE"));
  check("every required rule has a name", [...ef, ...fo].every((id) => ruleTitle(id)));

  // ─── The free scan and the mechanical corrections ──────────────────────────
  const voiceFile = await student(STUDENT.replace(p(CRIB), p(CRIB) + p("Moreover, the rats do not climb the posts. It is important to note that the rats are thin.")));
  const vs = await editScript(voiceFile);
  const vp = editableOf(vs);
  const vt = vp.map((x) => x.text);
  check("the free scan finds it", scanParagraphs(vp, vt).some(mustGo));
  const fixed = mechanicalEdits(vp, vt);
  check("code corrects what it can, and the facts stay", fixed > 0 && vp.every((x, k) => x.text === vt[k] || editRefusal(x.text, vt[k]) === null), { fixed });

  // ─── What changed ──────────────────────────────────────────────────────────
  const plain = (await formatDocument(original)).buffer;
  const none = await changeReport(original, plain);
  check("formatting alone changes nothing", none.changedCount === 0 && !needsALook(none), none);
  const little = await changeReport(original, clean);
  check("a safe edit is listed and asks for no second look", little.changedCount === 1 && !needsALook(little), little);
  const lost = async (name: string, change: (x: string) => string, want: (c: Awaited<ReturnType<typeof changeReport>>) => boolean) => {
    const c = await changeReport(original, await altered(Buffer.from(plain), change));
    check(`seen: ${name}`, want(c) && needsALook(c), { ...c, changed: c.changed.length });
  };
  const para = (text: string) => (x: string) => {
    const at = x.indexOf(text);
    const from = Math.max(x.lastIndexOf("<w:p>", at), x.lastIndexOf("<w:p ", at));
    return x.slice(0, from) + x.slice(x.indexOf("</w:p>", at) + 6);
  };
  await lost("a paragraph gone", para("The yield of yam was higher"), (c) => c.removed.some((r) => /yam was higher/.test(r.text)));
  await lost("a paragraph added", (x) => x.replace(/(<w:p[ >](?:(?!<w:p[ >])[\s\S])*?The yield of yam was higher)/, "<w:p><w:r><w:t>Solar dryers were tested on the same farms and they dried the grain in two days.</w:t></w:r></w:p>$1"), (c) => c.added.some((r) => /Solar dryers/.test(r.text)));
  await lost("a figure changed in the text", (x) => x.replace("between 2018", "between 2016"), (c) => c.numbersLost.some((f) => f.value === "2018") && c.numbersAdded.some((f) => f.value === "2016"));
  await lost("a figure changed in a table", (x) => x.replace(">9.7<", ">9.9<"), (c) => c.numbersLost.some((f) => f.value === "9.7"));
  const inWords = await changeReport(original, await altered(Buffer.from(plain), (x) => x.replace("after six months", "after 6 months")));
  check("six written as 6 is no lost figure", !needsALook(inWords), inWords.numbersLost);
  // One place to look at, not the same thing again figure by figure, each beside another sentence.
  await lost("an added paragraph is listed once, not again for its figures", (x) => x.replace(/(<w:p[ >](?:(?!<w:p[ >])[\s\S])*?The yield of yam was higher)/, "<w:p><w:r><w:t>Solar dryers were tested on 14 other farms in 2018 (Danjuma, 2017) and they dried the grain well.</w:t></w:r></w:p>$1"), (c) => c.added.some((r) => /Solar dryers/.test(r.text)) && !c.numbersAdded.length && !c.citationsAdded.length);
  await lost("a second 2018 is shown in the sentence that gained it", (x) => x.replace("The yield of yam was higher", "In 2018 the yield of yam was higher"), (c) => c.numbersAdded.some((f) => f.value === "2018" && /yam/.test(f.where)));
  await lost("a citation gone", (x) => x.replace(" (Adeyemi, 2019)", ""), (c) => c.citationsLost.some((f) => /Adeyemi/.test(f.value)));
  await lost("the picture gone", (x) => x.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/, ""), (c) => c.lost.some((l) => /picture/.test(l)));
  await lost("the table gone", (x) => x.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/, ""), (c) => c.lost.some((l) => /table/.test(l)));
  const parts = diffParts("The bags was good here.", "The bags were good here.");
  check("the difference is shown word by word", parts.filter((d) => d.kind === "gone").map((d) => d.text.trim()).join() === "was" && parts.filter((d) => d.kind !== "gone").map((d) => d.text).join("") === "The bags were good here.", parts);

  // ─── References ────────────────────────────────────────────────────────────
  const apa = parseEntry(ADEYEMI);
  check("an APA entry is read", apa?.title === "Hermetic storage of maize in southern Nigeria" && apa.year === 2019 && /Adeyemi/.test(apa.authors ?? ""), apa);
  const ieee = parseEntry('[3] D. J. Day and B. M. Burns, "A performance analysis of Snort and Suricata," in Proc. 5th Int. Conf. Digital Society, 2011, pp. 187-192.');
  check("an IEEE entry is read", /^A performance analysis of Snort and Suricata$/.test(ieee?.title ?? "") && ieee?.year === 2011 && /Day.*Burns/.test(ieee?.authors ?? ""), ieee);
  check("an entry that is not clear is not guessed at", parseEntry("Suricata documentation") === null);
  const work = { doi: "10.1/x", title: "Hermetic storage of maize in southern Nigeria", year: 2019, authors: "Femi Adeyemi" };
  const judge = (w: Parameters<typeof judgeEntry>[2]) => judgeEntry(ADEYEMI, apa, w).verdict;
  check("found and the same: confirmed", judge([work]) === "confirmed");
  check("the same title by others: not confirmed", judge([{ ...work, authors: "Jane Smith", year: 2003 }]) !== "confirmed");
  check("nothing found: not confirmed, and never called false", judge([]) === "unconfirmed" && !/fake|false|invented/i.test(judgeEntry(ADEYEMI, apa, []).note));
  check("no answer from the index is not an answer", judge(null) === "unchecked");
  const web = "OISF. Suricata user guide. Available at: https://docs.suricata.io (Accessed: 2 May 2026).";
  check("a web page waits for a person", isWebPage(web) && judgeEntry(web, null, []).verdict === "unconfirmed");
  const r0 = judgeEntry(ADEYEMI, apa, []);
  check("a person's tick settles it, and only that", !settled(r0) && settled({ ...r0, by: "COO" }));
  const m = matchChecks([ADEYEMI, ADEYEMI.replace("2019", "2018")], [{ ...r0, by: "COO" }]);
  check("an entry that was changed is a new one", m.known.length === 1 && m.unknown.length === 1);
  check("one the index did not answer for is asked again", matchChecks([ADEYEMI], [{ ...r0, verdict: "unchecked" }]).unknown.length === 1);

  // ─── The client's card ─────────────────────────────────────────────────────
  const told = await gate((await formatDocument(await student(STUDENT.replace(p(CRIB), p(`${CRIB} See [INSERT SOURCE] (Ibrahim, 2020).`) + p("flowchart LR A[Harvest] --> B[Store]"))))).buffer);
  const said = JSON.stringify(contentIssues(told.structure, told.checks).map((i) => [i.title, i.note])).toLowerCase();
  check("the client's list names the blank and the drawing", /code/.test(said) && told.blocking.includes("BLANKS") && told.blocking.includes("DIAG"), said);
  for (const banned of ["ai", "claude", "automat", "algorithm", "software", "machine"]) check(`the client's list never says "${banned}"`, !new RegExp(`\\b${banned}`).test(said));


  if (failures.length) {
    console.error(`check:formatting (editing) — ${failures.length} failed, ${passed} passed`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:formatting (editing) — all ${passed} checks passed`);
}

void main();
