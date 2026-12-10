/**
 * Who may move a questionnaire where, pure (npm run check:questionnaire).
 *
 *   DRAFT ──submit──▶ SUBMITTED ──approve & send──▶ SENT ──client approves──▶ FINAL
 *     ▲                  │                            │                       │ (online)
 *     └──── return ──────┘                            └─ corrections ─▶ CORRECTIONS
 *                                                                          │ edit/revise
 *                                                       (new version) ◀────┘ → DRAFT
 *   FINAL ──open──▶ COLLECTING ──close──▶ CLOSED   (online only)
 *
 * The writer is the assigned specialist; the COO and the founder are approvers
 * and may do everything the writer does. The client speaks for the supervisor;
 * an approver may record the supervisor's answer for them (it often comes on
 * WhatsApp). A version that reached the client is never overwritten: the first
 * edit after corrections writes the next version.
 */

import type { QuestionnaireFormat, QuestionnaireStatus } from "@prisma/client";

export type QuestionnaireActor = "writer" | "approver" | "client";

export type QuestionnaireAction =
  | "save"
  | "revise"
  | "submit"
  | "return"
  | "approve_send"
  | "client_approve"
  | "client_changes"
  | "open"
  | "close";

interface Rule {
  from: QuestionnaireStatus[];
  to: QuestionnaireStatus | null;
  actors: QuestionnaireActor[];
  formats?: QuestionnaireFormat[];
}

const DRAFTED: QuestionnaireFormat[] = ["PRINTED", "ONLINE"];

export const QUESTIONNAIRE_RULES: Record<QuestionnaireAction, Rule> = {
  // Saving or revising keeps a draft a draft; after corrections it starts the next version as a draft.
  save: { from: ["DRAFT", "CORRECTIONS"], to: "DRAFT", actors: ["writer", "approver"], formats: DRAFTED },
  revise: { from: ["DRAFT", "CORRECTIONS"], to: "DRAFT", actors: ["writer", "approver"], formats: DRAFTED },
  submit: { from: ["DRAFT"], to: "SUBMITTED", actors: ["writer", "approver"], formats: DRAFTED },
  return: { from: ["SUBMITTED"], to: "DRAFT", actors: ["approver"], formats: DRAFTED },
  approve_send: { from: ["SUBMITTED"], to: "SENT", actors: ["approver"], formats: DRAFTED },
  client_approve: { from: ["SENT"], to: "FINAL", actors: ["client", "approver"], formats: DRAFTED },
  client_changes: { from: ["SENT"], to: "CORRECTIONS", actors: ["client", "approver"], formats: DRAFTED },
  open: { from: ["FINAL"], to: "COLLECTING", actors: ["approver", "writer"], formats: ["ONLINE"] },
  close: { from: ["COLLECTING"], to: "CLOSED", actors: ["approver", "writer"], formats: ["ONLINE"] },
};

export type TransitionCheck = { ok: true; to: QuestionnaireStatus } | { ok: false; reason: string };

export function canDo(action: QuestionnaireAction, q: { status: QuestionnaireStatus; format: QuestionnaireFormat }, actor: QuestionnaireActor): TransitionCheck {
  const rule = QUESTIONNAIRE_RULES[action];
  if (rule.formats && !rule.formats.includes(q.format)) return { ok: false, reason: QUESTIONNAIRE_REFUSALS.format(q.format) };
  if (!rule.actors.includes(actor)) return { ok: false, reason: QUESTIONNAIRE_REFUSALS.actor };
  if (!rule.from.includes(q.status)) return { ok: false, reason: QUESTIONNAIRE_REFUSALS.status(q.status) };
  return { ok: true, to: rule.to ?? q.status };
}

/** The version an edit writes: the next one when the current one went to the client. Pure. */
export function versionToWrite(q: { status: QuestionnaireStatus; currentVersion: number }): number {
  return q.status === "CORRECTIONS" ? q.currentVersion + 1 : q.currentVersion;
}

/** Chapter 3 may start once the instrument is settled. A client's own instrument never holds anything. */
export function questionnaireReady(q: { status: QuestionnaireStatus; format: QuestionnaireFormat } | null): boolean {
  if (!q || q.format === "CLIENT_SUPPLIED") return true;
  return q.format === "PRINTED" ? q.status === "FINAL" : q.status === "CLOSED";
}

/** Waiting on the client or their supervisor (or respondents): the deadline clock stops. */
export function questionnaireStopsClock(q: { status: QuestionnaireStatus; format: QuestionnaireFormat } | null): boolean {
  if (!q || q.format === "CLIENT_SUPPLIED") return false;
  return q.status === "SENT" || q.status === "CORRECTIONS" || q.status === "COLLECTING";
}

