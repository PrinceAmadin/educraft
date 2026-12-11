/**
 * npm run check:questionnaire — the questionnaire HQ writes for a Mode 2 study
 * (src/lib/questionnaire/*): the content rules, who may move it where, the
 * version an edit writes, when Chapter 3 may start and the clock stops, the
 * online answers and the data sheet, the chapters' text, and a printed Word
 * file built and read back. No DB, no Claude. -- --out <dir> writes the .docx.
 */
import JSZip from "jszip";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { normaliseContent, validateContent, itemCounts, AGREEMENT_SCALE, FREQUENCY_SCALE, onlineWording, wordingFor, DEFAULT_INSTRUCTION } from "../src/lib/questionnaire/rules";
import { canSwitchFormat, switchEffects, SWITCH_REFUSALS, canDo, versionToWrite, questionnaireReady, questionnaireStopsClock, clientVisible, QUESTIONNAIRE_RULES } from "../src/lib/questionnaire/status";
import { validateResponse, buildDataSheet, dataSheetCsv, summariseResponses } from "../src/lib/questionnaire/responses";
import { signPreview, readPreview } from "../src/lib/questionnaire/preview-link";
import { questionnairePromptText, QUESTIONNAIRE_CHAPTER_NOTE } from "../src/lib/questionnaire/report-text";
import { buildQuestionnaireDocx, questionnaireAnnexureBlocks, ANNEXURE_TITLES, questionnaireFileName } from "../src/lib/questionnaire/build-docx";
import type { QuestionnaireContent } from "../src/lib/questionnaire/types";
import type { QuestionnaireFormat, QuestionnaireStatus } from "@prisma/client";
import { QUESTIONNAIRE_FIXTURE, QUESTIONNAIRE_OBJECTIVES } from "./fixtures/questionnaire-fixture";
import { decide, waitsForQuestionnaire, runLine, type OrchestratorFacts } from "../src/lib/generation/orchestrator-rules";
import { waitingReason, CHAPTER_WAIT_TEXT } from "../src/lib/generation/progress-events";

let failed = 0;
let passed = 0;
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failed++;
    console.error(`FAIL ${label}\n     got ${JSON.stringify(got)}\n  wanted ${JSON.stringify(want)}`);
  } else passed++;
}
function ok(label: string, cond: boolean) {
  eq(label, cond, true);
}

const objectives = QUESTIONNAIRE_OBJECTIVES;
const study = { objectives };
const stmt = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, text: `${prefix} statement number ${i + 1} about infection control.` }));
const fixture = QUESTIONNAIRE_FIXTURE;

// ─── Content rules ──────────────────────────────────────────────────────────
const good = validateContent(fixture, study);
eq("fixture passes", good.ok ? [] : good.problems, []);
eq("letters assigned in order", fixture.sections.map((s) => s.letter), ["A", "B", "C"]);
eq("defaults filled", [fixture.instruction.startsWith("Please tick"), fixture.closing, fixture.consent.salutation], [true, "THANK YOU FOR YOUR TIME AND CO-OPERATION.", "Dear Respondent,"]);
eq("counts", itemCounts(fixture), { sections: 3, items: 23, scored: 20 });

