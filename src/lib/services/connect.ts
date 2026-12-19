/**
 * EduCraft Connect Phase 1: the messenger's direct chats, groups and channels, on the same Conversation / ChatMessage
 * tables as the project chats. Every rule is in src/lib/connect/rules.ts; who may message whom is read from the
 * ConnectPermission table on every call, so the founder changes a rule without a code change.
 *
 * Connect never reads commissions, buckets, draws or earnings. Names come from the person's own record, never an
 * email. Clients are not reached here: they talk to EduCraft HQ in their project rooms (item 1.12) and the support
 * inbox (1.15).
 */

import type { ChatSide, ConversationKind, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { waitUntil } from "@/lib/background";
import { publishToUsers, typingAllowed } from "@/lib/connect/realtime";
import { convEvent, convTypingEvent } from "@/lib/connect/events";
import {
  DEFAULT_PERMISSIONS,
  MAX_DESCRIPTION,
  MAX_GROUP_MEMBERS,
  auditForOpening,
  cleanTitle,
  connectRoleOf,
  directKey,
  isArchived,
  isExec,
  isMuted,
  listOrder,
  mayCreateGroup,
  mayManage,
  mayMessage,
  mayPost,
  mayWriteDirect,
  muteUntil,
  roleEnabled,
  wouldOrphan,
  type AuditAction,
  type ConnectRole,
  type MuteChoice,
  type PermissionRow,
  PRESENCE_WRITE_EVERY_MS,
} from "@/lib/connect/rules";
import { MAX_BODY, MAX_FILES_PER_MESSAGE, canDelete, canEdit, isAudio, isReaction, pinsToRelease, previewOf, type Tick } from "@/lib/chat/rules";
import { MAX_VOICE_SECONDS } from "@/lib/corrections/rules";
import { checkConnectUpload, UploadCheckError, type CheckedUpload, type UploadedFileInput } from "@/lib/files/register";
import type { ChatItem, ChatState } from "@/lib/chat/types";

export class ConnectError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 429 = 400,
  ) {
    super(message);
  }
}

export interface ConnectViewer {
  userId: string;
  userRole: string;
}

const PER_HOUR = 200;
/** Connect 1.11: files one person may put into Connect chats in 24 hours (project chats have their own 100). */
const FILES_PER_DAY = 100;
const WINDOW = 300;
const MEMBER_KINDS: ConversationKind[] = ["DIRECT", "GROUP", "CHANNEL"];

// ── People ──────────────────────────────────────────────────────────────

const PERSON = {
  id: true,
  role: true,
  isActive: true,
  displayName: true,
  lastSeenAt: true,
  execProfile: { select: { fullName: true } },
  workerProfile: { select: { fullName: true, status: true } },
  ambassadorProfile: { select: { id: true, fullName: true, status: true, parentId: true } },
} satisfies Prisma.UserSelect;
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>;

const ROLE_LABEL: Record<ConnectRole, string> = {
  CEO: "CEO",
  COO: "COO",
  CFO: "CFO",
  HOG: "Head of Growth",
  AGENCY_OWNER: "Agency owner",
  WORKER: "Specialist",
  AMBASSADOR: "Ambassador",
  CLIENT: "Client",
};

export function personName(p: Pick<Person, "displayName" | "execProfile" | "workerProfile" | "ambassadorProfile">): string {
  for (const c of [p.execProfile?.fullName, p.displayName, p.workerProfile?.fullName, p.ambassadorProfile?.fullName]) {
    const t = c?.trim();
    if (t && !t.includes("@")) return t;
  }
  return "Someone";
}

function sideOf(role: ConnectRole | null): ChatSide {
  if (role === "WORKER") return "WORKER";
  if (role === "AMBASSADOR") return "AMBASSADOR";
  if (role === "CLIENT") return "CLIENT";
  return "STAFF";
}

/** Ambassadors on the same Core/Sub team: one is the other's Core, or both are Subs of one Core. */
function sameAmbassadorTeam(a: Person, b: Person): boolean {
  const x = a.ambassadorProfile, y = b.ambassadorProfile;
  if (!x || !y) return false;
  return x.parentId === y.id || y.parentId === x.id || Boolean(x.parentId && x.parentId === y.parentId);
}

export async function loadPermissions(): Promise<PermissionRow[]> {
  try {
    const rows = await db.connectPermission.findMany();
    return rows.length ? rows : DEFAULT_PERMISSIONS;
  } catch {
    return DEFAULT_PERMISSIONS;
  }
}

async function personOrThrow(userId: string): Promise<Person> {
  const p = await db.user.findUnique({ where: { id: userId }, select: PERSON });
  if (!p || !p.isActive) throw new ConnectError("That person is not on EduCraft Connect.", 404);
  return p;
}

async function audit(actorId: string, action: AuditAction, target: string, detail?: Prisma.InputJsonValue) {
  await db.connectAuditLog.create({ data: { actorId, action, target, detail } }).catch((e) => console.error("[connect] audit failed", e));
}

