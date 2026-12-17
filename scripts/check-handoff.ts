/**
 * The hand-over between the specialist, QA and the client, with no database: nothing finished can get
 * stuck, every refusal names what is missing, and each kind of work has its own QA list.
 *
 *   npm run check:handoff
 */

import type { ProjectStatus } from "@prisma/client";
import { finishedMissing, namesInWords, transitionRule, type TransitionCandidate } from "../src/lib/pipeline";
import { HAND_IN_TEXT, SEND_DRAFT_TEXT, stopsSending } from "../src/lib/operations/hand-in";
import { qaReleaseWait } from "../src/lib/operations/qa-release";
import { DELIVERY_CHECK_IDS, DELIVERY_CHECKLIST, allDeliveryChecksPassed, deliveryChecklistState, deliveryItemsFor } from "../src/lib/operations/qa-delivery-checklist";
import { adminProjectPath, opensProjectsAsAdmin, workerProjectPath } from "../src/lib/project-links";
import { nextAction, type DraftState, type NextButton, type NextFacts, type ReportFacts, type WorkKind, type WorkPart } from "../src/lib/operations/next-action";
import { DEFAULT_STEP_TIMES, HOLD_AT, leftInWords, runDuration, runProgress, type RunTiming } from "../src/lib/generation/run-progress";
import { teamEvents } from "../src/lib/operations/team-events";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { SERVICE_CATALOGUE } from "../prisma/catalogue";

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail: unknown = "") {
  if (ok) passed++;
  else failures.push(`${label}${detail ? ` — ${JSON.stringify(detail)}` : ""}`);
}

// ── Send to QA ──
const base: TransitionCandidate = {
  status: "IN_PROGRESS", workerId: "w", workerAccepted: true, downpaymentStatus: "Verified", balanceStatus: "Verified",
  qaStatus: null, projectTitle: "T", serviceId: "s", hasRequirementDetail: true, workerFileCount: 0,
};
const send = (patch: Partial<TransitionCandidate>, from: ProjectStatus = "IN_PROGRESS") => transitionRule(from, "SUBMITTED")?.guard?.({ ...base, status: from, ...patch });
const waiting = { title: "Paper 1", versions: [{ status: "SUBMITTED" }] };
const none = { title: "Paper 2", versions: [] };
const returned = { title: "Paper 1", versions: [{ status: "RETURNED" }] };

check("EC-00067: an admin's own upload can be sent to QA (no worker file exists)", send({ finishedMissing: finishedMissing([waiting]) }) === null);
check("two papers, one in: refused by name", /Paper 2/.test(send({ finishedMissing: finishedMissing([waiting, none]) }) ?? ""));
check("the one that is in is not named", !/Paper 1/.test(send({ finishedMissing: finishedMissing([waiting, none]) }) ?? ""));
check("a returned file does not count as handed in", /corrected Paper 1/.test(send({ finishedMissing: finishedMissing([returned]) }, "REVISION_NEEDED") ?? ""));
check("a corrected file does", send({ finishedMissing: finishedMissing([{ title: "Paper 1", versions: [{ status: "SUBMITTED" }, { status: "RETURNED" }] }]) }, "REVISION_NEEDED") === null);
check("a released file counts (EC-00065, EC-00066)", send({ finishedMissing: finishedMissing([{ title: "Final", versions: [{ status: "RELEASED" }] }]) }) === null);
check("no finished-work items: the specialist's files decide", send({ finishedMissing: null, workerFileCount: 1 }) === null && send({ finishedMissing: null }) !== null);
check("names read as a sentence", namesInWords(["A", "B", "C"]) === "A, B and C" && namesInWords(["A"]) === "A" && namesInWords([]) === "");

// ── What the admin reads after uploading ──
for (const status of ["ASSIGNED", "IN_PROGRESS", "REVISION_NEEDED", "SUBMITTED", "IN_QA_REVIEW", "AWAITING_CLIENT_INPUT"]) {
  const text = HAND_IN_TEXT.adminUploaded({ title: "Paper 1", movedToQa: false, missing: [], status });
  check(`${status}: an upload says what comes next`, /QA/.test(text) && /saved/.test(text), text);
}
check("moved to QA: says so", /QA queue/.test(HAND_IN_TEXT.adminUploaded({ title: "Paper 1", movedToQa: true, missing: [], status: "IN_PROGRESS" })));
check("parts missing: names them", /Paper 2 is uploaded/.test(HAND_IN_TEXT.adminUploaded({ title: "Paper 1", movedToQa: false, missing: ["Paper 2"], status: "IN_PROGRESS" })));
check("the specialist is told what the work still waits for", /Paper 2 is in too/.test(SEND_DRAFT_TEXT.sent(false, ["Paper 2"])) && /QA/.test(SEND_DRAFT_TEXT.sent(true, [])));