const problemsOf = (raw: unknown, s: typeof study | null = study) => {
  const r = validateContent(raw, s);
  return r.ok ? [] : r.problems;
};
const mutate = (fn: (c: QuestionnaireContent) => void) => {
  const c = JSON.parse(JSON.stringify(fixture)) as QuestionnaireContent;
  fn(c);
  return c;
};
ok("missing objective refused", problemsOf(mutate((c) => c.sections.pop())).some((p) => p.includes("objective 2")));
ok("Section A must be tick-box", problemsOf(mutate((c) => c.sections.reverse())).some((p) => p.startsWith("Section A must be")));
ok("too few statements refused", problemsOf(mutate((c) => (c.sections[1].items = c.sections[1].items.slice(0, 3)))).some((p) => p.includes("5 to 15 statements")));
ok("3-point scale refused", problemsOf(mutate((c) => (c.sections[1].scale = { labels: ["Yes", "Unsure", "No"], scores: [3, 2, 1] }))).some((p) => p.includes("4-point or 5-point")));
ok("one-option tick refused", problemsOf(mutate((c) => (c.sections[0].items[0].options = ["Male"]))).some((p) => p.includes("options to tick")));
ok("leading item refused", problemsOf(mutate((c) => (c.sections[1].items[0].text = "Don't you agree that hand washing matters?"))).some((p) => p.includes("leads the respondent")));
ok("house name refused", problemsOf(mutate((c) => (c.consent.body[0] = "This was prepared by EduCraft."))).some((p) => p.includes("must not name")));
ok("repeated question refused", problemsOf(mutate((c) => (c.sections[1].items[1].text = c.sections[1].items[0].text))).some((p) => p.includes("repeats")));
ok("no signatory refused", problemsOf(mutate((c) => (c.consent.signatory = ""))).some((p) => p.includes("student's name")));
eq("objective rule skipped without objectives", problemsOf(mutate((c) => c.sections.pop()), null), []);
const dupIds = normaliseContent({ sections: [{ kind: "CHOICE", title: "x", items: [{ id: "a", text: "one", options: ["x", "y"] }, { id: "a", text: "two", options: ["x", "y"] }] }] });
eq("duplicate item ids renamed", dupIds.sections[0].items.map((i) => i.id), ["a", "A2"]);
const badScores = normaliseContent({ sections: [{ kind: "LIKERT", title: "x", scale: { labels: ["A", "B", "C", "D"], scores: [1, 1, 1, 1] }, items: [] }] });
eq("scores rebuilt when not distinct", badScores.sections[0].scale?.scores, [4, 3, 2, 1]);

// ─── Who may move it where ──────────────────────────────────────────────────
const q = (status: QuestionnaireStatus, format: QuestionnaireFormat = "PRINTED") => ({ status, format });
const to = (r: ReturnType<typeof canDo>) => (r.ok ? r.to : "refused");
eq("writer submits a draft", to(canDo("submit", q("DRAFT"), "writer")), "SUBMITTED");
eq("writer cannot approve", to(canDo("approve_send", q("SUBMITTED"), "writer")), "refused");
eq("approver sends", to(canDo("approve_send", q("SUBMITTED"), "approver")), "SENT");
eq("approver returns", to(canDo("return", q("SUBMITTED"), "approver")), "DRAFT");
eq("client cannot see-and-approve a draft", to(canDo("client_approve", q("DRAFT"), "client")), "refused");
eq("client approves the sent one", to(canDo("client_approve", q("SENT"), "client")), "FINAL");
eq("client asks for changes", to(canDo("client_changes", q("SENT"), "client")), "CORRECTIONS");
eq("approver records the supervisor", to(canDo("client_approve", q("SENT"), "approver")), "FINAL");
eq("writer cannot record the supervisor", to(canDo("client_approve", q("SENT"), "writer")), "refused");
eq("edit after corrections → draft", to(canDo("save", q("CORRECTIONS"), "writer")), "DRAFT");
eq("no edit while with the client", to(canDo("save", q("SENT"), "writer")), "refused");
eq("no edit once final", to(canDo("save", q("FINAL"), "approver")), "refused");
eq("client cannot edit", to(canDo("save", q("DRAFT"), "client")), "refused");
eq("printed never opens", to(canDo("open", q("FINAL", "PRINTED"), "approver")), "refused");
eq("online opens after approval", to(canDo("open", q("FINAL", "ONLINE"), "approver")), "COLLECTING");
eq("online closes", to(canDo("close", q("COLLECTING", "ONLINE"), "writer")), "CLOSED");
eq("client's own: nothing to submit", to(canDo("submit", q("DRAFT", "CLIENT_SUPPLIED"), "approver")), "refused");
eq("every action has a rule", Object.keys(QUESTIONNAIRE_RULES).length, 9);

eq("draft edits overwrite", versionToWrite({ status: "DRAFT", currentVersion: 2 }), 2);
eq("corrections start the next version", versionToWrite({ status: "CORRECTIONS", currentVersion: 2 }), 3);