export interface Contact {
  userId: string;
  name: string;
  roleLabel: string;
}

/** The people this viewer may start a direct chat with (or add to a group), by name. */
export async function listContacts(viewer: ConnectViewer, query = ""): Promise<Contact[]> {
  const perms = await loadPermissions();
  const myRole = connectRoleOf(viewer.userRole);
  if (!roleEnabled(perms, myRole)) return [];
  const me = await personOrThrow(viewer.userId);
  const targets = (perms.find((p) => p.role === myRole)?.canMessage ?? []).filter((r) => r !== "CLIENT");
  const hqRoles = targets.flatMap((r) => (r === "CEO" ? ["SUPER_ADMIN"] : r === "COO" ? ["COO", "OPS_MANAGER"] : r === "CFO" ? ["CO_CEO_CFO"] : r === "HOG" ? ["HOG"] : r === "WORKER" ? ["WORKER"] : r === "AMBASSADOR" ? ["AMBASSADOR"] : []));
  if (!hqRoles.length) return [];
  const people = await db.user.findMany({
    where: { id: { not: viewer.userId }, isActive: true, role: { in: hqRoles as Prisma.EnumUserRoleFilter["in"] } },
    select: PERSON,
    take: 500,
  });
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => mayMessage(perms, myRole, connectRoleOf(p.role), { sameAmbassadorTeam: sameAmbassadorTeam(me, p) }))
    .filter((p) => p.workerProfile?.status !== "Terminated" && p.ambassadorProfile?.status !== "Removed")
    .map((p) => ({ userId: p.id, name: personName(p), roleLabel: ROLE_LABEL[connectRoleOf(p.role)!] }))
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.roleLabel.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 100);
}

// ── Opening and making chats ────────────────────────────────────────────

export async function openDirect(viewer: ConnectViewer, otherUserId: string): Promise<{ id: string }> {
  if (otherUserId === viewer.userId) throw new ConnectError("Pick someone else.");
  const perms = await loadPermissions();
  const [me, other] = await Promise.all([personOrThrow(viewer.userId), personOrThrow(otherUserId)]);
  const facts = { sameAmbassadorTeam: sameAmbassadorTeam(me, other) };
  const key = directKey(me.id, other.id);
  const existing = await db.conversation.findUnique({ where: { directKey: key }, select: { id: true } });
  if (existing) {
    // Reopening a chat that already exists: either side may, as long as either may message the other.
    if (!mayWriteDirect(perms, connectRoleOf(me.role), connectRoleOf(other.role), facts)) throw new ConnectError("You can't message this person on Connect.", 403);
    await db.conversationMember.upsert({ where: { conversationId_userId: { conversationId: existing.id, userId: me.id } }, update: { archivedAt: null }, create: { conversationId: existing.id, userId: me.id } });
    return existing;
  }
  if (!mayMessage(perms, connectRoleOf(me.role), connectRoleOf(other.role), facts)) throw new ConnectError("You can't message this person on Connect.", 403);
  const conv = await db.conversation.create({
    data: { kind: "DIRECT", directKey: key, createdById: me.id, members: { create: [{ userId: me.id }, { userId: other.id }] } },
    select: { id: true },
  });
  return conv;
}

export async function createGroup(viewer: ConnectViewer, input: { title: string; memberIds: string[]; channel?: boolean; description?: string }): Promise<{ id: string }> {
  const perms = await loadPermissions();
  const myRole = connectRoleOf(viewer.userRole);
  if (!roleEnabled(perms, myRole) || !mayCreateGroup(myRole)) throw new ConnectError("You can't make groups on Connect.", 403);
  const title = cleanTitle(input.title);
  if (title.length < 2) throw new ConnectError("Give the group a name.");
  const ids = [...new Set(input.memberIds.filter((id) => id !== viewer.userId))];
  if (!ids.length) throw new ConnectError("Add at least one person.");
  if (ids.length + 1 > MAX_GROUP_MEMBERS) throw new ConnectError(`A group holds up to ${MAX_GROUP_MEMBERS} people.`);
  const me = await personOrThrow(viewer.userId);
  const people = await db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: PERSON });
  if (people.length !== ids.length) throw new ConnectError("Someone in that list is not on Connect.");
  const refused = people.filter((p) => !mayMessage(perms, myRole, connectRoleOf(p.role), { sameAmbassadorTeam: sameAmbassadorTeam(me, p) }));
  if (refused.length) throw new ConnectError(`You can't add ${refused.map(personName).join(", ")}.`, 403);
  return db.conversation.create({
    data: {
      kind: input.channel ? "CHANNEL" : "GROUP",
      title,
      description: input.description?.trim().slice(0, MAX_DESCRIPTION) || null,
      onlyAdminsPost: Boolean(input.channel),
      createdById: me.id,
      members: { create: [{ userId: me.id, role: "ADMIN", addedById: me.id }, ...ids.map((userId) => ({ userId, addedById: me.id }))] },
    },
    select: { id: true },
  });
}