check("a failed check or an unfilled blank stops a draft going as it is; any other warning does not", stopsSending({ id: "PQ9", status: "FAIL" }) && stopsSending({ id: "BLANKS", status: "WARN" }) && !stopsSending({ id: "BLANKS", status: "PASS" }) && !stopsSending({ id: "FIGS", status: "WARN" }));

// ── Before and after QA ──
for (const s of ["IN_PROGRESS", "REVISION_NEEDED", "SUBMITTED", "IN_QA_REVIEW"]) check(`${s}: not released before QA, and says why`, Boolean(qaReleaseWait(s)?.text));
for (const s of ["APPROVED", "BALANCE_VERIFIED", "DELIVERED", "COMPLETED"]) check(`${s}: QA is over`, qaReleaseWait(s) === null);

// ── Each kind of work has its own QA list ──
const ids = (code: string, template: string) => deliveryItemsFor({ serviceCode: code, intakeFormTemplate: template }).map((i) => i.id);
for (const s of SERVICE_CATALOGUE) {
  const items = deliveryItemsFor({ serviceCode: s.serviceCode, intakeFormTemplate: s.intakeFormTemplate });
  check(`${s.serviceCode}: a QA list, no item twice, all known`, items.length >= 3 && new Set(items.map((i) => i.id)).size === items.length && items.every((i) => i && DELIVERY_CHECK_IDS.includes(i.id)));
  const all = deliveryChecklistState(Object.fromEntries(items.map((i) => [i.id, true])));
  check(`${s.serviceCode}: its own items are enough to approve`, allDeliveryChecksPassed(all, items));
  const oneOff = deliveryChecklistState(Object.fromEntries(items.slice(1).map((i) => [i.id, true])));
  check(`${s.serviceCode}: one left out is not`, !allDeliveryChecksPassed(oneOff, items));
}
check("a report keeps all its checks", ids("FYP-FULL", "academic_fyp").length === DELIVERY_CHECKLIST.length);
check("a paper is checked as a paper", ids("PUB", "academic_publication").includes("p2"));
const ent = SERVICE_CATALOGUE.find((s) => s.serviceCode === "BIZ-PROP");
check("a business proposal is checked as one", Boolean(ent) && ids("BIZ-PROP", ent!.intakeFormTemplate).includes("b1"), ent?.intakeFormTemplate);
check("slides are checked as slides", ids("PPT-FYP", "design_presentation").includes("s1"));

// ── Links ──
check("a specialist's link opens their own page", workerProjectPath("EC-00067", "papers") === "/worker/projects/EC-00067?tab=papers");
check("the office's opens the admin page", adminProjectPath("EC-00067") === "/admin/projects/EC-00067");
check("who opens projects as admin", opensProjectsAsAdmin("COO") && opensProjectsAsAdmin("SUPER_ADMIN") && !opensProjectsAsAdmin("WORKER") && !opensProjectsAsAdmin("CLIENT") && !opensProjectsAsAdmin(null));

