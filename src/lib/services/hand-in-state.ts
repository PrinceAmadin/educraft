/**
 * Whether HQ's draft of a document can be sent on as it is, and what happened to it if it was already
 * handed in. Read by the Papers, Entrepreneurship and Presentation tabs of both sides.
 */

import type { ProjectStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { isFinishedWork } from "@/lib/deliverables";
import { canSubmitDeliverable, whySubmitClosed } from "@/lib/services/deliverables";
import { subOrderDeliverableKey } from "@/lib/presentation/sub-order";
import type { HandInState } from "@/lib/operations/hand-in";

/** `writtenAt`: when HQ finished its draft. A draft written since the last version was sent back or released is a new one. */
export async function handInStates(projectDbId: string, wanted: readonly { key: string; writtenAt: Date | string | null }[]): Promise<Record<string, HandInState>> {
  if (!wanted.length) return {};
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      status: true,
      deliverables: { where: { key: { in: wanted.map((w) => w.key) }, archivedAt: null }, select: { key: true, kind: true, title: true, versions: { orderBy: { version: "desc" }, select: { status: true, reviewNote: true, createdAt: true, reviewedAt: true } } } },
    },
  });
  if (!project) return {};
  const out: Record<string, HandInState> = {};
  for (const { key, writtenAt } of wanted) {
    const d = project.deliverables.find((x) => x.key === key);
    out[key] = stateOf(d, key, project.status, writtenAt ? new Date(writtenAt) : null);
  }
  return out;
}

function stateOf(d: { kind: string; key: string; title: string; versions: { status: string; reviewNote: string | null; createdAt: Date; reviewedAt: Date | null }[] } | undefined, key: string, status: ProjectStatus, writtenAt: Date | null): HandInState {
  let latest = d?.versions.find((v) => v.status !== "SUPERSEDED");
  if (latest?.status === "SUBMITTED") return { state: "WAITING", reason: null };
  if (latest && writtenAt && writtenAt > (latest.reviewedAt ?? latest.createdAt)) latest = undefined;
  if (latest?.status === "RELEASED") return { state: "RELEASED", reason: null };
  // A document the project page has not created yet is the same as one nobody has sent.
  const finished = isFinishedWork(d ?? { kind: key === "final" ? "FINAL" : "OTHER", key });
  const kind = finished ? "FINAL" : "OTHER";
  if (!canSubmitDeliverable(kind, status) || (finished && status === "SUPERVISOR_CORRECTIONS")) return { state: "CLOSED", reason: whySubmitClosed(kind, status) };
  return latest?.status === "RETURNED" ? { state: "RETURNED", reason: latest.reviewNote } : { state: "OPEN", reason: null };
}

/** The document each deck belongs to: the order that paid for it, the combo's own slides, or a slides-only order. */
export async function deckHandInStates(projectDbId: string, decks: readonly { deckNumber: number; order: { id: string } | null; completedAt: string | null }[]): Promise<Record<number, HandInState>> {
  if (!decks.length) return {};
  const slides = await db.projectDeliverable.findUnique({ where: { projectId_key: { projectId: projectDbId, key: "slides" } }, select: { id: true } });
  const keyOf = (d: { order: { id: string } | null }) => (d.order ? subOrderDeliverableKey(d.order.id) : slides ? "slides" : "final");
  const states = await handInStates(projectDbId, decks.map((d) => ({ key: keyOf(d), writtenAt: d.completedAt })));
  return Object.fromEntries(decks.map((d) => [d.deckNumber, states[keyOf(d)]]));
}

/** Each paper of a publication order, by number. */
export async function paperHandInStates(projectDbId: string, papers: readonly { paper: number; completedAt: string | null }[]): Promise<Record<number, HandInState>> {
  const states = await handInStates(projectDbId, papers.map((p) => ({ key: `paper${p.paper}`, writtenAt: p.completedAt })));
  return Object.fromEntries(papers.map((p) => [p.paper, states[`paper${p.paper}`]]));
}