// ── The chat list ───────────────────────────────────────────────────────

export interface ChatListItem {
  id: string;
  kind: "DIRECT" | "GROUP" | "CHANNEL";
  title: string;
  subtitle: string | null;
  preview: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  unread: number;
  muted: boolean;
  archived: boolean;
  memberCount: number;
  builtIn: boolean;
}

export async function listChats(viewer: ConnectViewer): Promise<ChatListItem[]> {
  const memberships = await db.conversationMember.findMany({
    where: { userId: viewer.userId, conversation: { kind: { in: MEMBER_KINDS } } },
    select: {
      mutedUntil: true,
      archivedAt: true,
      conversation: {
        select: {
          id: true,
          kind: true,
          title: true,
          systemKey: true,
          createdAt: true,
          lastMessageAt: true,
          members: { select: { userId: true, user: { select: PERSON } } },
          reads: { where: { userId: viewer.userId }, select: { lastReadAt: true } },
          messages: {
            where: { hiddenFor: { none: { userId: viewer.userId } } },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { kind: true, body: true, voiceDurationSec: true, deletedAt: true, authorUserId: true, author: { select: PERSON }, connectFiles: { select: { fileName: true } } },
          },
        },
      },
    },
  });
  const unread = await Promise.all(
    memberships.map(({ conversation: c }) =>
      db.chatMessage.count({
        where: { conversationId: c.id, authorUserId: { not: viewer.userId }, deletedAt: null, hiddenFor: { none: { userId: viewer.userId } }, ...(c.reads[0] ? { createdAt: { gt: c.reads[0].lastReadAt } } : {}) },
      }),
    ),
  );
  return memberships
    .map(({ conversation: c, mutedUntil, archivedAt }, i): ChatListItem => {
      const other = c.kind === "DIRECT" ? c.members.find((m) => m.userId !== viewer.userId)?.user : undefined;
      const last = c.messages[0];
      const who = !last ? "" : last.authorUserId === viewer.userId ? "You: " : c.kind === "DIRECT" ? "" : `${personName(last.author).split(" ")[0]}: `;
      return {
        id: c.id,
        kind: c.kind as ChatListItem["kind"],
        title: other ? personName(other) : c.title ?? "Group",
        subtitle: other ? ROLE_LABEL[connectRoleOf(other.role) ?? "CLIENT"] : `${c.members.length} people`,
        preview: last ? (last.deletedAt ? "This message was deleted" : who + previewOf({ kind: last.kind, body: last.body, voiceDurationSec: last.voiceDurationSec, fileNames: last.connectFiles.map((f) => f.fileName) })) : null,
        lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
        unread: unread[i],
        muted: isMuted(mutedUntil),
        archived: isArchived(archivedAt, c.lastMessageAt),
        memberCount: c.members.length,
        builtIn: Boolean(c.systemKey),
      };
    })
    .sort(listOrder);
}

// ── One chat ────────────────────────────────────────────────────────────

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
  pinnedAt: true,
  forwardedFromId: true,
  author: { select: PERSON },
  replyTo: { select: { id: true, kind: true, body: true, voiceDurationSec: true, deletedAt: true, author: { select: PERSON }, connectFiles: { select: { fileName: true } } } },
  connectFiles: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, fileSize: true } },
  reactions: { orderBy: { createdAt: "asc" }, select: { emoji: true, userId: true, user: { select: PERSON } } },
} satisfies Prisma.ChatMessageSelect;
type Row = Prisma.ChatMessageGetPayload<{ select: typeof MESSAGE }>;

interface Access {
  conv: { id: string; kind: ConversationKind; title: string | null; systemKey: string | null; onlyAdminsPost: boolean; updatedAt: Date; description: string | null };
  member: { userId: string; role: "MEMBER" | "ADMIN"; mutedUntil: Date | null; archivedAt: Date | null } | null;
  members: { userId: string; role: "MEMBER" | "ADMIN"; user: Person }[];
  perms: PermissionRow[];
  myRole: ConnectRole | null;
}

/** A member opens their own chat; the CEO may open any (super-admin, written to the audit log). Nobody else. */
async function access(viewer: ConnectViewer, conversationId: string, opts: { forReading?: boolean } = {}): Promise<Access> {
  const conv = await db.conversation.findFirst({
    where: { id: conversationId, kind: { in: MEMBER_KINDS } },
    select: { id: true, kind: true, title: true, systemKey: true, onlyAdminsPost: true, updatedAt: true, description: true, members: { select: { userId: true, role: true, mutedUntil: true, archivedAt: true, user: { select: PERSON } } } },
  });
  if (!conv) throw new ConnectError("That chat is gone.", 404);
  const perms = await loadPermissions();
  const myRole = connectRoleOf(viewer.userRole);
  if (!roleEnabled(perms, myRole)) throw new ConnectError("Not found", 404);
  const member = conv.members.find((m) => m.userId === viewer.userId) ?? null;
  if (!member) {
    if (myRole !== "CEO" || !opts.forReading) throw new ConnectError("That chat is gone.", 404);
    const action = auditForOpening(myRole, false);
    if (action) await audit(viewer.userId, action, `conversation:${conv.id}`, { kind: conv.kind, title: conv.title });
  }
  const { members, ...rest } = conv;
  return { conv: rest, member, members, perms, myRole };
}