// ── What happens now: one owner, words for both sides, and a way forward, in every state ──
const TABS = {
  worker: ["brief", "presentation", "formatting", "ent", "papers", "research", "report", "corrections", "documents"],
  staff: ["registration", "topic", "requirements", "report", "papers", "formatting", "ent", "presentation", "topic-changes", "timeline", "financials", "documents", "files", "messages", "notes", "corrections"],
};
const facts: NextFacts = {
  code: "EC-00067", status: "IN_PROGRESS", downpaymentStatus: "Verified", balanceStatus: "Verified", isProBono: false, workerName: "Ada Obi", kind: "paper",
  parts: [{ title: "Paper 1", file: "NONE", draft: "READY" }], report: null, dataPause: null, reviewerName: null, returnNote: null, correctionWaiting: false, slidesOwed: false, approvalMissing: [], briefMissing: null, builtOn: null, ownTab: null,
};
const STATUSES: ProjectStatus[] = ["NEW", "DOWNPAYMENT_VERIFIED", "REQUIREMENTS_CONFIRMED", "ASSIGNED", "IN_PROGRESS", "AWAITING_CLIENT_INPUT", "SUBMITTED", "IN_QA_REVIEW", "REVISION_NEEDED", "APPROVED", "BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED", "ON_HOLD", "CANCELLED", "REFUNDED", "DISPUTED"];
const FILES: WorkPart["file"][] = ["NONE", "WAITING", "RETURNED", "RELEASED"];
const DRAFTS: DraftState[] = ["NOT_STARTED", "RUNNING", "STOPPED", "READY", "UNREADY"];
const REPORTS: ReportFacts[] = [null, "QUEUED", "GENERATING", "WAITING_FOR_DATA", "FETCHING_DATA", "WAITING_FOR_APPROVAL", "QUALITY_CHECK", "QUALITY_FAILED", "HELD", "NEEDS_ATTENTION", "COMPLETE", "STOPPED"].flatMap((run) =>
  ([[[], [], 0], [[1], [], 0], [[2], [1], 0], [[], [1, 2], 0], [[], [], 5]] as [number[], number[], number][]).map(([toFix, awaiting, approved]) => ({ run, runDetail: null, total: 5, toFix, awaiting, approved })),
);
const legal = (b: NextButton | null, from: ProjectStatus, side: "worker" | "staff") =>
  !b ||
  (b.kind === "tab" ? TABS[side].includes(b.tab)
  : b.kind === "move" ? side === "staff" && Boolean(transitionRule(from, b.to)) && !transitionRule(from, b.to)!.external
  : b.kind === "accept" ? side === "worker" && from === "ASSIGNED"
  : b.href.startsWith(side === "staff" ? "/admin/" : "/worker/"));
const JARGON = /\b(orchestrator|deliverable|REVISION_NEEDED|IN_QA|null|undefined|AI|Claude)\b/;

let walked = 0;
function walk(label: string, patch: Partial<NextFacts>) {
  const f = { ...facts, ...patch };
  const n = nextAction(f);
  walked++;
  const problems: string[] = [];
  for (const [side, v] of [["worker", n.worker], ["staff", n.staff]] as const) {
    if (!v.title || !v.body) problems.push(`${side}: nothing to read`);
    if (JARGON.test(v.title + v.body)) problems.push(`${side}: jargon in "${v.title}"`);
    if (!legal(v.primary, f.status, side) || !legal(v.secondary, f.status, side)) problems.push(`${side}: a button that leads nowhere`);
    if (/^Your turn/.test(v.title) && !v.yours) problems.push(`${side}: told it is their turn when it is not`);
    // On hold and in dispute, what to do is a decision outside HQ: the words say so.
    if (v.yours && !v.primary && !v.secondary && !["ON_HOLD", "DISPUTED"].includes(f.status) && !f.dataPause) problems.push(`${side}: their turn with no button ("${v.title}")`);
  }
  if (n.worker.yours && n.staff.yours) problems.push("two owners");
  if (["WORKER"].includes(n.turn) !== n.worker.yours) problems.push("the specialist's turn and view disagree");
  if (n.steps.length && n.steps.filter((s) => s.state === "now").length > 1) problems.push("two steps at once");
  if (n.steps.length && !["DELIVERED", "COMPLETED"].includes(f.status) && !n.steps.some((s) => s.state === "now")) problems.push("no step marked as now");
  if (problems.length) failures.push(`${label}: ${problems.join("; ")}`);
  else passed++;
  return n;
}
for (const status of STATUSES) {
  for (const [downpaymentStatus, balanceStatus, isProBono] of [["Verified", "Verified", false], ["Verified", "Unpaid", false], ["Verified", "Paid", false], ["Unpaid", "Unpaid", false], ["Paid", "Unpaid", false], ["Unpaid", "Unpaid", true]] as const) {
    const pay = { status, downpaymentStatus, balanceStatus, isProBono };
    for (const kind of ["paper", "business", "slides", "formatting", "plain"] as WorkKind[]) {
      for (const file of FILES) for (const draft of kind === "plain" ? [null] : DRAFTS) walk(`${kind} ${status} ${file} ${draft} ${balanceStatus}`, { ...pay, kind, parts: [{ title: "The work", file, draft }] });
      walk(`${kind} ${status} with no documents set up`, { ...pay, kind, parts: [] });
    }
    for (const report of REPORTS) walk(`report ${status} ${report.run} fix ${report.toFix} wait ${report.awaiting}`, { ...pay, kind: "report", parts: [{ title: "Complete project", file: "NONE", draft: null }], report });
  }
  for (const dataPause of ["OPEN", "SUBMITTED"] as const) for (const kind of ["report", "plain"] as WorkKind[]) walk(`${kind} ${status} data ${dataPause}`, { status, kind, dataPause, report: kind === "report" ? REPORTS[0] : null });
  walk(`topic ${status}`, { status, ownTab: { tab: "topic", label: "Topic" } });
  walk(`linked slides ${status}`, { status, kind: "slides", builtOn: "EC-00010" });
  walk(`author approval ${status}`, { status, approvalMissing: ["Paper 1"] });
  walk(`corrections ${status}`, { status, correctionWaiting: true });
}
check("every kind, status and payment was walked", walked > 4000, walked);

