/**
 * Whose turn it is on a project, and what they do next. Pure: the project pages, the specialist's
 * lists and the admin's list all read this one answer, so they can never disagree (15 Dec 2026, after
 * EC-00067: "the app is not self-explanatory"). Every sentence a person reads about the next step is here.
 *
 * The facts come from `services/next-action.ts`. `npm run check:handoff` walks every status and kind of work.
 */

import type { ProjectStatus } from "@prisma/client";
import { namesInWords } from "@/lib/pipeline";

export type Turn = "WORKER" | "COO" | "CFO" | "CLIENT" | "HQ" | "NOBODY";

/** How the work is made. "plain" has no writer in HQ: it is written in Word and uploaded. */
export type WorkKind = "report" | "paper" | "business" | "slides" | "formatting" | "plain";

/** Where HQ's own draft of one part stands. UNREADY: written, but a check failed or a blank is left. */
export type DraftState = "NOT_STARTED" | "RUNNING" | "STOPPED" | "READY" | "UNREADY";

export interface WorkPart {
  /** "Paper 1", "Complete project". */
  title: string;
  /** Its newest version: nothing yet, waiting for review, sent back, or with the client. */
  file: "NONE" | "WAITING" | "RETURNED" | "RELEASED";
  draft: DraftState | null;
}

export interface ReportFacts {
  /** The orchestrator's status; null when the report was never started in HQ. */
  run: string | null;
  /** Why it stopped, in words a person reads. */
  runDetail: string | null;
  total: number;
  /** Chapters the specialist has to correct (an AI draft, a returned file, changes asked). */
  toFix: number[];
  /** Chapters waiting for the COO's approval. */
  awaiting: number[];
  approved: number;
}

export interface NextFacts {
  code: string;
  status: ProjectStatus;
  downpaymentStatus: string;
  balanceStatus: string;
  isProBono: boolean;
  workerName: string | null;
  kind: WorkKind;
  /** The finished parts, in order. Empty when the project's documents were never set up. */
  parts: WorkPart[];
  report: ReportFacts | null;
  /** A request for the client's data files: asked, or sent and waiting to be checked. */
  dataPause: "OPEN" | "SUBMITTED" | null;
  reviewerName: string | null;
  /** The reviewer's note on work that was sent back. */
  returnNote: string | null;
  /** Corrections the client sent that nobody has handed back yet. */
  correctionWaiting: boolean;
  /** Defence slides this report also owes, not handed in yet. */
  slidesOwed: boolean;
  /** Journal papers whose author has not approved them yet ("Paper 1"): they cannot be released without it. */
  approvalMissing: string[];
  /** Why the brief cannot be confirmed yet. */
  briefMissing: string | null;
  /** Slides bought for a report are built on the report's own page. */
  builtOn: string | null;
  /** An open topic package or registration has its own tab that leads the work. */
  ownTab: { tab: string; label: string } | null;
}

export type NextButton =
  | { kind: "tab"; tab: string; label: string }
  | { kind: "link"; href: string; label: string }
  | { kind: "move"; to: ProjectStatus; label: string }
  | { kind: "accept"; label: string };

export interface NextView {
  title: string;
  body: string;
  /** True when the reader is the one who has to act. */
  yours: boolean;
  primary: NextButton | null;
  secondary: NextButton | null;
}

export interface JourneyStep {
  label: string;
  state: "done" | "now" | "next";
}

export interface NextAction {
  turn: Turn;
  /** "Your turn" / "With QA": the chip on a list row. */
  worker: NextView;
  staff: NextView;
  steps: JourneyStep[];
}

const tab = (t: string, label: string): NextButton => ({ kind: "tab", tab: t, label });
const DOCS = "documents";

const WRITER_TAB: Record<WorkKind, { tab: string; name: string } | null> = {
  report: { tab: "report", name: "Report" },
  paper: { tab: "papers", name: "Papers" },
  business: { tab: "ent", name: "ENT report" },
  slides: { tab: "presentation", name: "Presentation" },
  formatting: { tab: "formatting", name: "Formatting" },
  plain: null,
};