eq("no questionnaire never holds", questionnaireReady(null), true);
eq("client's own never holds", questionnaireReady(q("DRAFT", "CLIENT_SUPPLIED")), true);
eq("printed holds until final", [questionnaireReady(q("SENT")), questionnaireReady(q("FINAL"))], [false, true]);
eq("online holds until closed", [questionnaireReady(q("FINAL", "ONLINE")), questionnaireReady(q("COLLECTING", "ONLINE")), questionnaireReady(q("CLOSED", "ONLINE"))], [false, false, true]);
eq("clock stops with the client", (["DRAFT", "SUBMITTED", "SENT", "CORRECTIONS", "FINAL", "COLLECTING", "CLOSED"] as QuestionnaireStatus[]).map((s) => questionnaireStopsClock(q(s, "ONLINE"))), [false, false, true, true, false, true, false]);
eq("client sees only what was sent", (["DRAFT", "SUBMITTED", "SENT"] as QuestionnaireStatus[]).map((s) => clientVisible({ status: s })), [false, false, true]);

// ─── Online answers and the data sheet ──────────────────────────────────────
const answersFor = (k: number, p: number, sex = "Female") => {
  const a: Record<string, unknown> = { sex, age: "30–39", qual: "B.NSc", stray: "dropped" };
  fixture.sections[1].items.forEach((it) => (a[it.id] = k));
  fixture.sections[2].items.forEach((it) => (a[it.id] = String(p)));
  return a;
};
const r1 = validateResponse(fixture, answersFor(4, 3));
ok("a full answer passes", r1.ok);
if (r1.ok) eq("stray keys dropped, strings scored", [r1.answers.stray, r1.answers.P1], [undefined, 3]);
ok("unknown option refused", !validateResponse(fixture, answersFor(4, 3, "Other")).ok);
ok("score off the scale refused", !validateResponse(fixture, answersFor(7, 3)).ok);
ok("missing item refused", !validateResponse(fixture, { sex: "Male" }).ok);

const sheet = buildDataSheet(fixture, [
  { answers: (r1 as { answers: object }).answers, submittedAt: new Date("2026-12-10T09:00:00Z") },
  { answers: { sex: "Male" }, submittedAt: new Date("2026-12-10T10:00:00Z") },
]);
eq("header row", sheet.rows[0].slice(0, 6), ["Respondent", "Submitted", "A1", "A2", "A3", "B1"]);
eq("one row per respondent", sheet.rows.length, 3);
eq("likert as score, tick as label", [sheet.rows[1][2], sheet.rows[1][5]], ["Female", 4]);
eq("unanswered is blank", sheet.rows[2][5], "");
eq("codebook values", sheet.columns[3].values, "4 = Strongly Agree; 3 = Agree; 2 = Disagree; 1 = Strongly Disagree");
const csv = dataSheetCsv(sheet);
ok("csv carries the codebook", csv.includes("\nCODEBOOK\nCode,Question,Values\n"));
eq("csv quotes commas", dataSheetCsv({ columns: [], rows: [["a,b", 'say "hi"']] }).split("\n")[0], '"a,b","say ""hi"""');

// ─── What the chapters read ─────────────────────────────────────────────────
const text = questionnairePromptText(fixture, "PRINTED", objectives);
ok("prompt names the sections", text.includes("SECTION B: KNOWLEDGE OF INFECTION PREVENTION AND CONTROL (measures objective 1"));
ok("prompt carries the scale", text.includes("Strongly Agree (4)"));
ok("prompt lists items by code", text.includes("C10. P statement number 10"));
ok("prompt says printed", text.includes("printed questionnaire"));
ok("online wording", questionnairePromptText(fixture, "ONLINE", objectives).includes("online form"));
ok("chapter notes for 1, 3 and 4", [1, 3, 4].every((n) => QUESTIONNAIRE_CHAPTER_NOTE[n as 1 | 3 | 4].includes("exactly as the supervisor approved")));

// ─── The printed Word file ──────────────────────────────────────────────────
eq("a title that repeats 'Section A:' loses it", normaliseContent({ sections: [{ kind: "CHOICE", title: "SECTION A: BACKGROUND INFORMATION", items: [] }] }).sections[0].title, "BACKGROUND INFORMATION");
eq("a title that merely starts with the word keeps it", normaliseContent({ sections: [{ kind: "CHOICE", title: "Sectional data", items: [] }] }).sections[0].title, "Sectional data");