const at = (patch: Partial<NextFacts>) => nextAction({ ...facts, ...patch });
check("EC-00067: a draft that passed is the specialist's to read and send", at({}).turn === "WORKER" && /read the draft of Paper 1/.test(at({}).worker.title));
const stuck = at({ parts: [{ title: "Paper 1", file: "WAITING", draft: "READY" }] });
check("EC-00067 as it was stuck: the office is told to send it to QA, with the button", stuck.turn === "COO" && stuck.staff.primary?.kind === "move" && stuck.staff.primary.to === "SUBMITTED", stuck);
const second = at({ parts: [{ title: "Paper 1", file: "WAITING", draft: "READY" }, { title: "Paper 2", file: "NONE", draft: "NOT_STARTED" }] });
check("two papers: the one still missing comes next", second.turn === "WORKER" && /Paper 2/.test(second.worker.title));
check("a writer at work never hides what a person can do now", at({ parts: [{ title: "Paper 1", file: "NONE", draft: "RUNNING" }, { title: "Paper 2", file: "NONE", draft: "READY" }] }).turn === "WORKER");
check("the step on the rail is the one the card is about", at({ parts: [{ title: "Paper 1", file: "NONE", draft: "READY" }, { title: "Paper 2", file: "NONE", draft: "RUNNING" }] }).steps.find((s) => s.state === "now")?.label === "Read and correct");
check("a business report is started by the office", at({ kind: "business", parts: [{ title: "Proposal", file: "NONE", draft: "NOT_STARTED" }] }).turn === "COO");
check("the reviewer's note is in front of the specialist", /Fix Table 2/.test(at({ status: "REVISION_NEEDED", returnNote: "Fix Table 2", parts: [{ title: "Paper 1", file: "RETURNED", draft: "READY" }] }).worker.body));
check("paid work has no balance step; unpaid work does", !at({}).steps.some((s) => /Balance/.test(s.label)) && at({ balanceStatus: "Unpaid" }).steps.some((s) => /Balance/.test(s.label)));
check("slides still owed are mentioned", /defence slides/.test(at({ slidesOwed: true }).worker.body));
check("chapters: the specialist's come before the office's", at({ kind: "report", report: { run: "WAITING_FOR_APPROVAL", runDetail: null, total: 5, toFix: [2], awaiting: [1], approved: 0 } }).turn === "WORKER");

check("a paper that stopped is the office's to start again", at({ parts: [{ title: "Paper 1", file: "NONE", draft: "STOPPED" }] }).turn === "COO");

check("a paid journal paper waits for its author's approval, not for a release that would be refused", at({ status: "BALANCE_VERIFIED", approvalMissing: ["Paper 1"] }).staff.primary?.label === "Record the approval");