/** What the draft is read against. */
const AGAINST: Record<WorkKind, string> = {
  report: "the brief",
  paper: "the client's report",
  business: "the client's brief",
  slides: "the client's report",
  formatting: "the client's own file",
  plain: "the brief",
};

const chapters = (list: readonly number[]) => `${list.length === 1 ? "Chapter" : "Chapters"} ${namesInWords(list.map(String))}`;

type Pair = Pick<NextAction, "turn" | "worker" | "staff">;
type Half = { title: string; body: string; primary?: NextButton | null; secondary?: NextButton | null };

function pair(turn: Turn, worker: Half, staff: Half): Pair {
  const view = (h: Half, yours: boolean): NextView => ({ title: h.title, body: h.body, yours, primary: h.primary ?? null, secondary: h.secondary ?? null });
  return { turn, worker: view(worker, turn === "WORKER"), staff: view(staff, turn === "COO" || turn === "CFO") };
}

const who = (f: NextFacts) => f.workerName ?? "The specialist";

/** One finished part nobody has handed in yet: who does what. */
function partStep(f: NextFacts, p: WorkPart): Pair {
  const t = WRITER_TAB[f.kind];
  const name = p.title;
  if (p.file === "RETURNED" && p.draft !== "RUNNING") {
    return pair(
      "WORKER",
      { title: `Your turn: correct ${name}`, body: `It was sent back. Put the points right in Word, then upload your version. It goes straight back to QA.`, primary: tab(DOCS, "Upload my corrected version") },
      { title: `With ${who(f)}: correcting ${name}`, body: "It was sent back with a note. It returns to QA as soon as the corrected file is uploaded. You can also upload it yourself.", secondary: tab(DOCS, "Upload it for them") },
    );
  }
  if (!t || p.draft == null) {
    return pair(
      "WORKER",
      { title: `Your turn: write ${name}`, body: "Read the brief and the client's files. Write the work in Word, then upload it on the Documents tab. It goes to QA by itself.", primary: tab(DOCS, "Upload my work"), secondary: tab("brief", "Read the brief") },
      { title: `With ${who(f)}: writing ${name}`, body: "Nothing for you yet. It comes to QA as soon as it is uploaded. You can also upload it yourself.", secondary: tab(DOCS, "Upload it for them") },
    );
  }
  const open = tab(t.tab, `Open ${t.name}`);
  switch (p.draft) {
    case "RUNNING":
      return pair(
        "HQ",
        { title: `HQ is writing ${name}`, body: "You can leave this page. You will be told when it is ready to read.", primary: tab(t.tab, "Watch the progress") },
        { title: `HQ is writing ${name}`, body: "You can leave this page. Whoever started it is told when it is ready.", primary: tab(t.tab, "Watch the progress") },
      );
    case "NOT_STARTED":
    case "STOPPED": {
      const stopped = p.draft === "STOPPED";
      // A business report spends the most, so only the office starts it; a paper that stopped is started again by the office too.
      if (f.kind === "business" || (f.kind === "paper" && stopped)) {
        return pair(
          "COO",
          { title: stopped ? `${name} stopped before it was finished` : `Waiting for the office to start ${name}`, body: stopped ? "The office has been told and will start it again. You will be told when there is a draft to read." : "The COO starts the writing. You will be told when there is a draft to read. Read the client's brief in the meantime.", primary: tab("brief", "Read the brief") },
          { title: stopped ? `${name} stopped: start it again` : `Your turn: write ${name}`, body: stopped ? `The ${t.name} tab says why it stopped. What was already written is kept.` : "Check the brief, then press Write. The draft goes to the specialist to read when it is done.", primary: open },
        );
      }
      const verb = f.kind === "formatting" ? "format the client's file" : f.kind === "slides" ? "build the slides" : `write ${name}`;
      return pair(
        "WORKER",
        {
          title: stopped ? `Your turn: start ${name} again` : `Your turn: ${verb}`,
          body: stopped ? `It stopped before it was finished. The ${t.name} tab says why. If it stops again, tell the COO.` : `Open the ${t.name} tab and press the button there. HQ makes the first draft, then you read it and correct it.`,
          primary: open,
          secondary: tab("brief", "Read the brief"),
        },
        { title: stopped ? `${name} stopped before it was finished` : `With ${who(f)}: ${f.kind === "formatting" ? "formatting the file" : f.kind === "slides" ? "building the slides" : `starting ${name}`}`, body: `They start it on their ${t.name} tab. You can start it yourself.`, primary: null, secondary: open },
      );
    }
    case "READY":
      return pair(
        "WORKER",
        { title: `Your turn: read the draft of ${name}`, body: `Download it and read it against ${AGAINST[f.kind]}. If it is right, send it to QA. If not, correct it in Word and upload your version.`, primary: tab(t.tab, "Read and send it"), secondary: tab(DOCS, "Upload my corrected version") },
        { title: `With ${who(f)}: reading the draft of ${name}`, body: "Nothing for you yet. It comes to QA when they send it. You can also read it and send it yourself.", secondary: open },
      );
    case "UNREADY":
      return pair(
        "WORKER",
        { title: `Your turn: correct the draft of ${name}`, body: `The ${t.name} tab shows what is not right yet. Download the draft, put those points right in Word, then upload your version. It goes to QA by itself.`, primary: tab(t.tab, "See what to correct"), secondary: tab(DOCS, "Upload my corrected version") },
        { title: `With ${who(f)}: correcting the draft of ${name}`, body: "Some checks did not pass, so the draft needs a person. It comes to QA when the corrected file is uploaded.", secondary: open },
      );
  }
}

