/**
 * The chat on each project: the Team chat (the specialist and the office) and the client chat (the client
 * and EduCraft). Built on general conversations so EduCraft's own messenger can take them over.
 *
 * Who may be in a project chat is decided by the routes from the project itself (the assigned worker, the
 * client who owns it, staff), never stored, so a reassigned worker loses the Team chat at once and the new
 * one reads its history. The client never reaches the Team chat; a worker never reaches the client chat
 * (`check:chat` fails if a client file mentions it).
 */

import type { ChatMessageKind, ConversationKind, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { MESSAGE_TARGET } from "@/lib/files/paths";
import { checkUploadedFile, UploadCheckError, type CheckedUpload, type UploadedFileInput } from "@/lib/files/register";
import { isAudio } from "@/lib/chat/rules";
import {
  MAX_BODY,
  MAX_FILES_PER_MESSAGE,
  canDelete,
  canEdit,
  displayName,
  isReaction,
  otherSide,
  pinsToRelease,
  previewOf,
  shouldAlert,
  sideMayJoin,
  tickFor,
  type ChatKind,
  type ChatSide,
} from "@/lib/chat/rules";
import type { ChatItem, ChatState } from "@/lib/chat/types";
import { MAX_VOICE_SECONDS } from "@/lib/corrections/rules";
import { callName } from "@/lib/call-name";
import { teamEvents } from "@/lib/operations/team-events";
import { adminProjectPath, workerProjectPath } from "@/lib/project-links";
import { mayNotify } from "@/lib/qa-scope";
import { isStaffRole } from "@/lib/roles";
import { notifyClient } from "@/lib/services/client-notify";
import { OPERATIONS_ROLES, notifyUsers } from "@/lib/services/notifications";
import { waitUntil } from "@/lib/background";
import { chatEvent, typingEvent } from "@/lib/connect/events";
import { publishToUsers, typingAllowed } from "@/lib/connect/realtime";

/**
 * EduCraft Connect: tell everyone who sees this chat that it changed, so their screen looks again at once.
 * The event holds no content (src/lib/connect/events.ts); who sees the chat is read from the project, as the
 * routes decide it: the office, plus the assigned specialist (Team chat) or the client's login (client chat).
 */
function announceChange(kind: ChatKind, projectDbId: string): void {
  waitUntil(
    (async () => {
      const [p, office] = await Promise.all([
        db.project.findUnique({ where: { id: projectDbId }, select: { projectId: true, worker: { select: { userId: true } }, client: { select: { userId: true } } } }),
        db.user.findMany({ where: { role: { in: OPERATIONS_ROLES }, isActive: true }, select: { id: true } }),
      ]);
      if (!p) return;
      const other = kind === "PROJECT_TEAM" ? p.worker?.userId : p.client.userId;
      await publishToUsers([...office.map((u) => u.id), other], chatEvent(projectDbId, p.projectId, kind === "PROJECT_TEAM" ? "team" : "client"));
    })(),
  );
}

/**
 * Connect 1.8: "typing" in a project chat goes only to the OTHER side, so the event needs no name. The office's
 * typing reaches the specialist (Team chat) or the client (client chat), who read it as EduCraft HQ; the
 * specialist's or client's typing reaches the office. Colleagues in the office don't see each other typing.
 */
export async function announceTyping(projectDbId: string, kind: ChatKind, viewer: ChatViewer): Promise<void> {
  if (!typingAllowed(`${viewer.userId}:${projectDbId}:${kind}`)) return;
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { projectId: true, worker: { select: { userId: true } }, client: { select: { userId: true } } } });
  if (!p) return;
  let to: (string | null | undefined)[];
  if (viewer.side === "STAFF") to = [kind === "PROJECT_TEAM" ? p.worker?.userId : p.client.userId];
  else to = (await db.user.findMany({ where: { role: { in: OPERATIONS_ROLES }, isActive: true }, select: { id: true } })).map((u) => u.id);
  await publishToUsers(to.filter((id): id is string => Boolean(id) && id !== viewer.userId), typingEvent(projectDbId, p.projectId, kind === "PROJECT_TEAM" ? "team" : "client"));
}