/** The version the client sees: the sent one, never a draft the specialist is still writing. */
export function clientVisible(q: { status: QuestionnaireStatus }): boolean {
  return q.status === "SENT" || q.status === "CORRECTIONS" || q.status === "FINAL" || q.status === "COLLECTING" || q.status === "CLOSED";
}

export const QUESTIONNAIRE_REFUSALS = {
  actor: "You cannot do that with this questionnaire.",
  format: (f: QuestionnaireFormat) =>
    f === "CLIENT_SUPPLIED" ? "This study uses the client's own questionnaire, so there is nothing to write or send." : "That only applies to an online form.",
  status: (s: QuestionnaireStatus) => `Not while the questionnaire is ${STATUS_TEXT[s].toLowerCase()}.`,
} as const;

/** One wording per status, for staff and the client. */
export const STATUS_TEXT: Record<QuestionnaireStatus, string> = {
  DRAFT: "Being written",
  SUBMITTED: "Waiting for approval",
  SENT: "With the client's supervisor",
  CORRECTIONS: "Corrections to make",
  FINAL: "Approved by the supervisor",
  COLLECTING: "Collecting responses",
  CLOSED: "Responses closed",
};

// ─── Printed ⇄ Online (10 Dec 2026, founder) ────────────────────────────────
//
// The items are the same whichever way respondents answer, so a switch writes
// no new version and needs no new supervisor approval. It only changes what
// happens after the supervisor approves: Printed is settled there; Online is
// opened, collected and closed. A form that people have already answered, or
// whose data has been asked for, keeps its format.

export type SwitchableFormat = "PRINTED" | "ONLINE";

export interface SwitchFacts {
  /** HQ is writing a version right now. */
  drafting: boolean;
  /** Answers already given on the online form. */
  responses: number;
  /** The report has asked for its data (a data request that is not cancelled). */
  dataRequested: boolean;
}

export const SWITCH_REFUSALS = {
  clientOwn: "This study uses the client's own questionnaire, so there is nothing to switch.",
  same: (to: SwitchableFormat) => (to === "ONLINE" ? "It is already an online form." : "It is already a printed questionnaire."),
  drafting: "It is being written right now. Wait a minute.",
  closed: "The form is closed and its answers are the study's data, so it stays an online form.",
  answered: (n: number) => `${n} ${n === 1 ? "person has" : "people have"} already answered the form. Close it to keep their answers as the data; it cannot become a printed questionnaire now.`,
  dataRequested: "The report has already asked for its data, so the way it is collected can no longer change.",
} as const;

export function canSwitchFormat(
  q: { status: QuestionnaireStatus; format: QuestionnaireFormat },
  to: SwitchableFormat,
  actor: QuestionnaireActor,
  facts: SwitchFacts,
): { ok: true } | { ok: false; reason: string } {
  if (q.format === "CLIENT_SUPPLIED") return { ok: false, reason: SWITCH_REFUSALS.clientOwn };
  if (actor === "client") return { ok: false, reason: QUESTIONNAIRE_REFUSALS.actor };
  if (q.format === to) return { ok: false, reason: SWITCH_REFUSALS.same(to) };
  if (facts.drafting) return { ok: false, reason: SWITCH_REFUSALS.drafting };
  if (q.status === "CLOSED") return { ok: false, reason: SWITCH_REFUSALS.closed };
  if (q.status === "COLLECTING" && facts.responses > 0) return { ok: false, reason: SWITCH_REFUSALS.answered(facts.responses) };
  if (facts.dataRequested) return { ok: false, reason: SWITCH_REFUSALS.dataRequested };
  return { ok: true };
}

export interface SwitchEffects {
  /** The status after the switch (an open form with no answers goes back to approved). */
  status: QuestionnaireStatus;
  /** Switch the public link off. */
  clearLink: boolean;
  /** An approved questionnaire becomes an online form to collect: the delivery clock waits again. */
  pauseClock: boolean;
  /** An approved online form becomes printed: settled now, the clock moves on. */
  settleClock: boolean;
}

/** What a switch the rules allow does. Pure. */
export function switchEffects(q: { status: QuestionnaireStatus; format: QuestionnaireFormat }, to: SwitchableFormat): SwitchEffects {
  const approved = q.status === "FINAL" || q.status === "COLLECTING";
  return {
    status: q.status === "COLLECTING" ? "FINAL" : q.status,
    clearLink: q.format === "ONLINE",
    pauseClock: to === "ONLINE" && q.status === "FINAL",
    settleClock: to === "PRINTED" && approved,
  };
}