// ─── The pipeline: Chapter 3 waits for the settled questionnaire ────────────
eq("mode 2, chapter 3, not ready: waits", waitsForQuestionnaire({ mode: 2, questionnaireReady: false }, 3), true);
eq("chapters 1 and 2 never wait", [1, 2].map((n) => waitsForQuestionnaire({ mode: 2, questionnaireReady: false }, n)), [false, false]);
eq("ready, absent, or another mode: never waits", [waitsForQuestionnaire({ mode: 2, questionnaireReady: true }, 3), waitsForQuestionnaire({ mode: 2 }, 4), waitsForQuestionnaire({ mode: 6, questionnaireReady: false }, 3)], [false, false, false]);
{
  const now = new Date("2026-12-10T10:00:00Z");
  const done = (chapter: number) => ({ id: `c${chapter}`, chapter, status: "COMPLETED" as const, lockedUntil: null, lastStepAt: now, lastProgressAt: now, createdAt: now, startedAt: now, completedAt: new Date(now.getTime() - 3600_000), errorMessage: null });
  const facts = (ready: boolean | undefined, maxParallel = 1): OrchestratorFacts => ({
    now,
    run: { status: "QUEUED", currentChapter: 3, reason: null, allowNoReferences: false, statementsReadAt: now, statementsAccepted: true, pauseDraftAttempts: 0, fetchAttempts: 0, gateAttempts: 0, gateRequestedAt: null, gateError: null, kickCount: 0, lastKickAt: null },
    project: { status: "IN_PROGRESS", hasSpecialist: true },
    mode: 2,
    chapters: [1, 2, 3, 4, 5],
    checkpoints: [done(1), done(2)],
    pauses: [],
    hasDataset: false,
    research: { state: "PASSED", kept: 30 },
    gate: { ranAt: null, lockedUntil: null, passed: null, score: null, total: null, autoSubmittedAt: null },
    maxParallel,
    questionnaireReady: ready,
  });
  eq("decide: holds before Chapter 3", decide(facts(false)), { kind: "HOLD", reason: "QUESTIONNAIRE" });
  eq("decide (parallel): holds before Chapter 3", decide(facts(false, 3)), { kind: "HOLD", reason: "QUESTIONNAIRE" });
  ok("decide: once settled, it carries on", decide(facts(true)).kind !== "HOLD");
  ok("decide: no questionnaire, carries on", decide(facts(undefined)).kind !== "HOLD");
  ok("the run line names the questionnaire", /questionnaire/i.test(runLine({ status: "HELD", currentChapter: 3, reason: "QUESTIONNAIRE" }, { score: null, total: null })));
}
eq("chapter card: Chapter 3 waits for the supervisor", waitingReason(3, { activePauseAfter: null, mode: 2, hasSecondaryData: false, questionnaireWaiting: true }), CHAPTER_WAIT_TEXT.questionnaire);
eq("chapter card: Chapter 2 does not", waitingReason(2, { activePauseAfter: null, mode: 2, hasSecondaryData: false, questionnaireWaiting: true }), CHAPTER_WAIT_TEXT.notStarted);

