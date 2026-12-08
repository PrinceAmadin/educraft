/**
 * The topic package (7 Dec 2026): the pure rules in src/lib/topics/. No
 * database, no network, no Claude. Proves the stage machine, the 60-day hold,
 * the free rounds, the reminder schedule, the upgrade's money, the deposit in
 * the commission maths, the topic picking, and that the approved page reaches
 * Chapter One word for word through the existing client-objectives reader.
 *
 *   npm run check:topics
 */
import {
  TOPIC_DEFAULTS,
  TOPIC_TEXT,
  TOPIC_STAFF_TEXT,
  allowedFrom,
  holdDaysLeft,
  holdExpired,
  holdUntilFrom,
  isOpenStage,
  isTopicService,
  isTopicUpgradeService,
  newRoundIsFree,
  nextStage,
  reminderDue,
  topicSettingsFrom,
  upgradeLegs,
  waMeLink,
  IDEA_TEXT,
  MIN_WORKS_BY_LEVEL,
  minWorksFor,
  topicModeForService,
  topicTextFor,
  type TopicAction,
} from "../src/lib/topics/rules";
import {
  IDEA_DRAFT_TEXT,
  TOPIC_DRAFT_TEXT,
  ideaNote,
  pickTopics,
  questionsSystemFor,
  readCandidates,
  readIdeas,
  readQuestions,
  sameTopic,
  tidyTitle,
  topicSystemFor,
} from "../src/lib/topics/drafting";
import {
  BUSINESS_PAGE_TEXT,
  approvalPageAsBrief,
  buildApprovalPageDocument,
  buildApprovalPageDocx,
  businessFieldsFrom,
} from "../src/lib/topics/approval-page-docx";
import { Packer } from "docx";
import { ENT_SERVICE_CODE } from "../src/lib/ent-intake";
import { extractClientStatedAim, extractClientStatedObjectives } from "../src/lib/generation/objectives-drafter";
import { validateObjectives } from "../src/lib/generation/objectives-rules";
import {
  expectedBucketAllocation,
  personLegs,
  retainedForProject,
  shortfallForProject,
  workerLeg,
  type ProjectLegs,
} from "../src/lib/finance/commission-config";
import { DEFAULT_CASHFLOW } from "../src/lib/finance/cashflow-default";
import type { TopicStage } from "@prisma/client";

/** Every stage, for the wording checks of the business-idea stage. */
function allStagesForIdeas(): TopicStage[] {
  return Object.keys(IDEA_TEXT.stageHeadline) as TopicStage[];
}

/** The document.xml of a built Word file. */
async function docXml(buf: Buffer): Promise<string> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  return (await zip.file("word/document.xml")?.async("string")) ?? "";
}

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ── Services ──
check("TOPIC is the topic service", isTopicService("TOPIC"));
check("FYP-FULL is not", !isTopicService("FYP-FULL"));
check("FYP-FULL can be the intended project", isTopicUpgradeService("FYP-FULL"));
check("a chapter-based order cannot", !isTopicUpgradeService("FYP-CHAPTERS"));
check("TOPIC cannot upgrade into itself", !isTopicUpgradeService("TOPIC"));
check("blank is not an intended project", !isTopicUpgradeService(""));

// ── Settings ──
const def = topicSettingsFrom({});
check("defaults: 60-day hold", def.holdDays === 60, def);
check("defaults: one free re-round (2 rounds)", def.freeRounds === 2);
check("defaults: reminders 3,10,21,45,55", JSON.stringify(def.reminderDays) === "[3,10,21,45,55]", def.reminderDays);
const custom = topicSettingsFrom({ holdDays: "30", reminderDays: "5, 2, 2, 40", cooAlertDays: "x", freeRounds: "9" });
check("a 30-day hold is read", custom.holdDays === 30);
check("reminders sorted, deduplicated, inside the hold", JSON.stringify(custom.reminderDays) === "[2,5]", custom.reminderDays);
check("broken COO days fall back (and stay inside the hold)", JSON.stringify(custom.cooAlertDays) === "[10]", custom.cooAlertDays);
check("an out-of-range free-rounds value falls back", custom.freeRounds === TOPIC_DEFAULTS.freeRounds);