/** A report HQ writes chapter by chapter. The specialist's chapters come first, then the COO's, then HQ's. */
function reportStep(f: NextFacts, r: ReportFacts): Pair {
  const openReport = tab("report", "Open Report");
  const doneLine = `${r.approved} of ${r.total} chapters approved.`;
  if (r.toFix.length) {
    const also = r.awaiting.length ? ` ${chapters(r.awaiting)} ${r.awaiting.length === 1 ? "waits" : "wait"} for your approval.` : "";
    return pair(
      "WORKER",
      { title: `Your turn: correct ${chapters(r.toFix)}`, body: `Download the draft, correct it in Word, then upload your version. The COO approves each chapter. ${doneLine}`, primary: tab(DOCS, "Open the chapters") },
      { title: `With ${who(f)}: correcting ${chapters(r.toFix)}`, body: `They correct each draft in Word and upload it for your approval.${also} ${doneLine}`, primary: r.awaiting.length ? tab(DOCS, `Approve ${chapters(r.awaiting)}`) : null, secondary: r.awaiting.length ? null : tab(DOCS, "Open the chapters") },
    );
  }
  if (r.awaiting.length) {
    return pair(
      "COO",
      { title: `With the COO: approving ${chapters(r.awaiting)}`, body: `Nothing for you to do. You will be told if anything has to change. ${doneLine}`, secondary: tab(DOCS, "Open the chapters") },
      { title: `Your turn: approve ${chapters(r.awaiting)}`, body: `Read each uploaded chapter, then approve it or send it back with a note. ${doneLine}`, primary: tab(DOCS, "Read and approve") },
    );
  }
  switch (r.run) {
    case "QUEUED":
    case "GENERATING":
    case "FETCHING_DATA":
    case "QUALITY_CHECK": {
      const checking = r.run === "QUALITY_CHECK";
      const title = checking ? "HQ is checking the complete report" : "HQ is writing the report";
      return pair(
        "HQ",
        { title, body: checking ? "It goes to QA by itself when it passes." : `You will be told when a chapter is ready to correct. ${doneLine}`, primary: tab("report", "Watch the progress") },
        { title, body: checking ? "It goes to QA by itself when it passes." : `Each chapter goes to the specialist when it is written. ${doneLine}`, primary: tab("report", "Watch the progress") },
      );
    }
    case null:
      return pair(
        "COO",
        { title: "Waiting for the office to start the report", body: "The COO starts the writing. You will be told when a chapter is ready to correct. Read the brief in the meantime.", primary: tab("brief", "Read the brief") },
        { title: "Your turn: start the report", body: "On the Report tab, approve how the study is done, then press Start. Each chapter goes to the specialist to correct.", primary: openReport },
      );
    case "COMPLETE":
      return pair(
        "COO",
        { title: "With the office: sending the report to QA", body: "Every chapter is approved. Nothing for you to do.", secondary: openReport },
        { title: "Your turn: send the report to QA", body: "Every chapter is approved and the complete report passed its checks.", primary: { kind: "move", to: "SUBMITTED", label: "Send to QA" }, secondary: openReport },
      );
    default: {
      const failed = r.run === "QUALITY_FAILED";
      return pair(
        "COO",
        { title: failed ? "The office is looking at the complete report" : "The writing has stopped", body: "The COO has to act on it. You will be told when there is something for you.", secondary: openReport },
        { title: failed ? "Your turn: the complete report did not pass its checks" : "Your turn: the report has stopped", body: r.runDetail ?? (failed ? "The Report tab shows what failed and in which chapter." : "The Report tab says why, and how to carry it on."), primary: openReport },
      );
    }
  }
}

