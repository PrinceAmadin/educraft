/**
 * Correction Arm, Phase 2: the staff view of the client's corrections (worker
 * page and the founder's / COO's project page): each submission with what HQ
 * read from each input and the separate items. Never sent to the client.
 */
import { db } from "@/lib/db";
import { ITEM_TEXT, asReading, inputCodes, sourceInWords, type Confidence, type ItemKind, type ItemRoute, type Reading } from "@/lib/corrections/items";
import { REVIEW_TEXT, asProposal, asStatus, editSpan, type EditSpan, type ItemStatus, type Proposal } from "@/lib/corrections/proposals";
import type { AddedSection } from "@/lib/quality/upload-fix";
import { listSentCorrections, type CorrectionSubmissionView } from "./intake";
import { READ_ACTIVE, ourChapters, type HeldChapter } from "./reading";

export interface StaffItemView {
  id: string;
  chapter: number | null;
  anchor: string | null;
  anchorFound: boolean;
  locationNote: string | null;
  supervisorSaid: string;
  interpretation: string;
  kind: ItemKind;
  kindLabel: string;
  route: ItemRoute;
  routeLabel: string;
  flagForCoo: boolean;
  confidence: Confidence;
  sources: { code: string; words: string }[];
  /** Phase 3 */
  status: ItemStatus;
  statusLabel: string;
  proposal: OpsView | null;
  proposalNote: string | null;
  /** What was approved (the proposal, or the worker's own edit). */
  final: OpsView | null;
  workerHint: string | null;
  decision: { by: string | null; at: string | null; note: string | null } | null;
  question: { text: string; askedAt: string | null; answer: string | null; answeredAt: string | null } | null;
}

/** A set of edits as the panel shows them: each with the paragraph it changes. */
export interface OpsView {
  rationale: string;
  edits: { find: string; replace: string; span: EditSpan | null }[];
  sections: AddedSection[];
  /** Our chapter changed since: the edits may no longer apply. */
  stale: boolean;
}

export interface StaffReadingView {
  /** null: never read (sent before Phase 2). */
  status: "PENDING" | "READING" | "ITEMISING" | "PROPOSING" | "DONE" | "FAILED" | null;
  active: boolean;
  note: string | null;
  error: string | null;
  finishedAt: string | null;
  /** Per input id: its code (W1) and what was read from it, in a few words. */
  inputs: Record<string, { code: string; summary: string | null }>;
  items: StaffItemView[];
  /** Chapters we hold approved text of (where a correction can be placed). */
  chapters: number[];
}

export type StaffSubmissionView = CorrectionSubmissionView & { reading: StaffReadingView };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What was read from one input, in a few words (null: nothing to say, e.g. a typed note). */
export function readingSummary(r: Reading | null): string | null {
  if (!r) return null;
  switch (r.type) {
    case "word": {
      const parts = [
        r.comments.length ? plural(r.comments.length, "comment") : "",
        r.changes.length ? plural(r.changes.length, "tracked change") : "",
        r.differences.length ? plural(r.differences.length, "edit without tracking", "edits without tracking") : "",
      ].filter(Boolean);
      return parts.length ? `Read: ${parts.join(", ")}` : "No comments, tracked changes or edits found";
    }
    case "marks":
      return r.marks.length ? `Read: ${plural(r.marks.length, "mark")}${r.marks.some((m) => m.confidence === "low") ? " (some hard to read)" : ""}` : "No marks found";
    case "voice_waiting":
      return "Not transcribed yet: listen to it";
    case "skipped":
      return `Not read: ${r.reason}`;
    default:
      return null;
  }
}

const STATUSES = new Set(["PENDING", "READING", "ITEMISING", "PROPOSING", "DONE", "FAILED"]);

function opsView(p: Proposal | null, held: HeldChapter | undefined): OpsView | null {
  if (!p) return null;
  const edits = p.edits.map((e) => ({ find: e.find, replace: e.replace, span: held ? editSpan(held.text, e.find) : null }));
  return { rationale: p.rationale, edits, sections: p.sections, stale: !held || held.versionId !== p.baseVersionId || edits.some((e) => !e.span) };
}

export async function listStaffCorrections(projectDbId: string): Promise<StaffSubmissionView[]> {
  const subs = await listSentCorrections(projectDbId);
  if (!subs.length) return [];
  const rows = await db.correctionSubmission.findMany({
    where: { id: { in: subs.map((s) => s.id) } },
    select: {
      id: true,
      readStatus: true,
      readNote: true,
      readError: true,
      readFinishedAt: true,
      inputs: { select: { id: true, kind: true, extracted: true }, orderBy: { createdAt: "asc" } },
      items: { orderBy: { position: "asc" } },
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Our chapter texts, for the before/after of each proposed edit (only when there is one to show).
  const held = rows.some((r) => r.items.some((it) => it.proposal || it.finalEdits || it.status === "NEEDS_WRITING")) ? await ourChapters(projectDbId).catch(() => []) : [];
  const heldBy = new Map(held.map((c) => [c.number, c]));
  const chapters = held.map((c) => c.number);
  return subs.map((s) => {
    const row = byId.get(s.id);
    const codes = inputCodes((row?.inputs ?? []).map((i) => ({ id: i.id, kind: i.kind as never })));
    const inputs: StaffReadingView["inputs"] = {};
    for (const i of row?.inputs ?? []) inputs[i.id] = { code: codes.get(i.id) ?? "", summary: readingSummary(asReading(i.extracted)) };
    const status = row?.readStatus && STATUSES.has(row.readStatus) ? (row.readStatus as StaffReadingView["status"]) : null;
    return {
      ...s,
      reading: {
        status,
        active: status != null && READ_ACTIVE.includes(status),
        note: row?.readNote ?? null,
        error: row?.readError ?? null,
        finishedAt: row?.readFinishedAt?.toISOString() ?? null,
        inputs,
        chapters,
        items: (row?.items ?? []).map((it) => {
          const kind = it.kind as ItemKind;
          const route = it.route as ItemRoute;
          const sources = Array.isArray(it.sources) ? (it.sources as unknown[]).filter((x): x is string => typeof x === "string") : [];
          return {
            id: it.id,
            chapter: it.chapterNumber,
            anchor: it.anchor,
            anchorFound: it.anchorFound,
            locationNote: it.locationNote,
            supervisorSaid: it.supervisorSaid,
            interpretation: it.interpretation,
            kind,
            kindLabel: ITEM_TEXT.kind[kind] ?? it.kind,
            route,
            routeLabel: ITEM_TEXT.route[route] ?? it.route,
            flagForCoo: it.flagForCoo,
            confidence: (["high", "medium", "low"].includes(it.confidence) ? it.confidence : "medium") as Confidence,
            sources: sources.map((code) => ({ code, words: sourceInWords(code) })),
            status: asStatus(it.status),
            statusLabel: REVIEW_TEXT.status[asStatus(it.status)],
            proposal: opsView(asProposal(it.proposal), it.chapterNumber != null ? heldBy.get(it.chapterNumber) : undefined),
            proposalNote: it.proposalNote,
            final: opsView(asProposal(it.finalEdits), it.chapterNumber != null ? heldBy.get(it.chapterNumber) : undefined),
            workerHint: it.workerHint,
            decision: it.decidedAt ? { by: it.decidedByName, at: it.decidedAt.toISOString(), note: it.decisionNote } : null,
            question: it.clientQuestion ? { text: it.clientQuestion, askedAt: it.askedAt?.toISOString() ?? null, answer: it.clientAnswer, answeredAt: it.answeredAt?.toISOString() ?? null } : null,
          };
        }),
      },
    };
  });
}
