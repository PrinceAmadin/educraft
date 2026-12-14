/**
 * Correction Arm, Phase 2: the staff view of the client's corrections (worker
 * page and the founder's / COO's project page): each submission with what HQ
 * read from each input and the separate items. Never sent to the client.
 */
import { db } from "@/lib/db";
import { ITEM_TEXT, asReading, inputCodes, sourceInWords, type Confidence, type ItemKind, type ItemRoute, type Reading } from "@/lib/corrections/items";
import { listSentCorrections, type CorrectionSubmissionView } from "./intake";
import { READ_ACTIVE } from "./reading";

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
}

export interface StaffReadingView {
  /** null: never read (sent before Phase 2). */
  status: "PENDING" | "READING" | "ITEMISING" | "DONE" | "FAILED" | null;
  active: boolean;
  note: string | null;
  error: string | null;
  finishedAt: string | null;
  /** Per input id: its code (W1) and what was read from it, in a few words. */
  inputs: Record<string, { code: string; summary: string | null }>;
  items: StaffItemView[];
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

const STATUSES = new Set(["PENDING", "READING", "ITEMISING", "DONE", "FAILED"]);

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
          };
        }),
      },
    };
  });
}