function working(f: NextFacts): Pair {
  // A report's data request is on its Report tab; on other work it is on the page, under this card.
  const onReport = f.kind === "report";
  const see = onReport ? "" : " They are just below.";
  if (f.dataPause === "OPEN") {
    return pair(
      "CLIENT",
      { title: "Waiting for the client's files", body: "The client was asked for them and the deadline is paused. You will be told when they arrive.", secondary: onReport ? tab("report", "See what was asked") : null },
      { title: "Waiting for the client's files", body: "The client was asked for them and the deadline is paused.", primary: tab("report", "See what was asked"), secondary: tab("messages", "Message the client") },
    );
  }
  if (f.dataPause === "SUBMITTED") {
    return pair(
      "WORKER",
      { title: "Your turn: check the client's files", body: `The client sent what was asked for. Check that the files are right, then accept them so the work carries on.${see}`, primary: onReport ? tab("report", "Check the files") : null },
      { title: `With ${who(f)}: checking the client's files`, body: "The client sent what was asked for. You can check them too.", primary: tab("report", "Check the files") },
    );
  }
  if (f.kind === "report" && f.report) return reportStep(f, f.report);

  const missing = f.parts.filter((p) => p.file === "NONE" || p.file === "RETURNED");
  if (f.parts.length && !missing.length) {
    // Everything is in but the project did not move (EC-00065, 66 and 67).
    const names = namesInWords(f.parts.map((p) => p.title));
    return pair(
      "COO",
      { title: "With the office: sending your work to QA", body: `${names} ${f.parts.length === 1 ? "is" : "are"} in. Nothing for you to do.`, secondary: tab(DOCS, "Open Documents") },
      { title: `Your turn: send ${names} to QA`, body: "The finished work is uploaded. QA reads it next, and it goes to the client once QA approves it.", primary: { kind: "move", to: "SUBMITTED", label: "Send to QA" }, secondary: tab(DOCS, "Open Documents") },
    );
  }
  return partStep(f, partNow(f) ?? { title: "the work", file: "NONE", draft: null });
}

/** The part the card is about. The specialist's own comes first: they are never told to wait while something is theirs to do. */
function partNow(f: NextFacts): WorkPart | undefined {
  const missing = f.parts.filter((p) => p.file === "NONE" || p.file === "RETURNED");
  const turn = (t: Turn) => missing.find((p) => partStep(f, p).turn === t);
  return turn("WORKER") ?? turn("COO") ?? missing[0];
}