function tickFor(r: { createdAt: Date }, others: { lastReadAt: Date | null }[]): Tick {
  if (!others.length) return "sent";
  const read = others.filter((o) => o.lastReadAt && o.lastReadAt >= r.createdAt).length;
  return read === others.length ? "read" : read > 0 ? "delivered" : "sent";
}

function toItem(r: Row, viewer: ConnectViewer, a: Access, reads: Map<string, Date>, starred: Set<string>): ChatItem {
  const deleted = Boolean(r.deletedAt);
  const mine = r.authorUserId === viewer.userId;
  const reactions = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  if (!deleted) {
    for (const x of r.reactions) {
      const e = reactions.get(x.emoji) ?? { emoji: x.emoji, count: 0, mine: false, names: [] };
      e.count += 1;
      e.mine ||= x.userId === viewer.userId;
      e.names.push(x.userId === viewer.userId ? "You" : personName(x.user));
      reactions.set(x.emoji, e);
    }
  }
  const others = a.members.filter((m) => m.userId !== r.authorUserId).map((m) => ({ lastReadAt: reads.get(m.userId) ?? null }));
  return {
    id: r.id,
    mine,
    side: r.authorSide,
    authorName: mine ? "You" : personName(r.author),
    authorUserId: r.authorUserId,
    kind: r.kind,
    body: deleted ? "" : r.body,
    voiceDurationSec: deleted ? null : r.voiceDurationSec,
    createdAt: r.createdAt.toISOString(),
    editedAt: r.editedAt && !deleted ? r.editedAt.toISOString() : null,
    deleted,
    replyTo: r.replyTo ? { id: r.replyTo.id, authorName: r.replyTo.author.id === viewer.userId ? "You" : personName(r.replyTo.author), preview: previewOf({ ...r.replyTo, fileNames: r.replyTo.connectFiles.map((f) => f.fileName) }) } : null,
    attachments: deleted ? [] : r.connectFiles,
    reactions: [...reactions.values()],
    pinned: Boolean(r.pinnedAt) && !deleted,
    tick: mine ? tickFor(r, others) : null,
    starred: starred.has(r.id),
    forwarded: Boolean(r.forwardedFromId) && !deleted,
  };
}

export interface ChatHeader {
  id: string;
  kind: "DIRECT" | "GROUP" | "CHANNEL";
  title: string;
  subtitle: string;
  canPost: boolean;
  canManage: boolean;
  isMember: boolean;
  muted: boolean;
  archived: boolean;
  builtIn: boolean;
  onlyAdminsPost: boolean;
  description: string | null;
  members: { userId: string; name: string; roleLabel: string; admin: boolean; me: boolean }[];
  /** A direct chat: when the other person last had HQ open (the screen words it: online / last seen). */
  otherLastSeenAt: string | null;
}

export async function getHeader(viewer: ConnectViewer, conversationId: string): Promise<ChatHeader> {
  const a = await access(viewer, conversationId, { forReading: true });
  const other = a.conv.kind === "DIRECT" ? a.members.find((m) => m.userId !== viewer.userId)?.user : undefined;
  const lastMessageAt = (await db.conversation.findUnique({ where: { id: a.conv.id }, select: { lastMessageAt: true } }))?.lastMessageAt ?? null;
  return {
    id: a.conv.id,
    kind: a.conv.kind as ChatHeader["kind"],
    title: other ? personName(other) : a.conv.title ?? "Group",
    subtitle: other ? ROLE_LABEL[connectRoleOf(other.role) ?? "CLIENT"] : `${a.members.length} people`,
    canPost: await canPostHere(viewer, a),
    canManage: mayManage(a.conv, a.member),
    isMember: Boolean(a.member),
    muted: isMuted(a.member?.mutedUntil),
    archived: isArchived(a.member?.archivedAt, lastMessageAt),
    builtIn: Boolean(a.conv.systemKey),
    onlyAdminsPost: a.conv.onlyAdminsPost,
    description: a.conv.description,
    otherLastSeenAt: other?.lastSeenAt ? other.lastSeenAt.toISOString() : null,
    members: a.members
      .map((m) => ({ userId: m.userId, name: m.userId === viewer.userId ? "You" : personName(m.user), roleLabel: ROLE_LABEL[connectRoleOf(m.user.role) ?? "CLIENT"], admin: m.role === "ADMIN", me: m.userId === viewer.userId }))
      .sort((x, y) => Number(y.me) - Number(x.me) || Number(y.admin) - Number(x.admin) || x.name.localeCompare(y.name)),
  };
}