// ── The hold ──
const paid = new Date("2026-12-07T10:00:00Z");
const until = holdUntilFrom(paid, 60);
check("hold ends 60 days after payment", until.toISOString() === "2027-02-05T10:00:00.000Z", until.toISOString());
check("not expired the day before", !holdExpired(until, new Date("2027-02-04T10:00:00Z")));
check("expired a minute after", holdExpired(until, new Date("2027-02-05T10:01:00Z")));
check("no hold never expires", !holdExpired(null, new Date()));
check("days left counts up", holdDaysLeft(until, new Date("2027-02-03T10:00:00Z")) === 2);
check("days left never negative", holdDaysLeft(until, new Date("2027-03-01T00:00:00Z")) === 0);

// ── Stage machine ──
const allStages: TopicStage[] = ["TOPICS_DRAFTING", "TOPICS_READY", "TOPIC_CHOSEN", "PAGE_READY", "AWAITING_SUPERVISOR", "CHANGES_ASKED", "REJECTED", "APPROVED", "UPGRADED", "LAPSED"];
const happy: [TopicStage, TopicAction, TopicStage][] = [
  ["TOPICS_DRAFTING", "release_topics", "TOPICS_READY"],
  ["TOPICS_READY", "choose_topic", "TOPIC_CHOSEN"],
  ["TOPIC_CHOSEN", "page_drafted", "PAGE_READY"],
  ["PAGE_READY", "release_page", "AWAITING_SUPERVISOR"],
  ["AWAITING_SUPERVISOR", "supervisor_changes", "CHANGES_ASKED"],
  ["CHANGES_ASKED", "release_page", "AWAITING_SUPERVISOR"],
  ["AWAITING_SUPERVISOR", "supervisor_approved", "APPROVED"],
  ["APPROVED", "upgrade", "UPGRADED"],
  ["AWAITING_SUPERVISOR", "supervisor_rejected", "REJECTED"],
  ["REJECTED", "new_round", "TOPICS_DRAFTING"],
];
for (const [from, action, to] of happy) check(`${from} --${action}--> ${to}`, nextStage(from, action) === to, nextStage(from, action));
check("cannot choose before the topics are sent", nextStage("TOPICS_DRAFTING", "choose_topic") === null);
check("cannot upgrade before approval", nextStage("AWAITING_SUPERVISOR", "upgrade") === null);
check("cannot upgrade twice", nextStage("UPGRADED", "upgrade") === null);
check("a lapsed package moves nowhere", (["release_topics", "choose_topic", "upgrade", "new_round"] as TopicAction[]).every((a) => nextStage("LAPSED", a) === null));
check("every open stage can lapse", allStages.filter(isOpenStage).every((s) => nextStage(s, "lapse") === "LAPSED"));
check("an upgraded one cannot lapse", nextStage("UPGRADED", "lapse") === null);
check("no stage is null-safe", nextStage(null, "lapse") === null);
check("approval can come after changes were asked", allowedFrom("supervisor_approved").includes("CHANGES_ASKED"));

// ── Rounds ──
check("first rejection: a free new round", newRoundIsFree(1, 2));
check("second rejection: the free rounds are used", !newRoundIsFree(2, 2));

// ── Reminders ──
const at = (days: number) => new Date(paid.getTime() + days * 86_400_000 + 3_600_000);
const days = TOPIC_DEFAULTS.reminderDays;
check("nothing before day 3", reminderDue({ paidAt: paid, now: at(2), stage: "AWAITING_SUPERVISOR", reminderDays: days, sentDays: [] }) === null);
check("day 3 is due", reminderDue({ paidAt: paid, now: at(3), stage: "AWAITING_SUPERVISOR", reminderDays: days, sentDays: [] }) === 3);
check("day 3 is not sent twice", reminderDue({ paidAt: paid, now: at(4), stage: "AWAITING_SUPERVISOR", reminderDays: days, sentDays: [3] }) === null);
check("a missed run sends only the latest", reminderDue({ paidAt: paid, now: at(22), stage: "AWAITING_SUPERVISOR", reminderDays: days, sentDays: [3] }) === 21);
check("no reminder while we are drafting", reminderDue({ paidAt: paid, now: at(10), stage: "TOPICS_DRAFTING", reminderDays: days, sentDays: [] }) === null);
check("no reminder once started", reminderDue({ paidAt: paid, now: at(10), stage: "UPGRADED", reminderDays: days, sentDays: [] }) === null);
check("an approved student is nudged to start", reminderDue({ paidAt: paid, now: at(45), stage: "APPROVED", reminderDays: days, sentDays: [3, 10, 21] }) === 45);
check("reminder wording: approved", TOPIC_TEXT.reminder(45, "APPROVED", until).title === "Ready to start your project?");
check("reminder wording: the hold is ending", TOPIC_TEXT.reminder(55, "AWAITING_SUPERVISOR", until).title === "Your credit is about to end");