function decide(f: NextFacts): Pair {
  const qa: NextButton = { kind: "link", href: `/admin/qa/${encodeURIComponent(f.code)}`, label: "Open the QA review" };
  const notYet = { title: "Not started yet", body: "The office is preparing this project. You will be told when it is ready for you." };

  if (f.ownTab && !["CANCELLED", "REFUNDED", "COMPLETED"].includes(f.status)) {
    return pair("COO", notYet, { title: `Next step: the ${f.ownTab.label} tab`, body: `Everything for this order is done on its ${f.ownTab.label} tab.`, primary: tab(f.ownTab.tab, `Open ${f.ownTab.label}`) });
  }
  if (f.builtOn && !["NEW", "CANCELLED", "REFUNDED", "COMPLETED", "DELIVERED", "APPROVED", "BALANCE_VERIFIED"].includes(f.status)) {
    return pair("WORKER", { title: `These slides are built on ${f.builtOn}`, body: "Build them on that report's Presentation tab. This order follows by itself.", primary: { kind: "link", href: `/worker/projects/${encodeURIComponent(f.builtOn)}?tab=presentation`, label: `Open ${f.builtOn}` } }, { title: `These slides are built on ${f.builtOn}`, body: "The report's specialist builds them there, and this order follows by itself.", primary: { kind: "link", href: `/admin/projects/${encodeURIComponent(f.builtOn)}?tab=presentation`, label: `Open ${f.builtOn}` } });
  }

  switch (f.status) {
    case "NEW":
      if (f.downpaymentStatus === "Paid") return pair("CFO", notYet, { title: "Waiting for finance to confirm the downpayment", body: "The client says they have paid. Work starts once the money is confirmed.", primary: tab("financials", "Open Financials") });
      return pair("CLIENT", notYet, { title: "Waiting for the client's downpayment", body: "Nothing to do until the client pays. The project moves on by itself when they pay online.", primary: null, secondary: tab("financials", "Open Financials") });
    case "DOWNPAYMENT_VERIFIED":
      return pair("COO", notYet, {
        title: "Your turn: confirm the brief",
        body: f.briefMissing ? `${f.briefMissing}. Add what is missing, then confirm it.` : "Check that the brief has what a specialist needs, then confirm it.",
        primary: f.briefMissing ? tab("requirements", "Open the brief") : { kind: "move", to: "REQUIREMENTS_CONFIRMED", label: "Confirm the brief" },
        secondary: f.briefMissing ? null : tab("requirements", "Read the brief"),
      });
    case "REQUIREMENTS_CONFIRMED":
      return pair("COO", notYet, { title: "Your turn: choose a specialist", body: "The brief is confirmed. Nobody is working on this yet.", primary: { kind: "link", href: `/admin/projects/${encodeURIComponent(f.code)}/assign`, label: "Choose a specialist" } });
    case "ASSIGNED":
      return pair(
        "WORKER",
        { title: "Your turn: accept this project", body: "Read the brief, then accept it to start. The deadline is already running.", primary: { kind: "accept", label: "Accept this project" }, secondary: tab("brief", "Read the brief") },
        { title: `Waiting for ${f.workerName ?? "the specialist"} to accept`, body: "They were told. If they cannot take it, choose someone else.", primary: null, secondary: { kind: "link", href: `/admin/projects/${encodeURIComponent(f.code)}/assign`, label: "Choose someone else" } },
      );
    case "IN_PROGRESS":
    case "REVISION_NEEDED":
      return working(f);
    case "AWAITING_CLIENT_INPUT":
      return pair(
        "CLIENT",
        { title: "Waiting for the client", body: "The office asked the client for something and the deadline is paused. You will be told when to carry on.", secondary: tab("brief", "Read the brief") },
        { title: "Waiting for the client", body: "The deadline is paused. When the client has answered, resume the work.", primary: { kind: "move", to: "IN_PROGRESS", label: "Resume the work" }, secondary: tab("messages", "Message the client") },
      );
    case "SUBMITTED":
    case "IN_QA_REVIEW": {
      const started = f.status === "IN_QA_REVIEW";
      return pair(
        "COO",
        { title: "With QA", body: "Your work is being reviewed. Nothing to do now: you will be told if it is approved or sent back.", secondary: tab(DOCS, "See what was sent") },
        { title: started ? `In QA${f.reviewerName ? ` with ${f.reviewerName}` : ""}: finish the review` : "Your turn: review it in QA", body: "Read the finished work, tick the checks, then approve it or send it back with a note.", primary: { ...qa, label: started ? "Continue the QA review" : "Open the QA review" } },
      );
    }
    case "APPROVED":
      if (f.balanceStatus === "Paid") return pair("CFO", { title: "Approved", body: "QA approved your work. It goes to the client once their payment is confirmed." }, { title: "Waiting for finance to confirm the balance", body: "The client says they have paid. The work goes to them once the money is confirmed.", primary: tab("financials", "Open Financials") });
      return pair("CLIENT", { title: "Approved: waiting for the client's balance", body: "QA approved your work, and you are done for now. It goes to the client when they pay the balance." }, { title: "Waiting for the client's balance", body: "QA approved the work. It goes to the client by itself when they pay. HQ reminds them.", primary: null, secondary: tab("messages", "Message the client") });
    case "BALANCE_VERIFIED":
      if (f.approvalMissing.length) return pair("COO", { title: "Approved", body: "QA approved your work. The office is getting the author's approval before it goes out." }, { title: `Your turn: record the author's approval of ${namesInWords(f.approvalMissing)}`, body: "A journal paper cannot be released until its author has approved it. Record who approved it on the Papers tab, then release it on the Documents tab.", primary: tab("papers", "Record the approval"), secondary: tab(DOCS, "Open Documents") });
      return pair("COO", { title: "Approved", body: "QA approved your work. The office is sending it to the client." }, { title: "Your turn: release the finished work", body: "It is approved and paid, but the client does not have it yet. Release it on the Documents tab.", primary: tab(DOCS, "Open Documents") });
    case "DELIVERED":
      return pair("NOBODY", { title: "Delivered", body: "The client has the work. If their supervisor asks for changes, you will be told." }, { title: "Delivered: the client has the work", body: "It is closed by itself after 30 quiet days. Close it now if the client is happy, or open a correction round if their supervisor asks for changes.", primary: null, secondary: { kind: "move", to: "COMPLETED", label: "Mark as completed" } });
    case "SUPERVISOR_CORRECTIONS": {
      const t = f.correctionWaiting ? tab("corrections", "See the corrections") : tab(DOCS, "Open Documents");
      const waiting = f.parts.some((p) => p.file === "WAITING");
      if (waiting) return pair("COO", { title: "With the office: your corrected version", body: "They read it, then send it to the client. You will be told if anything else is needed.", secondary: tab(DOCS, "Open Documents") }, { title: "Your turn: release the corrected version", body: "The specialist uploaded the supervisor's corrections. Read them, then release the new version to the client.", primary: tab(DOCS, "Open Documents") });
      return pair("WORKER", { title: "Your turn: the supervisor's corrections", body: "Make each change the supervisor asked for in Word, then upload the corrected version.", primary: t, secondary: f.correctionWaiting ? tab(DOCS, "Upload the corrected version") : null }, { title: `With ${who(f)}: the supervisor's corrections`, body: "They upload the corrected version, then you release it to the client.", secondary: tab(DOCS, "Open Documents") });
    }
    case "COMPLETED":
      return pair("NOBODY", { title: "Completed", body: "This project is finished. Nothing is left to do." }, { title: "Completed", body: "This project is finished. Nothing is left to do." });
    case "ON_HOLD":
      return pair("COO", { title: "On hold", body: "The office has paused this project. Do not carry on until you are told." }, { title: "On hold", body: "The project is paused. Resume it when the reason for the hold is settled." });
    case "DISPUTED":
      return pair("COO", { title: "Stopped for now", body: "The office is settling something with the client. Do not carry on until you are told." }, { title: "In dispute", body: "Settle it with the client first. Then change the status to carry the work on." });
    case "CANCELLED":
    case "REFUNDED":
      return pair("NOBODY", { title: "Cancelled", body: "This project was cancelled. Nothing is left to do." }, { title: f.status === "REFUNDED" ? "Refunded" : "Cancelled", body: "Nothing is left to do here." });
  }
}