async function canPostHere(viewer: ConnectViewer, a: Access): Promise<boolean> {
  if (!a.member || !mayPost(a.conv, a.member)) return false;
  if (a.conv.kind !== "DIRECT") return true;
  const other = a.members.find((m) => m.userId !== viewer.userId);
  if (!other) return false;
  const me = a.members.find((m) => m.userId === viewer.userId)!.user;
  return mayWriteDirect(a.perms, a.myRole, connectRoleOf(other.user.role), { sameAmbassadorTeam: sameAmbassadorTeam(me, other.user) });
}

export async function getChat(viewer: ConnectViewer, conversationId: string, opts: { markRead?: boolean; since?: string | null } = {}): Promise<ChatState | null> {
  const a = await access(viewer, conversationId, { forReading: true });
  let updatedAt = a.conv.updatedAt;
  if (a.member && opts.markRead) {
    const prev = await db.conversationRead.findUnique({ where: { conversationId_userId: { conversationId: a.conv.id, userId: viewer.userId } }, select: { lastReadAt: true } });
    const newest = await db.chatMessage.findFirst({ where: { conversationId: a.conv.id, authorUserId: { not: viewer.userId } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    if (newest && (!prev || prev.lastReadAt < newest.createdAt)) {
      const now = new Date();
      await db.conversationRead.upsert({ where: { conversationId_userId: { conversationId: a.conv.id, userId: viewer.userId } }, update: { lastReadAt: now }, create: { conversationId: a.conv.id, userId: viewer.userId, lastReadAt: now } });
      updatedAt = (await bump(a.conv.id)).updatedAt;
      announce(a.conv.id, a.members.map((m) => m.userId));
    }
  }
  const version = String(updatedAt.getTime());
  if (opts.since && opts.since === version) return null;
  const [rows, reads, stars] = await Promise.all([
    db.chatMessage.findMany({ where: { conversationId: a.conv.id, hiddenFor: { none: { userId: viewer.userId } } }, orderBy: { createdAt: "desc" }, take: WINDOW, select: MESSAGE }),
    db.conversationRead.findMany({ where: { conversationId: a.conv.id }, select: { userId: true, lastReadAt: true } }),
    db.chatStar.findMany({ where: { userId: viewer.userId, message: { conversationId: a.conv.id } }, select: { messageId: true } }),
  ]);
  const readMap = new Map(reads.map((r) => [r.userId, r.lastReadAt]));
  const starred = new Set(stars.map((s) => s.messageId));
  return { items: rows.reverse().map((r) => toItem(r, viewer, a, readMap, starred)), version };
}

const bump = (conversationId: string) => db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() }, select: { updatedAt: true } });

/** Connect 1.11: may this person upload a file into this chat right now? Throws the reason when not. */
export async function assertMayUpload(viewer: ConnectViewer, conversationId: string): Promise<string> {
  const a = await access(viewer, conversationId);
  if (!(await canPostHere(viewer, a))) throw new ConnectError(a.conv.kind === "CHANNEL" || a.conv.onlyAdminsPost ? "Only admins can post here." : "You can't message this person on Connect.", 403);
  const today = await db.connectFile.count({ where: { uploadedById: viewer.userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  if (today >= FILES_PER_DAY) throw new ConnectError("Upload limit reached for today. Try again tomorrow.", 429);
  return a.conv.id;
}

/** Connect 1.11: a file in a chat, for someone who may read that chat (the CEO's reading of a chat he isn't in is audited by access()). */
export async function fileForViewer(viewer: ConnectViewer, conversationId: string, fileId: string) {
  const a = await access(viewer, conversationId, { forReading: true });
  return db.connectFile.findFirst({
    where: { id: fileId, conversationId: a.conv.id, OR: [{ messageId: null, uploadedById: viewer.userId }, { message: { deletedAt: null } }] },
    select: { id: true, fileName: true, fileType: true, fileSize: true, blobPathname: true, messageId: true, uploadedById: true },
  });
}

/** Connect 1.8: a member who may post is typing; the other members hear it (with the typer's id, which they see in the header). */
export async function announceTyping(viewer: ConnectViewer, conversationId: string): Promise<void> {
  if (!typingAllowed(`${viewer.userId}:${conversationId}`)) return;
  const a = await access(viewer, conversationId);
  if (!a.member || !(await canPostHere(viewer, a))) return;
  await publishToUsers(a.members.map((m) => m.userId).filter((id) => id !== viewer.userId), convTypingEvent(a.conv.id, viewer.userId));
}

/** Connect 1.8: "still here" from an open HQ screen; written at most every 45 s. */
export async function touchPresence(userId: string): Promise<void> {
  await db.user.updateMany({ where: { id: userId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(Date.now() - PRESENCE_WRITE_EVERY_MS) } }] }, data: { lastSeenAt: new Date() } });
}

function announce(conversationId: string, userIds: string[]): void {
  waitUntil(publishToUsers(userIds, convEvent(conversationId)));
}