async function docxChecks() {
  const blocks = questionnaireAnnexureBlocks(fixture);
  eq("annexure 2 has one table per scored section", blocks.questionnaire.filter((b) => b.constructor.name === "Table").length, 2);
  const buf = await buildQuestionnaireDocx(fixture);
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file("word/document.xml")!.async("string");
  const plain = xml.replace(/<[^>]+>/g, "");
  ok("annexure 1 heading", plain.includes(ANNEXURE_TITLES.consent));
  ok("annexure 2 heading", plain.includes(ANNEXURE_TITLES.questionnaire));
  ok("title in capitals", plain.includes("QUESTIONNAIRE ON KNOWLEDGE AND PRACTICE"));
  ok("consent signatory", plain.includes("Igbinovia Cynthia"));
  ok("signature line", plain.includes("Signature:"));
  ok("tick boxes in Section A", (plain.match(/☐/g) ?? []).length === 10);
  ok("section headings", plain.includes("SECTION A: SOCIO-DEMOGRAPHIC DATA") && plain.includes("SECTION C: PRACTICE OF INFECTION PREVENTION AND CONTROL"));
  ok("scored header", plain.includes("Strongly Agree (4)") && plain.includes("Never (1)"));
  eq("tables", (xml.match(/<w:tbl>/g) ?? []).length, 2);
  eq("every row kept on one page", (xml.match(/<w:cantSplit\/>/g) ?? []).length, 22);
  eq("header rows repeat", (xml.match(/<w:tblHeader\/>/g) ?? []).length, 2);
  ok("page break between annexures", xml.includes('<w:br w:type="page"/>'));
  ok("closing line", plain.includes("THANK YOU FOR YOUR TIME AND CO-OPERATION."));
  ok("Times New Roman", xml.includes('w:ascii="Times New Roman"'));
  ok("no house name", !/edu\s*craft/i.test(plain));
  eq("file name", questionnaireFileName("Knowledge & practice: IPC / nurses", 2), "Questionnaire v2 - Knowledge practice IPC nurses.docx");
  const outAt = process.argv.indexOf("--out");
  if (outAt > 0 && process.argv[outAt + 1]) {
    mkdirSync(process.argv[outAt + 1], { recursive: true });
    const file = join(process.argv[outAt + 1], "questionnaire-fixture.docx");
    writeFileSync(file, buf);
    console.log(`Wrote ${file}`);
  }
}

// ─── Printed ⇄ Online ───────────────────────────────────────────────────────
{
  const free = { drafting: false, responses: 0, dataRequested: false };
  const sw = (status: QuestionnaireStatus, format: QuestionnaireFormat, to: "PRINTED" | "ONLINE", facts = free, actor: "writer" | "approver" | "client" = "approver") => {
    const r = canSwitchFormat({ status, format }, to, actor, facts);
    return r.ok ? "ok" : r.reason;
  };
  for (const st of ["DRAFT", "SUBMITTED", "SENT", "CORRECTIONS", "FINAL"] as QuestionnaireStatus[]) {
    eq(`printed ${st} -> online`, sw(st, "PRINTED", "ONLINE"), "ok");
    eq(`online ${st} -> printed`, sw(st, "ONLINE", "PRINTED"), "ok");
  }
  eq("writer may switch", sw("DRAFT", "PRINTED", "ONLINE", free, "writer"), "ok");
  eq("client may not", sw("DRAFT", "PRINTED", "ONLINE", free, "client"), "You cannot do that with this questionnaire.");
  eq("client's own refused", sw("FINAL", "CLIENT_SUPPLIED", "ONLINE"), SWITCH_REFUSALS.clientOwn);
  eq("same format refused", sw("DRAFT", "ONLINE", "ONLINE"), SWITCH_REFUSALS.same("ONLINE"));
  eq("while drafting refused", sw("DRAFT", "PRINTED", "ONLINE", { ...free, drafting: true }), SWITCH_REFUSALS.drafting);
  eq("open form, nobody answered -> printed", sw("COLLECTING", "ONLINE", "PRINTED"), "ok");
  eq("open form with answers refused", sw("COLLECTING", "ONLINE", "PRINTED", { ...free, responses: 3 }), SWITCH_REFUSALS.answered(3));
  ok("one answer reads singular", SWITCH_REFUSALS.answered(1).startsWith("1 person has"));
  eq("closed form refused", sw("CLOSED", "ONLINE", "PRINTED"), SWITCH_REFUSALS.closed);
  eq("data asked for refused", sw("FINAL", "PRINTED", "ONLINE", { ...free, dataRequested: true }), SWITCH_REFUSALS.dataRequested);

  eq("draft: format only", switchEffects({ status: "DRAFT", format: "PRINTED" }, "ONLINE"), { status: "DRAFT", clearLink: false, pauseClock: false, settleClock: false });
  eq("sent: format only", switchEffects({ status: "SENT", format: "ONLINE" }, "PRINTED"), { status: "SENT", clearLink: true, pauseClock: false, settleClock: false });
  eq("approved printed -> online: clock waits again", switchEffects({ status: "FINAL", format: "PRINTED" }, "ONLINE"), { status: "FINAL", clearLink: false, pauseClock: true, settleClock: false });
  eq("approved online -> printed: settled", switchEffects({ status: "FINAL", format: "ONLINE" }, "PRINTED"), { status: "FINAL", clearLink: true, pauseClock: false, settleClock: true });
  eq("open empty form -> printed: back to approved, link off", switchEffects({ status: "COLLECTING", format: "ONLINE" }, "PRINTED"), { status: "FINAL", clearLink: true, pauseClock: false, settleClock: true });
  // The hold follows the format: approved printed is ready, approved online is not.
  eq("hold returns when an approved printed form goes online", [questionnaireReady({ status: "FINAL", format: "PRINTED" }), questionnaireReady({ status: "FINAL", format: "ONLINE" })], [true, false]);

  eq("online wording: default instruction", onlineWording(DEFAULT_INSTRUCTION), "Please select the option that applies to you or that you consider most correct.");
  eq("online wording: section instruction", onlineWording("Instruction: Please tick (✓) the option that best shows how far you agree."), "Instruction: Please select the option that best shows how far you agree.");
  eq("online wording: capital Tick", onlineWording("Tick one box."), "Select one box.");
  eq("online wording: ticking", onlineWording("By ticking a box you agree."), "By selecting a box you agree.");
  eq("online wording leaves 'ticket' alone", onlineWording("Bring your ticket."), "Bring your ticket.");
  eq("printed wording untouched", wordingFor(DEFAULT_INSTRUCTION, "PRINTED"), DEFAULT_INSTRUCTION);
}