export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 429 = 400,
  ) {
    super(message);
  }
}

export interface ChatViewer {
  userId: string;
  side: ChatSide;
  /** The founder sees what a deleted message said. */
  founder?: boolean;
}

const PER_HOUR: Record<ChatSide, number> = { WORKER: 60, STAFF: 120, CLIENT: 30 };
/** The newest this many messages are sent to the screen. */
const WINDOW = 300;

const FILE_CATEGORY: Record<ChatKind, string> = { PROJECT_TEAM: "team_attachment", PROJECT_CLIENT: "message_attachment" };
const UPLOADER_ROLE: Record<ChatSide, string> = { WORKER: "WORKER", STAFF: "ADMIN", CLIENT: "CLIENT" };

const PERSON = { id: true, role: true, displayName: true, workerProfile: { select: { fullName: true } } } as const;
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>;

const MESSAGE = {
  id: true,
  authorUserId: true,
  authorSide: true,
  kind: true,
  body: true,
  voiceDurationSec: true,
  createdAt: true,
  editedAt: true,
  deletedAt: true,
  deliveredAt: true,
  readAt: true,
  pinnedAt: true,
  author: { select: PERSON },
  replyTo: { select: { id: true, kind: true, body: true, voiceDurationSec: true, deletedAt: true, authorSide: true, author: { select: PERSON }, files: { select: { fileName: true } } } },
  files: { where: { deletedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, fileSize: true } },
  reactions: { orderBy: { createdAt: "asc" }, select: { emoji: true, userId: true, user: { select: PERSON } } },
} satisfies Prisma.ChatMessageSelect;
type Row = Prisma.ChatMessageGetPayload<{ select: typeof MESSAGE }>;

interface ProjectFacts {
  id: string;
  projectId: string;
  updatedAt: Date;
  clientName: string;
  workerUserId: string | null;
  workerName: string | null;
}

async function projectFacts(projectDbId: string): Promise<ProjectFacts> {
  const p = await db.project.findUnique({
    where: { id: projectDbId },
    select: { id: true, projectId: true, updatedAt: true, client: { select: { fullName: true } }, worker: { select: { userId: true, fullName: true } } },
  });
  if (!p) throw new ChatError("Project not found", 404);
  return { id: p.id, projectId: p.projectId, updatedAt: p.updatedAt, clientName: callName(p.client.fullName, null, "The client"), workerUserId: p.worker?.userId ?? null, workerName: p.worker?.fullName ?? null };
}

/** The name a viewer sees for a person: the client sees EduCraft for staff; nobody ever sees a login email. */
function nameFor(person: Person, side: ChatSide, viewer: ChatViewer, p: ProjectFacts): string {
  if (side === "STAFF") return viewer.side === "CLIENT" ? "EduCraft" : displayName([person.displayName], "The office");
  if (side === "CLIENT") return displayName([p.clientName, person.displayName], "The client");
  return displayName([person.workerProfile?.fullName, person.id === p.workerUserId ? p.workerName : null, person.displayName], "The specialist");
}

/** A person who reacted: their side is read from who they are on this project. */
function reactorSide(person: Person, kind: ChatKind, p: ProjectFacts): ChatSide {
  if (isStaffRole(person.role)) return "STAFF";
  return kind === "PROJECT_TEAM" ? "WORKER" : "CLIENT";
}