// ── The team thread: hand-overs from what HQ already keeps, and never the client's ──
{
  const log = (toStatus: ProjectStatus, min: number, notes: string | null = null, fromStatus: ProjectStatus = "IN_PROGRESS") => ({ id: `l${min}`, fromStatus, toStatus, notes, at: new Date(Date.UTC(2026, 11, 15, 10, min)) });
  const ver = (title: string, role: string, status: string, min: number, reviewNote: string | null = null, reviewed: number | null = null) => ({ id: `v${min}`, title, role, status, reviewNote, at: new Date(Date.UTC(2026, 11, 15, 10, min)), reviewedAt: reviewed === null ? null : new Date(Date.UTC(2026, 11, 15, 10, reviewed)) });
  const events = teamEvents([log("ASSIGNED", 1, "cheap client, do it fast"), log("IN_PROGRESS", 2, null, "ASSIGNED"), log("SUBMITTED", 11), log("REVISION_NEEDED", 20, "Fix Table 2")], [ver("Paper 1", "SYSTEM", "SUPERSEDED", 5), ver("Paper 1", "WORKER", "RETURNED", 10, "Fix Table 2", 20)]);
  const words = events.map((e) => e.event);
  check("a hand-over reads in order", words.join(" | ") === "Given to the specialist | Accepted: work started | Paper 1 uploaded by the specialist | Sent to QA | Sent back", words);
  check("the reviewer's note is shown once", events.filter((e) => /Table 2/.test(e.body)).length === 1);
  check("other notes on a status stay with the office", !events.some((e) => /cheap/.test(e.body)));
  check("a returned part with no status change is still told", teamEvents([], [ver("Chapter 2", "WORKER", "RETURNED", 10, "Cite it", 30)]).some((e) => e.event === "Chapter 2 sent back" && e.body === "Cite it"));
  // Nothing a client can open may read the thread.
  const filesIn = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => filesIn(`${p}/${f}`)) : [p]);
  const clientFiles = ["src/app/(dashboard)/client", "src/app/api/client", "src/components/client", "src/lib/services/client-portal.ts", "src/lib/services/client-messages.ts", "src/lib/services/client-notify.ts"].flatMap(filesIn);
  const leaks = clientFiles.filter((f) => /PROJECT_TEAM|chat\/team|TeamTab|team_attachment/.test(readFileSync(f, "utf8")));
  check("no client page, route or service touches the team thread", clientFiles.length > 20 && leaks.length === 0, leaks);
}

// ── The progress bar: never back, never done by time alone, honest about what is left ──
{
  const t0 = Date.parse("2026-12-15T10:00:00Z");
  const iso = (ms: number) => new Date(t0 + ms).toISOString();
  const timing = (p: Partial<RunTiming>): RunTiming => ({ phase: "PLAN", startedAt: iso(0), stepStartedAt: iso(0), serverNow: iso(0), parts: [], partCursor: 0, attempt: 1, times: DEFAULT_STEP_TIMES, planFirst: true, ...p });
  // Refused plan, then three parts, the second tried twice; each step runs from quick to far past the usual time.
  for (const slow of [0.3, 1, 4]) {
    const steps: [Partial<RunTiming>, number][] = [
      [{ phase: "WAITING" }, 3_000], [{ attempt: 1 }, 55_000], [{ attempt: 2 }, 55_000],
      [{ phase: "PARTS", parts: [700, 1200, 500], partCursor: 0 }, 35_000], [{ phase: "PARTS", parts: [700, 1200, 500], partCursor: 1 }, 35_000],
      [{ phase: "PARTS", parts: [700, 1200, 500], partCursor: 1, attempt: 2 }, 35_000], [{ phase: "PARTS", parts: [700, 1200, 500], partCursor: 2 }, 35_000],
    ];
    let clock = 0, last = 0, back = 0, over = 0;
    for (const [p, usual] of steps) {
      const began = clock;
      for (; clock < began + usual * slow; clock += 1000) {
        const v = runProgress(timing({ ...p, stepStartedAt: iso(began) }), t0 + clock);
        if (v.percent < last) back++;
        if (v.percent > HOLD_AT || v.percent < 0) over++;
        last = v.percent;
      }
    }
    check(`progress at ${slow}x the usual time never goes back`, back === 0, back);
    check(`progress at ${slow}x stays inside 0 to ${HOLD_AT}`, over === 0);
    check(`progress at ${slow}x is well on by the last part`, last >= 75, last);
  }
  check("a paper starts near nothing", runProgress(timing({}), t0).percent <= 3);
  check("the time left falls as it goes", runProgress(timing({}), t0 + 40_000).leftMs! < runProgress(timing({}), t0).leftMs!);
  check("far past the usual time it stops guessing", runProgress(timing({}), t0 + 900_000).leftMs === null);
  check("slides: the last stage, still held back until they are built", runProgress(timing({ phase: "PARTS", planFirst: false, parts: [25, 60, 15], partCursor: 2, times: { planMs: 0, partMs: 80_000 } }), t0 + 5_000_000).percent <= HOLD_AT);
  check("a wrong clock never shows a negative time", runProgress(timing({}), t0 - 60_000).elapsedMs === 0);
  check("times are said plainly", runDuration(45_000) === "45 s" && runDuration(130_000) === "2 min 10 s" && leftInWords(20_000) === "less than a minute left" && leftInWords(170_000) === "about 3 minutes left");
}

if (failures.length) {
  console.error(`check:handoff — ${failures.length} failed, ${passed} passed:`);
  for (const f of failures) console.error(`  x ${f}`);
  process.exit(1);
}
console.log(`check:handoff — all ${passed} checks passed`);
