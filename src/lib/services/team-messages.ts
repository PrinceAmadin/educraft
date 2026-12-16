/**
 * The specialist <-> the office (the founder and the COO) on one project. The client never sees this
 * thread: no client page, route or service reads it (`check:handoff` fails if one does).
 */

import type { TeamSide } from "@prisma/client";
import { db } from "@/lib/db";
import { teamEvents } from "@/lib/operations/team-events";
import { adminProjectPath, workerProjectPath } from "@/lib/project-links";
import { MessageError, type ThreadMessage } from "@/lib/services/client-messages";
import { OPERATIONS_ROLES, notifyUsers } from "@/lib/services/notifications";
import { mayNotify } from "@/lib/qa-scope";
import { MESSAGE_MAX_LENGTH } from "@/lib/validations/client-portal";

const PER_HOUR = 60;
const other = (side: TeamSide): TeamSide => (side === "WORKER" ? "STAFF" : "WORKER");
/** MessageThread tells the sides apart by the client thread's two names. */
export const threadSide = (side: TeamSide) => (side === "WORKER" ? ("CLIENT" as const) : ("ADMIN" as const));

const ROW = { id: true, authorSide: true, body: true, createdAt: true, author: { select: { displayName: true, email: true } } } as const;

/** The specialist sees the office as one; the office sees who wrote. */
function view(r: { id: string; authorSide: TeamSide; body: string; createdAt: Date; author: { displayName: string | null; email: string } }, viewer: TeamSide): ThreadMessage {
  return { id: r.id, side: threadSide(r.authorSide), body: r.body, createdAt: r.createdAt.toISOString(), authorName: viewer === "STAFF" ? (r.author.displayName ?? r.author.email) : null, attachments: [] };
}

export async function getTeamThread(projectDbId: string, viewer: TeamSide, { markRead = true }: { markRead?: boolean } = {}): Promise<ThreadMessage[]> {
  if (markRead) {
    await db.projectTeamMessage.updateMany({ where: { projectId: projectDbId, authorSide: other(viewer), readAt: null }, data: { readAt: new Date() } });
  }
  const [messages, log, versions] = await Promise.all([
    db.projectTeamMessage.findMany({ where: { projectId: projectDbId }, orderBy: { createdAt: "desc" }, take: 300, select: ROW }),
    db.projectStatusLog.findMany({ where: { projectId: projectDbId }, orderBy: { createdAt: "asc" }, select: { id: true, fromStatus: true, toStatus: true, notes: true, createdAt: true } }),
    db.deliverableVersion.findMany({
      where: { deliverable: { projectId: projectDbId } },
      select: { id: true, submittedByRole: true, status: true, reviewNote: true, createdAt: true, reviewedAt: true, deliverable: { select: { title: true } } },
    }),
  ]);
  const events = teamEvents(
    log.map((l) => ({ ...l, at: l.createdAt })),
    versions.map((v) => ({ id: v.id, title: v.deliverable.title, role: v.submittedByRole, status: v.status, reviewNote: v.reviewNote, at: v.createdAt, reviewedAt: v.reviewedAt })),
  ).map((e): ThreadMessage => ({ id: e.id, side: "ADMIN", body: e.body, createdAt: e.at.toISOString(), authorName: null, attachments: [], event: e.event }));
  return [...events, ...messages.map((m) => view(m, viewer))].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function countUnreadTeam(projectDbId: string, viewer: TeamSide): Promise<number> {
  return db.projectTeamMessage.count({ where: { projectId: projectDbId, authorSide: other(viewer), readAt: null } });
}

export async function postTeamMessage(input: { projectDbId: string; authorUserId: string; side: TeamSide; body: string }): Promise<ThreadMessage> {
  const body = input.body.trim();
  if (!body) throw new MessageError("Write a message first.");
  if (body.length > MESSAGE_MAX_LENGTH) throw new MessageError(`Keep messages under ${MESSAGE_MAX_LENGTH} characters.`);
  const project = await db.project.findUnique({ where: { id: input.projectDbId }, select: { id: true, projectId: true, worker: { select: { fullName: true, userId: true } } } });
  if (!project) throw new MessageError("Project not found", 404);
  if (input.side === "STAFF" && !project.worker) throw new MessageError("Nobody is working on this project yet. Assign a specialist first.");
  const lastHour = await db.projectTeamMessage.count({ where: { projectId: project.id, authorUserId: input.authorUserId, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
  if (lastHour >= PER_HOUR) throw new MessageError("That's a lot of messages in an hour. Please wait a little.", 429);

  const row = await db.projectTeamMessage.create({ data: { projectId: project.id, authorUserId: input.authorUserId, authorSide: input.side, body }, select: ROW });

  const message = body.length > 140 ? `${body.slice(0, 137)}…` : body;
  if (input.side === "WORKER") {
    const office = await db.user.findMany({ where: { role: { in: OPERATIONS_ROLES }, isActive: true, id: { not: input.authorUserId } }, select: { id: true, email: true } });
    await notifyUsers(
      office.filter((u) => mayNotify(u.email)).map((u) => u.id),
      { title: `${project.worker?.fullName ?? "The specialist"} on ${project.projectId}`, message, type: "info", link: adminProjectPath(project.projectId, "team") },
    ).catch((e) => console.error("[team] office not told", e));
  } else if (project.worker?.userId && project.worker.userId !== input.authorUserId) {
    await notifyUsers([project.worker.userId], { title: `The office on ${project.projectId}`, message, type: "info", link: workerProjectPath(project.projectId, "team") }).catch((e) => console.error("[team] specialist not told", e));
  }
  return view(row, input.side);
}

export interface TeamWaiting {
  since: Date;
  preview: string;
}

/** Projects whose specialist wrote something the office has not opened, with the oldest such message. */
export async function teamThreadsWaiting(): Promise<Map<string, TeamWaiting>> {
  const rows = await db.projectTeamMessage.findMany({ where: { authorSide: "WORKER", readAt: null }, orderBy: { createdAt: "asc" }, take: 500, select: { projectId: true, body: true, createdAt: true } });
  const out = new Map<string, TeamWaiting>();
  for (const r of rows) if (!out.has(r.projectId)) out.set(r.projectId, { since: r.createdAt, preview: r.body.length > 120 ? `${r.body.slice(0, 117)}…` : r.body });
  return out;
}