function toItem(r: Row, viewer: ChatViewer, kind: ChatKind, p: ProjectFacts): ChatItem {
  const deleted = Boolean(r.deletedAt);
  const reactions = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  if (!deleted) {
    for (const x of r.reactions) {
      const e = reactions.get(x.emoji) ?? { emoji: x.emoji, count: 0, mine: false, names: [] };
      e.count += 1;
      e.mine ||= x.userId === viewer.userId;
      e.names.push(x.userId === viewer.userId ? "You" : nameFor(x.user, reactorSide(x.user, kind, p), viewer, p));
      reactions.set(x.emoji, e);
    }
  }
  const mine = r.authorUserId === viewer.userId;
  return {
    id: r.id,
    mine,
    side: r.authorSide as ChatSide,
    authorName: mine ? "You" : nameFor(r.author, r.authorSide as ChatSide, viewer, p),
    authorUserId: r.authorUserId,
    kind: r.kind,
    body: deleted ? "" : r.body,
    voiceDurationSec: deleted ? null : r.voiceDurationSec,
    createdAt: r.createdAt.toISOString(),
    editedAt: r.editedAt && !deleted ? r.editedAt.toISOString() : null,
    deleted,
    ...(deleted && viewer.founder ? { deletedOriginal: r.body || previewOf({ kind: r.kind, body: "", voiceDurationSec: r.voiceDurationSec }) } : {}),
    replyTo: r.replyTo
      ? {
          id: r.replyTo.id,
          authorName: r.replyTo.author.id === viewer.userId ? "You" : nameFor(r.replyTo.author, r.replyTo.authorSide as ChatSide, viewer, p),
          preview: previewOf({ ...r.replyTo, fileNames: r.replyTo.files.map((f) => f.fileName) }),
        }
      : null,
    attachments: deleted ? [] : r.files,
    reactions: [...reactions.values()],
    pinned: Boolean(r.pinnedAt) && !deleted,
    tick: mine ? tickFor(r) : null,
  };
}

const findConversation = (kind: ChatKind, projectDbId: string) =>
  db.conversation.findUnique({ where: { kind_projectId: { kind: kind as ConversationKind, projectId: projectDbId } }, select: { id: true, updatedAt: true } });

async function ensureConversation(kind: ChatKind, projectDbId: string) {
  return db.conversation.upsert({
    where: { kind_projectId: { kind: kind as ConversationKind, projectId: projectDbId } },
    update: {},
    create: { kind: kind as ConversationKind, projectId: projectDbId },
    select: { id: true, updatedAt: true },
  });
}

const bump = (conversationId: string) => db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });

/** The Team chat's hand-overs, from the status log and the version history (never stored). */
async function handOvers(projectDbId: string): Promise<ChatItem[]> {
  const [log, versions] = await Promise.all([
    db.projectStatusLog.findMany({ where: { projectId: projectDbId }, orderBy: { createdAt: "asc" }, select: { id: true, fromStatus: true, toStatus: true, notes: true, createdAt: true } }),
    db.deliverableVersion.findMany({
      where: { deliverable: { projectId: projectDbId } },
      select: { id: true, submittedByRole: true, status: true, reviewNote: true, createdAt: true, reviewedAt: true, deliverable: { select: { title: true } } },
    }),
  ]);
  return teamEvents(
    log.map((l) => ({ ...l, at: l.createdAt })),
    versions.map((v) => ({ id: v.id, title: v.deliverable.title, role: v.submittedByRole, status: v.status, reviewNote: v.reviewNote, at: v.createdAt, reviewedAt: v.reviewedAt })),
  ).map((e) => ({
    id: e.id,
    mine: false,
    side: "STAFF",
    authorName: "",
    authorUserId: "",
    kind: "TEXT",
    body: e.body,
    voiceDurationSec: null,
    createdAt: e.at.toISOString(),
    editedAt: null,
    deleted: false,
    replyTo: null,
    attachments: [],
    reactions: [],
    pinned: false,
    tick: null,
    event: e.event,
  }));
}

/**
 * The chat for one viewer. Loading it marks the other side's messages delivered (two grey ticks); with
 * `markRead` (the chat is on screen) also read (two blue ticks). With `since`, an unchanged chat gives null.
 */