// ── The upgrade's money ──
const legs = upgradeLegs(70_000, 2_500, 45);
check("₦70,000 at 45% with ₦2,500 in: ₦29,000 to start", legs.downpaymentAmount === 29_000, legs);
check("the balance is untouched: ₦38,500", legs.balanceAmount === 38_500, legs);
check("deposit + downpayment + balance = the price", 2_500 + legs.downpaymentAmount + legs.balanceAmount === 70_000);
const tiny = upgradeLegs(4_000, 2_500, 45);
check("a deposit larger than the downpayment covers it", tiny.downpaymentCovered && tiny.downpaymentAmount === 0, tiny);
check("…and the surplus comes off the balance", tiny.balanceAmount === 1_500, tiny);

// ── The deposit in the commission maths ──
const deposit: ProjectLegs = { price: 2_500, workerPayout: 0, ambassadorCommission: null, parentCommission: null, ambassadorId: "amb-1", topicDeposit: true };
check("a deposit owes the worker nothing", workerLeg(deposit, DEFAULT_CASHFLOW) === 0);
check("a deposit owes no HOG or COO leg, even when referred", personLegs(deposit, DEFAULT_CASHFLOW).length === 0);
check("EduCraft keeps the whole deposit", retainedForProject(deposit, DEFAULT_CASHFLOW) === 2_500);
check("a deposit has no shortfall", shortfallForProject(deposit, DEFAULT_CASHFLOW) === 0);
const held = expectedBucketAllocation(deposit, 2_500, DEFAULT_CASHFLOW);
check("the deposit sits in the Operations Reserve only", held.operationsReserve === 2_500 && held.growthFund === 0 && held.reinvestmentFund === 0 && held.founderDistribution === 0, held);
const upgraded: ProjectLegs = { price: 70_000, workerPayout: 24_500, ambassadorCommission: 7_000, parentCommission: 3_500, ambassadorId: "amb-1", topicDeposit: false };
check("after the upgrade the HOG and COO legs come back", personLegs(upgraded, DEFAULT_CASHFLOW).length >= 2);
const afterDeposit = expectedBucketAllocation(upgraded, 2_500, DEFAULT_CASHFLOW);
check("after the upgrade the deposit is spread across the buckets", afterDeposit.growthFund > 0 && afterDeposit.operationsReserve < 2_500, afterDeposit);

// ── Topic drafting ──
check("titles are tidied", tidyTitle(' "Assessment of X in Y." ') === "Assessment of X in Y");
check("a reworded title is the same topic", sameTopic("Effect of mobile banking on small businesses in Lagos State", "The effect of mobile banking on small businesses in Lagos"));
check("different angles are different topics", !sameTopic("Effect of mobile banking on small businesses in Lagos", "Hand hygiene compliance among nurses in Benin City"));
const reply = {
  topics: [
    { title: "Effect of mobile banking on small businesses in Lagos State", reason: "Data is easy to collect from traders near your campus.", searchPhrase: "mobile banking SMEs Nigeria" },
    { title: "The effect of mobile banking on small businesses in Lagos", reason: "A duplicate in other words, should be dropped.", searchPhrase: "mobile banking" },
    { title: "Too short", reason: "Short titles are refused by the reader.", searchPhrase: "short" },
    { title: "Hand hygiene compliance among nurses in University of Benin Teaching Hospital", reason: "A tight, reachable setting for a survey.", searchPhrase: "hand hygiene nurses" },
    { title: "An already offered topic about student dropout prediction models", reason: "Was offered before.", searchPhrase: "dropout prediction" },
  ],
};
const read = readCandidates(reply, ["An already offered topic about student dropout prediction models"]);
check("the reader keeps 2 good, distinct, new candidates", read.length === 2, read.map((c) => c.title));
const picked = pickTopics([
  { title: "A", reason: "r", searchPhrase: "a", works: 5 },
  { title: "B", reason: "r", searchPhrase: "b", works: null },
  { title: "C", reason: "r", searchPhrase: "c", works: 400 },
  { title: "D", reason: "r", searchPhrase: "d", works: 80 },
  { title: "E", reason: "r", searchPhrase: "e", works: 90 },
]);
check("thin topics are dropped, counted ones first, an unknown count last", picked.map((p) => p.title).join("") === "CDE", picked.map((p) => p.title));
const twoOnly = pickTopics([
  { title: "C", reason: "r", searchPhrase: "c", works: 400 },
  { title: "B", reason: "r", searchPhrase: "b", works: null },
]);
check("an OpenAlex outage never empties the round", twoOnly.map((p) => p.title).join("") === "CB");
check("one question per objective", readQuestions({ questions: ["What is the level of X among traders?", "How does Y affect Z in Lagos?"] }, 2)?.length === 2);
check("a wrong count of questions is refused", readQuestions({ questions: ["What is X?"] }, 2) === null);
check("a question must end with a question mark", readQuestions({ questions: ["What is the level of X among traders", "How does Y affect Z in Lagos?"] }, 2) === null);
check("numbering is stripped", readQuestions({ questions: ["1. What is the level of X among traders?"] }, 1)?.[0] === "What is the level of X among traders?");