/** A file being forwarded: the same stored file, a new row in the new chat. */
type ForwardedFile = { fileName: string; fileType: string; fileSize: number; blobPathname: string };

export async function sendMessage(
  viewer: ConnectViewer,
  conversationId: string,
  input: { body: string; replyToId?: string | null; forwardedFromId?: string | null; attachments?: UploadedFileInput[]; voiceDurationSec?: number | null; forwardedFiles?: ForwardedFile[]; forwardedKind?: "TEXT" | "VOICE" | "FILE"; forwardedVoiceSec?: number | null },
): Promise<ChatItem> {
  const a = await access(viewer, conversationId);
  if (!(await canPostHere(viewer, a))) throw new ConnectError(a.conv.kind === "CHANNEL" || a.conv.onlyAdminsPost ? "Only admins can post here." : "You can't message this person on Connect.", 403);
  const body = input.body.trim();
  const uploads = input.attachments ?? [];
  const forwarded = input.forwardedFiles ?? [];
  const voice = input.voiceDurationSec != null;
  if (!body && !uploads.length && !forwarded.length) throw new ConnectError("Write a message first.");
  if (body.length > MAX_BODY) throw new ConnectError(`Keep messages under ${MAX_BODY} characters.`);
  if (uploads.length > MAX_FILES_PER_MESSAGE) throw new ConnectError(`Send up to ${MAX_FILES_PER_MESSAGE} files at a time.`);
  if (voice && (uploads.length !== 1 || !isAudio(uploads[0].fileName) || body)) throw new ConnectError("A voice note is one recording.");
  if (voice && (!Number.isFinite(input.voiceDurationSec) || input.voiceDurationSec! < 1 || input.voiceDurationSec! > MAX_VOICE_SECONDS + 5)) throw new ConnectError(`A voice note can be up to ${MAX_VOICE_SECONDS / 60} minutes.`);
  // Every uploaded file is checked before anything refers to it: this chat's path, this person's ticket, real content.
  const checked: CheckedUpload[] = [];
  for (const upload of uploads) {
    try {
      checked.push(await checkConnectUpload(upload, { userId: viewer.userId, conversationId: a.conv.id }));
    } catch (error) {
      if (error instanceof UploadCheckError) throw new ConnectError(error.message);
      throw error;
    }
  }
  const kind = input.forwardedKind ?? (voice ? "VOICE" : checked.length ? "FILE" : "TEXT");
  const lastHour = await db.chatMessage.count({ where: { authorUserId: viewer.userId, conversation: { kind: { in: MEMBER_KINDS } }, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
  if (lastHour >= PER_HOUR) throw new ConnectError("That's a lot of messages in an hour. Please wait a little.", 429);
  const replyToId = input.replyToId ? (await db.chatMessage.findFirst({ where: { id: input.replyToId, conversationId: a.conv.id }, select: { id: true } }))?.id ?? null : null;
  const row = await db.$transaction(async (tx) => {
    const m = await tx.chatMessage.create({
      data: { conversationId: a.conv.id, authorUserId: viewer.userId, authorSide: sideOf(a.myRole), kind, body, replyToId, forwardedFromId: input.forwardedFromId ?? null, voiceDurationSec: voice ? Math.round(input.voiceDurationSec!) : (input.forwardedVoiceSec ?? null) },
      select: { id: true, createdAt: true },
    });
    const files = [
      ...checked.map((c) => ({ fileName: c.fileName, fileType: c.contentType, fileSize: c.size, blobPathname: c.pathname })),
      ...forwarded,
    ];
    if (files.length) await tx.connectFile.createMany({ data: files.map((f) => ({ ...f, conversationId: a.conv.id, messageId: m.id, uploadedById: viewer.userId })) });
    await tx.conversation.update({ where: { id: a.conv.id }, data: { lastMessageAt: m.createdAt } });
    // Sending counts as having read everything before it.
    await tx.conversationRead.upsert({ where: { conversationId_userId: { conversationId: a.conv.id, userId: viewer.userId } }, update: { lastReadAt: m.createdAt }, create: { conversationId: a.conv.id, userId: viewer.userId, lastReadAt: m.createdAt } });
    return tx.chatMessage.findUniqueOrThrow({ where: { id: m.id }, select: MESSAGE });
  });
  announce(a.conv.id, a.members.map((m) => m.userId));
  return toItem(row, viewer, a, new Map(), new Set());
}

/** Forward one message (its text and files: the same stored files, new rows) into up to 5 chats the viewer may post in. */
export async function forwardMessage(viewer: ConnectViewer, messageId: string, targetIds: string[]): Promise<number> {
  const source = await db.chatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, body: true, kind: true, voiceDurationSec: true, deletedAt: true, conversationId: true, forwardedFromId: true, connectFiles: { orderBy: { createdAt: "asc" }, select: { fileName: true, fileType: true, fileSize: true, blobPathname: true } } },
  });
  if (!source || source.deletedAt) throw new ConnectError("That message is gone.", 404);
  // The viewer must be able to see the message they forward.
  await access(viewer, source.conversationId);
  // A project chat's message (no Connect files) can't be forwarded from here: only messages in Connect chats.
  if (!source.body && !source.connectFiles.length) throw new ConnectError("There's nothing in that message to forward.");
  const ids = [...new Set(targetIds)].slice(0, 5);
  let sent = 0;
  for (const id of ids) {
    await sendMessage(viewer, id, {
      body: source.kind === "VOICE" ? "" : source.body,
      forwardedFromId: source.forwardedFromId ?? source.id,
      forwardedFiles: source.connectFiles,
      forwardedKind: source.kind,
      forwardedVoiceSec: source.voiceDurationSec,
    });
    sent++;
  }
  return sent;
}