export async function getChat(projectDbId: string, kind: ChatKind, viewer: ChatViewer, opts: { markRead?: boolean; since?: string | null } = {}): Promise<ChatState | null> {
  if (!sideMayJoin(kind, viewer.side)) throw new ChatError("Not found", 404);
  const p = await projectFacts(projectDbId);
  let conv = await findConversation(kind, projectDbId);
  if (conv) {
    const now = new Date();
    const fromOther = { conversationId: conv.id, authorSide: otherSide(kind, viewer.side), deletedAt: null };
    const delivered = await db.chatMessage.updateMany({ where: { ...fromOther, deliveredAt: null }, data: { deliveredAt: now } });
    let read = { count: 0 };
    if (opts.markRead) {
      read = await db.chatMessage.updateMany({ where: { ...fromOther, readAt: null }, data: { readAt: now } });
      await db.conversationRead.upsert({
        where: { conversationId_userId: { conversationId: conv.id, userId: viewer.userId } },
        update: { lastReadAt: now },
        create: { conversationId: conv.id, userId: viewer.userId, lastReadAt: now },
      });
    }
    if (delivered.count || read.count) {
      conv = await bump(conv.id);
      announceChange(kind, projectDbId);
    }
  }
  const version = `${conv?.updatedAt.getTime() ?? 0}.${p.updatedAt.getTime()}`;
  if (opts.since && opts.since === version) return null;

  const rows = conv
    ? (await db.chatMessage.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: "desc" }, take: WINDOW, select: MESSAGE })).reverse()
    : [];
  const items = rows.map((r) => toItem(r, viewer, kind, p));
  const events = kind === "PROJECT_TEAM" ? await handOvers(projectDbId) : [];
  const since = items[0]?.createdAt;
  const all = [...events.filter((e) => !since || rows.length < WINDOW || e.createdAt >= since), ...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { items: all, version };
}

/** Messages from the other side not yet read, for a tab's count. */
export async function countUnread(projectDbId: string, kind: ChatKind, side: ChatSide): Promise<number> {
  return db.chatMessage.count({ where: { conversation: { kind: kind as ConversationKind, projectId: projectDbId }, authorSide: otherSide(kind, side), readAt: null, deletedAt: null } });
}

export async function unreadByProject(projectDbIds: string[], kind: ChatKind, side: ChatSide): Promise<Map<string, number>> {
  if (!projectDbIds.length) return new Map();
  const rows = await db.chatMessage.findMany({
    where: { conversation: { kind: kind as ConversationKind, projectId: { in: projectDbIds } }, authorSide: otherSide(kind, side), readAt: null, deletedAt: null },
    select: { conversation: { select: { projectId: true } } },
  });
  const out = new Map<string, number>();
  for (const r of rows) if (r.conversation.projectId) out.set(r.conversation.projectId, (out.get(r.conversation.projectId) ?? 0) + 1);
  return out;
}

export interface SendInput {
  projectDbId: string;
  kind: ChatKind;
  viewer: ChatViewer;
  body: string;
  replyToId?: string | null;
  attachments?: UploadedFileInput[];
  /** Set for a voice note: its one attachment is the recording. */
  voiceDurationSec?: number | null;
}