// ── The approved page reaches Chapter One word for word ──
const page = {
  title: "Effect of Mobile Banking on the Growth of Small Businesses in Lagos State",
  aim: "The aim of this study is to examine the effect of mobile banking on the growth of small businesses in Lagos State.",
  objectives: [
    "To determine the extent of mobile banking adoption among small business owners in Lagos State.",
    "To examine the effect of mobile transfers on the sales turnover of small businesses.",
    "To assess the effect of mobile banking on the record keeping of small businesses.",
    "To identify the challenges small business owners face in using mobile banking.",
  ],
  questions: [
    "To what extent have small business owners in Lagos State adopted mobile banking?",
    "What is the effect of mobile transfers on the sales turnover of small businesses?",
    "How does mobile banking affect the record keeping of small businesses?",
    "What challenges do small business owners face in using mobile banking?",
  ],
};
const brief = approvalPageAsBrief(page);
const stated = extractClientStatedObjectives({ specialInstructions: null, departmentOutline: brief });
const normalised = validateObjectives(page.objectives);
check("the objectives are read back word for word (as the drafter stores them)", normalised.ok && JSON.stringify(stated) === JSON.stringify(normalised.objectives), stated);
check("the aim is read back word for word", extractClientStatedAim({ specialInstructions: null, departmentOutline: brief }) === page.aim);
check("the brief names the approved topic", brief.startsWith(`Topic approved by the supervisor: ${page.title}`));

// ── By level (8 Dec 2026) ──
check("PhD can be the intended project now it has a price", isTopicUpgradeService("PHD-THESIS"));
check("Master's still can", isTopicUpgradeService("THESIS"));
check("the undergraduate topics prompt is unchanged, byte for byte", topicSystemFor("UNDERGRADUATE") === TOPIC_DRAFT_TEXT.system);
check("the undergraduate questions prompt is unchanged", questionsSystemFor("UNDERGRADUATE") === TOPIC_DRAFT_TEXT.questionsSystem);
for (const level of ["MASTERS", "PHD"] as const) {
  const sys = topicSystemFor(level);
  check(`${level}: the topics prompt starts with the undergraduate text`, sys.startsWith(TOPIC_DRAFT_TEXT.system));
  check(`${level}: and corrects who it must be achievable by`, sys.includes(level === "PHD" ? "doctoral candidate" : "master's candidate"), sys.slice(-400));
  check(`${level}: says an undergraduate topic is too slight`, sys.includes("too slight"));
  check(`${level}: the questions prompt is corrected too`, questionsSystemFor(level).startsWith(TOPIC_DRAFT_TEXT.questionsSystem) && questionsSystemFor(level).length > TOPIC_DRAFT_TEXT.questionsSystem.length);
  check(`${level}: the note is lines, not one run-on string`, sys.split("\n").filter((l) => l.startsWith("- a topic")).length === 2);
}
check("the literature floor rises with the level", MIN_WORKS_BY_LEVEL.UNDERGRADUATE < MIN_WORKS_BY_LEVEL.MASTERS && MIN_WORKS_BY_LEVEL.MASTERS < MIN_WORKS_BY_LEVEL.PHD);
check("undergraduate keeps 15", minWorksFor("UNDERGRADUATE") === 15 && minWorksFor(null) === 15);
const levelPool = [
  { title: "A", reason: "r", searchPhrase: "a", works: 20 },
  { title: "B", reason: "r", searchPhrase: "b", works: 35 },
  { title: "C", reason: "r", searchPhrase: "c", works: 60 },
  { title: "D", reason: "r", searchPhrase: "d", works: 200 },
];
check("undergraduate: 20 works is enough", pickTopics(levelPool, "UNDERGRADUATE").map((p) => p.title).join("") === "ABC");
check("master's: 20 works is too thin, 35 is enough", pickTopics(levelPool, "MASTERS").map((p) => p.title).join("") === "BCD");
check("PhD: only 60+ works", pickTopics(levelPool, "PHD").map((p) => p.title).join("") === "CD");
check("pickTopics with no level behaves as before", pickTopics(levelPool).map((p) => p.title).join("") === "ABC");