export type ConnectAction =
  | { action: "edit"; body: string }
  | { action: "pin"; pinned: boolean }
  | { action: "react"; emoji: string | null }
  | { action: "star"; starred: boolean }
  | { action: "hide" }
  | { action: "delete" };

export async function actOnMessage(viewer: ConnectViewer, conversationId: string, messageId: string, act: ConnectAction): Promise<void> {
  const a = await access(viewer, conversationId);
  if (!a.member) throw new ConnectError("That chat is gone.", 404);
  const m = await db.chatMessage.findFirst({ where: { id: messageId, conversationId: a.conv.id }, select: { id: true, authorUserId: true, kind: true, createdAt: true, deletedAt: true, pinnedAt: true } });
  if (!m) throw new ConnectError("That message is gone.", 404);
  switch (act.action) {
    case "edit": {
      if (!canEdit(m, viewer.userId)) throw new ConnectError("A message can be edited for 15 minutes after it is sent.", 403);
      const body = act.body.trim();
      if (!body) throw new ConnectError("Write something, or delete the message.");
      if (body.length > MAX_BODY) throw new ConnectError(`Keep messages under ${MAX_BODY} characters.`);
      await db.chatMessage.update({ where: { id: m.id }, data: { body, editedAt: new Date() } });
      break;
    }
    case "delete": {
      if (!canDelete(m, viewer.userId)) throw new ConnectError("A message can be deleted for 48 hours after it is sent.", 403);
      await db.$transaction([
        db.chatMessage.update({ where: { id: m.id }, data: { deletedAt: new Date(), pinnedAt: null, pinnedById: null } }),
        db.chatReaction.deleteMany({ where: { messageId: m.id } }),
      ]);
      await audit(viewer.userId, "deleted_for_everyone", `message:${m.id}`, { conversationId: a.conv.id });
      break;
    }
    case "pin": {
      if (m.deletedAt) throw new ConnectError("That message was deleted.");
      if (!mayPost(a.conv, a.member)) throw new ConnectError("Only admins can pin here.", 403);
      if (act.pinned) {
        const pinned = await db.chatMessage.findMany({ where: { conversationId: a.conv.id, pinnedAt: { not: null }, deletedAt: null, id: { not: m.id } }, select: { id: true, pinnedAt: true } });
        const release = pinsToRelease(pinned.map((x) => ({ id: x.id, pinnedAt: x.pinnedAt! })));
        await db.$transaction([
          db.chatMessage.updateMany({ where: { id: { in: release } }, data: { pinnedAt: null, pinnedById: null } }),
          db.chatMessage.update({ where: { id: m.id }, data: { pinnedAt: new Date(), pinnedById: viewer.userId } }),
        ]);
      } else await db.chatMessage.update({ where: { id: m.id }, data: { pinnedAt: null, pinnedById: null } });
      break;
    }
    case "react": {
      if (m.deletedAt) throw new ConnectError("That message was deleted.");
      if (act.emoji === null) await db.chatReaction.deleteMany({ where: { messageId: m.id, userId: viewer.userId } });
      else if (isReaction(act.emoji)) await db.chatReaction.upsert({ where: { messageId_userId: { messageId: m.id, userId: viewer.userId } }, update: { emoji: act.emoji, createdAt: new Date() }, create: { messageId: m.id, userId: viewer.userId, emoji: act.emoji } });
      else throw new ConnectError("That reaction isn't one of the six.");
      break;
    }
    case "star": {
      if (act.starred) await db.chatStar.upsert({ where: { messageId_userId: { messageId: m.id, userId: viewer.userId } }, update: {}, create: { messageId: m.id, userId: viewer.userId } });
      else await db.chatStar.deleteMany({ where: { messageId: m.id, userId: viewer.userId } });
      // Only the viewer's own screen changes: no announcement to the others.
      await bump(a.conv.id);
      return;
    }
    case "hide": {
      await db.chatHidden.upsert({ where: { messageId_userId: { messageId: m.id, userId: viewer.userId } }, update: {}, create: { messageId: m.id, userId: viewer.userId } });
      await bump(a.conv.id);
      return;
    }
  }
  await bump(a.conv.id);
  announce(a.conv.id, a.members.map((x) => x.userId));
}