export async function sendMessage(input: SendInput): Promise<ChatItem> {
  const { kind, viewer } = input;
  if (!sideMayJoin(kind, viewer.side)) throw new ChatError("Not found", 404);
  const body = input.body.trim();
  const uploads = input.attachments ?? [];
  const voice = input.voiceDurationSec != null;
  if (!body && !uploads.length) throw new ChatError("Write a message first.");
  if (body.length > MAX_BODY) throw new ChatError(`Keep messages under ${MAX_BODY} characters.`);
  if (uploads.length > MAX_FILES_PER_MESSAGE) throw new ChatError(`Send up to ${MAX_FILES_PER_MESSAGE} files at a time.`);
  if (voice && (uploads.length !== 1 || !isAudio(uploads[0].fileName) || body)) throw new ChatError("A voice note is one recording.");
  if (voice && (!Number.isFinite(input.voiceDurationSec) || input.voiceDurationSec! < 1 || input.voiceDurationSec! > MAX_VOICE_SECONDS + 5)) throw new ChatError(`A voice note can be up to ${MAX_VOICE_SECONDS / 60} minutes.`);

  const p = await projectFacts(input.projectDbId);
  if (kind === "PROJECT_TEAM" && viewer.side === "STAFF" && !p.workerUserId) throw new ChatError("Nobody is working on this project yet. Assign a specialist first.");
  const conv = await ensureConversation(kind, p.id);

  const lastHour = await db.chatMessage.count({ where: { conversationId: conv.id, authorUserId: viewer.userId, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
  if (lastHour >= PER_HOUR[viewer.side]) throw new ChatError("That's a lot of messages in an hour. Please wait a little.", 429);

  let replyToId: string | null = null;
  if (input.replyToId) {
    const target = await db.chatMessage.findFirst({ where: { id: input.replyToId, conversationId: conv.id }, select: { id: true } });
    replyToId = target?.id ?? null;
  }

  const checked: CheckedUpload[] = [];
  for (const upload of uploads) {
    try {
      checked.push(await checkUploadedFile(upload, { userId: viewer.userId, projectDbId: p.id, purpose: "message", targetId: MESSAGE_TARGET }));
    } catch (error) {
      if (error instanceof UploadCheckError) throw new ChatError(error.message);
      throw error;
    }
  }

  const msgKind: ChatMessageKind = voice ? "VOICE" : body ? "TEXT" : "FILE";
  const previous = await db.chatMessage.findFirst({ where: { conversationId: conv.id, authorSide: viewer.side, readAt: null, deletedAt: null }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });

  const row = await db.$transaction(async (tx) => {
    const m = await tx.chatMessage.create({
      data: { conversationId: conv.id, authorUserId: viewer.userId, authorSide: viewer.side, kind: msgKind, body, voiceDurationSec: voice ? Math.round(input.voiceDurationSec!) : null, replyToId },
      select: { id: true, createdAt: true },
    });
    for (const f of checked) {
      await tx.projectFile.create({
        data: {
          projectId: p.id,
          fileName: f.fileName,
          fileUrl: f.url,
          fileSize: f.size,
          fileType: f.contentType,
          category: FILE_CATEGORY[kind],
          uploadedBy: viewer.userId,
          uploaderRole: UPLOADER_ROLE[viewer.side],
          storage: "PRIVATE_BLOB",
          blobPathname: f.pathname,
          chatMessageId: m.id,
        },
      });
    }
    await tx.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: m.createdAt } });
    return tx.chatMessage.findUniqueOrThrow({ where: { id: m.id }, select: MESSAGE });
  });

  announceChange(kind, p.id);
  if (shouldAlert(previous?.createdAt ?? null)) {
    await alertOtherSide(kind, viewer, p, previewOf({ kind: msgKind, body, voiceDurationSec: input.voiceDurationSec ?? null, fileNames: checked.map((c) => c.fileName) })).catch((e) => console.error("[chat] alert failed", e));
  }
  return toItem(row, viewer, kind, p);
}

async function alertOtherSide(kind: ChatKind, viewer: ChatViewer, p: ProjectFacts, preview: string) {
  if (kind === "PROJECT_TEAM") {
    if (viewer.side === "WORKER") {
      const office = await db.user.findMany({ where: { role: { in: OPERATIONS_ROLES }, isActive: true, id: { not: viewer.userId } }, select: { id: true, email: true } });
      await notifyUsers(office.filter((u) => mayNotify(u.email)).map((u) => u.id), { title: `${p.workerName ?? "The specialist"} on ${p.projectId}`, message: preview, type: "info", link: adminProjectPath(p.projectId, "team") });
    } else if (p.workerUserId && p.workerUserId !== viewer.userId) {
      await notifyUsers([p.workerUserId], { title: `The office on ${p.projectId}`, message: preview, type: "info", link: workerProjectPath(p.projectId, "team") });
    }
    return;
  }
  if (viewer.side === "CLIENT") {
    const office = await db.user.findMany({ where: { role: { in: OPERATIONS_ROLES }, isActive: true }, select: { id: true, email: true } });
    await notifyUsers(office.filter((u) => mayNotify(u.email)).map((u) => u.id), { title: "New message from a client", message: `${p.projectId}: ${preview}`, type: "info", link: adminProjectPath(p.projectId, "messages") });
  } else {
    await notifyClient(p.id, {
      title: "New message from EduCraft",
      message: preview,
      tab: "messages",
      email: { kind: "message", heading: "You have a new message from EduCraft", lines: [preview], ctaLabel: "Reply in your dashboard" },
    });
  }
}

async function ownMessage(messageId: string, projectDbId: string, kind: ChatKind) {
  const m = await db.chatMessage.findFirst({
    where: { id: messageId, conversation: { kind: kind as ConversationKind, projectId: projectDbId } },
    select: { id: true, conversationId: true, authorUserId: true, kind: true, createdAt: true, deletedAt: true, pinnedAt: true },
  });
  if (!m) throw new ChatError("That message is gone.", 404);
  return m;
}