/** The road from here to delivery. A step the order does not have (a balance already paid) is left out. */
export function journey(f: NextFacts): JourneyStep[] {
  const owes = !f.isProBono && f.balanceStatus !== "Verified";
  const chaptersNow = f.kind === "report" && f.report;
  const labels = [
    { key: "start", label: "Paid and assigned" },
    { key: "write", label: f.kind === "formatting" ? "Format the file" : chaptersNow ? "Write the chapters" : f.kind === "slides" ? "Build the slides" : "Write the work" },
    ...(f.kind === "plain" ? [] : [{ key: "read", label: chaptersNow ? "Correct and approve" : "Read and correct" }]),
    { key: "qa", label: "QA review" },
    ...(owes || f.status === "APPROVED" ? [{ key: "balance", label: "Balance paid" }] : []),
    { key: "done", label: "Delivered" },
  ];
  const inWork = (): string => {
    if (f.kind === "plain") return "write";
    if (chaptersNow) return f.report!.toFix.length || f.report!.awaiting.length || f.report!.approved > 0 ? "read" : "write";
    const p = partNow(f);
    return p && (p.draft === "RUNNING" || (p.file === "NONE" && (p.draft === "NOT_STARTED" || p.draft === "STOPPED"))) ? "write" : "read";
  };
  const at =
    ["NEW", "DOWNPAYMENT_VERIFIED", "REQUIREMENTS_CONFIRMED", "ASSIGNED"].includes(f.status) ? "start"
    : ["SUBMITTED", "IN_QA_REVIEW"].includes(f.status) ? "qa"
    : f.status === "APPROVED" ? "balance"
    : ["BALANCE_VERIFIED", "DELIVERED", "SUPERVISOR_CORRECTIONS", "COMPLETED"].includes(f.status) ? "done"
    : inWork();
  const i = labels.findIndex((l) => l.key === at);
  const finished = f.status === "DELIVERED" || f.status === "COMPLETED";
  return labels.map((l, n) => ({ label: l.label, state: n < i || (finished && n === i) ? "done" : n === i ? "now" : "next" }));
}