// ── Per-person settings and group management ────────────────────────────

export async function setMySettings(viewer: ConnectViewer, conversationId: string, change: { mute?: MuteChoice; archived?: boolean }): Promise<void> {
  const a = await access(viewer, conversationId);
  if (!a.member) throw new ConnectError("That chat is gone.", 404);
  await db.conversationMember.update({
    where: { conversationId_userId: { conversationId: a.conv.id, userId: viewer.userId } },
    data: { ...(change.mute ? { mutedUntil: muteUntil(change.mute) } : {}), ...(change.archived !== undefined ? { archivedAt: change.archived ? new Date() : null } : {}) },
  });
}

export type GroupChange =
  | { action: "rename"; title: string; description?: string | null }
  | { action: "add"; userIds: string[] }
  | { action: "remove"; userId: string }
  | { action: "admin"; userId: string; admin: boolean }
  | { action: "onlyAdminsPost"; on: boolean }
  | { action: "leave" };

export async function changeGroup(viewer: ConnectViewer, conversationId: string, change: GroupChange): Promise<void> {
  const a = await access(viewer, conversationId);
  if (a.conv.kind === "DIRECT") throw new ConnectError("That only works in groups.");
  if (!a.member) throw new ConnectError("That chat is gone.", 404);
  const view = a.members.map((m) => ({ userId: m.userId, role: m.role }));
  if (change.action === "leave") {
    if (a.conv.systemKey) throw new ConnectError("This group comes with your role, so you can't leave it.");
    if (wouldOrphan(view, viewer.userId)) throw new ConnectError("Make someone else an admin before you leave.");
    await db.conversationMember.delete({ where: { conversationId_userId: { conversationId: a.conv.id, userId: viewer.userId } } });
  } else {
    if (!mayManage(a.conv, a.member)) throw new ConnectError(a.conv.systemKey ? "This group is kept in step with HQ, so its members can't be changed here." : "Only admins can change the group.", 403);
    switch (change.action) {
      case "rename": {
        const title = cleanTitle(change.title);
        if (title.length < 2) throw new ConnectError("Give the group a name.");
        await db.conversation.update({ where: { id: a.conv.id }, data: { title, ...(change.description !== undefined ? { description: change.description?.trim().slice(0, MAX_DESCRIPTION) || null } : {}) } });
        break;
      }
      case "add": {
        const ids = [...new Set(change.userIds)].filter((id) => !a.members.some((m) => m.userId === id));
        if (!ids.length) return;
        if (a.members.length + ids.length > MAX_GROUP_MEMBERS) throw new ConnectError(`A group holds up to ${MAX_GROUP_MEMBERS} people.`);
        const me = a.members.find((m) => m.userId === viewer.userId)!.user;
        const people = await db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: PERSON });
        const refused = people.filter((p) => !mayMessage(a.perms, a.myRole, connectRoleOf(p.role), { sameAmbassadorTeam: sameAmbassadorTeam(me, p) }));
        if (people.length !== ids.length || refused.length) throw new ConnectError(refused.length ? `You can't add ${refused.map(personName).join(", ")}.` : "Someone in that list is not on Connect.", 403);
        await db.conversationMember.createMany({ data: ids.map((userId) => ({ conversationId: a.conv.id, userId, addedById: viewer.userId })), skipDuplicates: true });
        break;
      }
      case "remove": {
        if (change.userId === viewer.userId) throw new ConnectError("Use Leave to leave the group.");
        if (!a.members.some((m) => m.userId === change.userId)) return;
        await db.conversationMember.delete({ where: { conversationId_userId: { conversationId: a.conv.id, userId: change.userId } } });
        await audit(viewer.userId, "group_member_removed", `conversation:${a.conv.id}`, { removed: change.userId });
        break;
      }
      case "admin": {
        if (!a.members.some((m) => m.userId === change.userId)) throw new ConnectError("That person isn't in the group.");
        if (!change.admin && wouldOrphan(view, change.userId)) throw new ConnectError("A group needs at least one admin.");
        await db.conversationMember.update({ where: { conversationId_userId: { conversationId: a.conv.id, userId: change.userId } }, data: { role: change.admin ? "ADMIN" : "MEMBER" } });
        break;
      }
      case "onlyAdminsPost": {
        if (a.conv.kind === "CHANNEL") throw new ConnectError("In a channel only admins post.");
        await db.conversation.update({ where: { id: a.conv.id }, data: { onlyAdminsPost: change.on } });
        break;
      }
    }
  }
  await bump(a.conv.id);
  const after = await db.conversationMember.findMany({ where: { conversationId: a.conv.id }, select: { userId: true } });
  announce(a.conv.id, [...new Set([...a.members.map((m) => m.userId), ...after.map((m) => m.userId)])]);
}

/** For the CEO's review: is this login an executive at all (audit rows are only written for executives). */
export const viewerIsExec = (viewer: ConnectViewer): boolean => isExec(connectRoleOf(viewer.userRole));