export type ChatAction = { action: "edit"; body: string } | { action: "pin"; pinned: boolean } | { action: "react"; emoji: string | null } | { action: "delete" };

/** Edit, pin, react or delete. Every rule is checked again here (src/lib/chat/rules.ts). */
export async function actOnMessage(projectDbId: string, kind: ChatKind, viewer: ChatViewer, messageId: string, act: ChatAction): Promise<void> {
  if (!sideMayJoin(kind, viewer.side)) throw new ChatError("Not found", 404);
  const m = await ownMessage(messageId, projectDbId, kind);
  switch (act.action) {
    case "edit": {
      if (!canEdit(m, viewer.userId)) throw new ChatError("A message can be edited for 15 minutes after it is sent.", 403);
      const body = act.body.trim();
      if (!body) throw new ChatError("Write something, or delete the message.");
      if (body.length > MAX_BODY) throw new ChatError(`Keep messages under ${MAX_BODY} characters.`);
      await db.chatMessage.update({ where: { id: m.id }, data: { body, editedAt: new Date() } });
      break;
    }
    case "delete": {
      if (!canDelete(m, viewer.userId)) throw new ChatError("A message can be deleted for 48 hours after it is sent.", 403);
      const now = new Date();
      await db.$transaction([
        db.chatMessage.update({ where: { id: m.id }, data: { deletedAt: now, pinnedAt: null, pinnedById: null } }),
        db.projectFile.updateMany({ where: { chatMessageId: m.id, deletedAt: null }, data: { deletedAt: now } }),
        db.chatReaction.deleteMany({ where: { messageId: m.id } }),
      ]);
      break;
    }
    case "pin": {
      if (m.deletedAt) throw new ChatError("That message was deleted.");
      if (act.pinned) {
        const pinned = await db.chatMessage.findMany({ where: { conversationId: m.conversationId, pinnedAt: { not: null }, deletedAt: null, id: { not: m.id } }, select: { id: true, pinnedAt: true } });
        const release = pinsToRelease(pinned.map((x) => ({ id: x.id, pinnedAt: x.pinnedAt! })));
        await db.$transaction([
          db.chatMessage.updateMany({ where: { id: { in: release } }, data: { pinnedAt: null, pinnedById: null } }),
          db.chatMessage.update({ where: { id: m.id }, data: { pinnedAt: new Date(), pinnedById: viewer.userId } }),
        ]);
      } else {
        await db.chatMessage.update({ where: { id: m.id }, data: { pinnedAt: null, pinnedById: null } });
      }
      break;
    }
    case "react": {
      if (m.deletedAt) throw new ChatError("That message was deleted.");
      if (act.emoji === null) await db.chatReaction.deleteMany({ where: { messageId: m.id, userId: viewer.userId } });
      else if (isReaction(act.emoji)) {
        await db.chatReaction.upsert({ where: { messageId_userId: { messageId: m.id, userId: viewer.userId } }, update: { emoji: act.emoji, createdAt: new Date() }, create: { messageId: m.id, userId: viewer.userId, emoji: act.emoji } });
      } else throw new ChatError("That reaction isn't one of the six.");
      break;
    }
  }
  await bump(m.conversationId);
  announceChange(kind, projectDbId);
}

export interface TeamWaiting {
  since: Date;
  preview: string;
}

/** Projects whose specialist wrote something the office has not read, with the oldest such message. */
export async function teamThreadsWaiting(): Promise<Map<string, TeamWaiting>> {
  const rows = await db.chatMessage.findMany({
    where: { conversation: { kind: "PROJECT_TEAM" }, authorSide: "WORKER", readAt: null, deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: { kind: true, body: true, voiceDurationSec: true, createdAt: true, conversation: { select: { projectId: true } }, files: { select: { fileName: true } } },
  });
  const out = new Map<string, TeamWaiting>();
  for (const r of rows) {
    const id = r.conversation.projectId;
    if (id && !out.has(id)) out.set(id, { since: r.createdAt, preview: previewOf({ ...r, fileNames: r.files.map((f) => f.fileName) }) });
  }
  return out;
}
