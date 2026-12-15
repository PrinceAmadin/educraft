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

if (failures.length) {
  console.error(`check:handoff — ${failures.length} failed, ${passed} passed:`);
  for (const f of failures) console.error(`  x ${f}`);
  process.exit(1);
}
console.log(`check:handoff — all ${passed} checks passed`);
