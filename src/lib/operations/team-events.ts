/**
 * The hand-overs shown between the messages of a team thread. Pure: they are read from the status log and
 * the version history HQ already keeps, so every project has its story from the first day.
 */

import type { ProjectStatus } from "@prisma/client";

export interface TeamEvent {
  id: string;
  at: Date;
  event: string;
  body: string;
}

export interface StatusStep {
  id: string;
  fromStatus: ProjectStatus;
  toStatus: ProjectStatus;
  notes: string | null;
  at: Date;
}

export interface VersionStep {
  id: string;
  title: string;
  /** WORKER, ADMIN, or SYSTEM for HQ's own draft. */
  role: string;
  status: string;
  reviewNote: string | null;
  at: Date;
  reviewedAt: Date | null;
}

const STATUS_EVENT: Partial<Record<ProjectStatus, string>> = {
  ASSIGNED: "Given to the specialist",
  SUBMITTED: "Sent to QA",
  IN_QA_REVIEW: "QA started reading it",
  REVISION_NEEDED: "Sent back",
  APPROVED: "Approved in QA",
  AWAITING_CLIENT_INPUT: "Waiting for the client",
  DELIVERED: "Delivered to the client",
  SUPERVISOR_CORRECTIONS: "The supervisor asked for corrections",
  COMPLETED: "Completed",
  ON_HOLD: "Put on hold",
  CANCELLED: "Cancelled",
};

/** Two records of one return are written moments apart. */
const SAME_MOMENT_MS = 2 * 60_000;

export function teamEvents(log: readonly StatusStep[], versions: readonly VersionStep[]): TeamEvent[] {
  const out: TeamEvent[] = [];
  for (const l of log) {
    const event = l.toStatus === "IN_PROGRESS" ? (l.fromStatus === "ASSIGNED" ? "Accepted: work started" : "Work resumed") : STATUS_EVENT[l.toStatus];
    // Only the note on returned work is written for the specialist. Every other note stays with the office.
    if (event) out.push({ id: `status:${l.id}`, at: l.at, event, body: l.toStatus === "REVISION_NEEDED" ? (l.notes ?? "") : "" });
  }
  for (const v of versions) {
    if (v.role === "SYSTEM") continue;
    out.push({ id: `version:${v.id}`, at: v.at, event: `${v.title} uploaded by the ${v.role === "WORKER" ? "specialist" : "office"}`, body: "" });
    if (v.status !== "RETURNED" || !v.reviewedAt) continue;
    const told = log.some((l) => l.toStatus === "REVISION_NEEDED" && Math.abs(l.at.getTime() - v.reviewedAt!.getTime()) < SAME_MOMENT_MS && (!v.reviewNote || (l.notes ?? "").includes(v.reviewNote)));
    if (!told) out.push({ id: `returned:${v.id}`, at: v.reviewedAt, event: `${v.title} sent back`, body: v.reviewNote ?? "" });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