export function nextAction(f: NextFacts): NextAction {
  const p = decide(f);
  if (f.approvalMissing.length && ["SUBMITTED", "IN_QA_REVIEW", "APPROVED"].includes(f.status)) {
    p.staff.body += `\n\nAlso needed before it can go out: the author's approval of ${namesInWords(f.approvalMissing)}. Record it on the Papers tab.`;
    p.staff.secondary = tab("papers", "Record the author's approval");
  }
  if (f.returnNote && p.worker.yours) p.worker.body += `\n\nWhat to change: ${f.returnNote}`;
  if (f.slidesOwed && (f.status === "IN_PROGRESS" || f.status === "REVISION_NEEDED")) {
    p.worker.body += "\n\nThis order also needs defence slides. Build them on the Presentation tab.";
    if (!p.worker.yours) p.worker.secondary = tab("presentation", "Open Presentation");
  }
  return { ...p, steps: ["CANCELLED", "REFUNDED"].includes(f.status) || f.ownTab ? [] : journey(f) };
}

/** The chip on the admin's project list. */
export const TURN_LABEL: Record<Turn, string> = {
  WORKER: "Specialist",
  COO: "Office",
  CFO: "Finance",
  CLIENT: "Client",
  HQ: "HQ is writing",
  NOBODY: "Nobody",
};