// ── The ENT business-idea stage (8 Dec 2026) ──
check("BIZ-PROP drafts business ideas", topicModeForService(ENT_SERVICE_CODE) === "BUSINESS");
check("every other service drafts research topics", ["FYP-FULL", "SEM", "THESIS", "PHD-THESIS", null].every((c) => topicModeForService(c) === "RESEARCH"));
check("BIZ-PROP is still an intended project", isTopicUpgradeService(ENT_SERVICE_CODE));
check("the business wording names the lecturer, not the supervisor", allStagesForIdeas().every((s) => !IDEA_TEXT.stageHeadline[s].includes("supervisor")));
check("the business wording offers ideas", IDEA_TEXT.stageHeadline.TOPICS_READY.includes("business ideas") && IDEA_TEXT.chooseButton === "Choose this idea");
check("research wording is the plain topic text", topicTextFor("RESEARCH") === TOPIC_TEXT);
check("business wording keeps the shared lines (held credit)", topicTextFor("BUSINESS").heldLine === TOPIC_TEXT.heldLine);
check("the ideas prompt asks for no literature search", !IDEA_DRAFT_TEXT.system.includes("literature") && !IDEA_DRAFT_TEXT.user({ department: "Accounting", faculty: null, university: null, place: null, interest: "food", lecturerNotes: null, avoid: [] }).includes("search phrase"));
check("the ideas prompt says where the business runs", IDEA_DRAFT_TEXT.user({ department: "Accounting", faculty: null, university: "University of Benin", place: "Edo, Nigeria", interest: "food", lecturerNotes: null, avoid: [] }).includes("Edo, Nigeria"));
const ideaReply = {
  ideas: [
    { name: "CampusCrate Foods", sells: "Packed lunch boxes of local meals delivered to hostels.", customers: "Students living in the University of Benin hostels.", why: "Hostel students eat out daily and you study food science, so you can speak to hygiene and costing." },
    { name: "campuscrate foods", sells: "The same thing under another case.", customers: "Students in the hostels nearby.", why: "A duplicate name in another case should be dropped by the reader." },
    { name: "X", sells: "Too short a name to be a business.", customers: "Anyone in the city at all.", why: "A one-letter name is refused by the reader every time." },
    { name: "Okada Parcel Express", sells: "Same-day parcel delivery by motorcycle within Benin City.", customers: "Small online sellers and market traders in Benin City.", why: "Online sellers in Benin need cheap same-day delivery, and logistics costing fits your course." },
    { name: "Already Offered Ltd", sells: "Something offered in an earlier round.", customers: "Customers named before in round one.", why: "This idea was offered before and must not come back." },
    { name: "Fresh Fade Barbers", sells: "Haircuts and grooming at a small shop by the school gate.", customers: "Male students and staff passing the main gate daily.", why: "Steady daily traffic at the gate and low start-up capital make this realistic." },
    { name: "Fourth Good Idea", sells: "A fourth valid idea that should be cut by the limit.", customers: "Customers who are never reached by the limit.", why: "Only three ideas are offered in one round, whatever comes back." },
  ],
};
const ideas = readIdeas(ideaReply, ["Already Offered Ltd"]);
check("the idea reader keeps three good, distinct, new ideas", ideas.map((i) => i.name).join("|") === "CampusCrate Foods|Okada Parcel Express|Fresh Fade Barbers", ideas.map((i) => i.name));
check("a broken reply gives no ideas", readIdeas({ ideas: "nope" }, []).length === 0 && readIdeas(null, []).length === 0);
check("the line under an idea says what it sells and to whom", ideaNote(ideas[0]) === "Packed lunch boxes of local meals delivered to hostels. Students living in the University of Benin hostels.", ideaNote(ideas[0]));
check("a missing full stop is added", ideaNote({ sells: "Haircuts", customers: "Students" }) === "Haircuts. Students.");
const bizPage = { name: "CampusCrate Foods", sells: "Packed lunch boxes of local meals delivered to hostels", customers: "Students living in the University of Benin hostels.", place: "Edo, Nigeria", why: "Hostel students eat out daily." };
const fields = businessFieldsFrom(bizPage);
check("Start my report fills the ENT form's business name", fields.businessName === "CampusCrate Foods");
check("…what it sells and to whom", fields.businessOffer === "Packed lunch boxes of local meals delivered to hostels. Students living in the University of Benin hostels.", fields.businessOffer);
check("…the idea", fields.businessIdea.startsWith("Packed lunch boxes") && fields.businessIdea.endsWith("eat out daily."), fields.businessIdea);
check("…and the city", fields.businessCity === "Edo, Nigeria");
const bizBrief = approvalPageAsBrief({ title: bizPage.name, aim: "", objectives: [], questions: [], business: bizPage });
check("a business page's brief has no aim or objectives", !bizBrief.includes("Aim:") && !bizBrief.includes("Objectives:"), bizBrief);
check("…and names the approved business", bizBrief.startsWith("Business idea approved by the lecturer: CampusCrate Foods") && bizBrief.split("\n").length === 5, bizBrief);