// ─── Preview link and the responses so far ──────────────────────────────────
{
  const secret = "test-secret-not-real";
  const t = signPreview(secret, "cmq0abc123xyz", 2);
  eq("preview link reads back", readPreview(secret, t), { questionnaireId: "cmq0abc123xyz", version: 2 });
  eq("another secret refused", readPreview("other-secret", t), null);
  eq("another version refused", readPreview(secret, t.replace(".2.", ".3.")), null);
  const parts = t.split(".");
  eq("another questionnaire refused", readPreview(secret, [Buffer.from("cmq0other999").toString("base64url"), parts[1], parts[2]].join(".")), null);
  eq("junk refused", readPreview(secret, "not-a-token"), null);
  ok("link is URL-safe", /^[A-Za-z0-9_.-]+$/.test(t));

  const [secA, secB] = fixture.sections;
  const q1 = secA.items[0];
  const s1 = secB.items[0];
  const scale = secB.scale!;
  const responses = [
    { answers: { [q1.id]: q1.options[0], [s1.id]: scale.scores[0] } },
    { answers: { [q1.id]: q1.options[0], [s1.id]: scale.scores[1] } },
    { answers: { [q1.id]: q1.options[1] } },
  ];
  const sum = summariseResponses(fixture, responses);
  eq("summary total", sum.total, 3);
  const a1 = sum.sections[0].items[0];
  eq("choice counts in option order", a1.counts.slice(0, 2).map((c) => c.n), [2, 1]);
  eq("choice answered", a1.answered, 3);
  const b1 = sum.sections[1].items[0];
  eq("likert answered (one skipped)", b1.answered, 2);
  eq("likert mean", b1.mean, Math.round(((scale.scores[0] + scale.scores[1]) / 2) * 100) / 100);
  eq("likert counts per point", b1.counts.map((c) => c.n), scale.scores.map((sc, k) => (k < 2 ? 1 : 0)));
  eq("code like the data sheet", [a1.code, b1.code], ["A1", "B1"]);
  eq("nobody answered: zeros, no mean", summariseResponses(fixture, []).sections[1].items[0].mean, null);
}

docxChecks().then(() => {
  if (failed) {
    console.error(`\n${failed} check(s) failed, ${passed} passed`);
    process.exit(1);
  }
  console.log(`Questionnaire rules hold (${passed} checks).`);
});