// ── Wording ──
check("the held line names the credit and the price", TOPIC_TEXT.heldLine(2_500, 70_000, until).includes("₦2,500") && TOPIC_TEXT.heldLine(2_500, 70_000, until).includes("₦70,000"));
check("the start line shows what is left to pay", TOPIC_TEXT.startLine("Final Year Project (Full)", 70_000, 2_500, 29_000).includes("₦29,000"));
check("every stage has a client headline", allStages.every((s) => TOPIC_TEXT.stageHeadline[s].length > 0));
check("every stage has a staff label", allStages.every((s) => TOPIC_STAFF_TEXT.stage[s].length > 0));
check("WhatsApp: 0706… becomes 234706…", waMeLink("0706 342 1088", "hi")?.startsWith("https://wa.me/2347063421088?text=hi") === true);
check("WhatsApp: +234 kept", waMeLink("+234 706 342 1088", "hi")?.startsWith("https://wa.me/2347063421088") === true);
check("WhatsApp: a broken number gives no link", waMeLink("123", "hi") === null);

// ── The page builds ──
void (async () => {
  const buf = await buildApprovalPageDocx({ studentName: "Ada Obi", matricNumber: "BUS/19/001", department: "Business Administration", university: "University of Benin", ...page });
  check("the approval page builds as a Word file", buf.length > 4_000 && buf.subarray(0, 2).toString() === "PK", buf.length);
  const bizDoc = buildApprovalPageDocument({ studentName: "Ada Obi", matricNumber: null, department: "Accounting", university: "University of Benin", title: bizPage.name, aim: "", objectives: [], questions: [], business: bizPage });
  const bizBuf = await Packer.toBuffer(bizDoc);
  const xml = await docXml(bizBuf);
  check("the business page builds as a Word file", bizBuf.subarray(0, 2).toString() === "PK");
  check("…headed as a business idea, not a project topic", xml.includes(BUSINESS_PAGE_TEXT.heading) && !xml.includes("PROJECT TOPIC FOR APPROVAL"));
  check("…with no aim or objectives", !xml.includes("AIM OF THE STUDY") && !xml.includes("OBJECTIVES OF THE STUDY"));
  check("…and the business on it", xml.includes("CAMPUSCRATE FOODS") && xml.includes(BUSINESS_PAGE_TEXT.customers) && xml.includes("Edo, Nigeria"));

  if (failures.length) {
    console.log(`${failures.length} check(s) failed:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`Topic package rules: ${passed} checks passed.`);
})();
