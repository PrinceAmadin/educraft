/**
 * EduCraft Connect Phase 1: who may talk to whom, and the rules of direct chats, groups and channels. Pure (no
 * database): `check:connect` runs every rule. The permissions themselves live in the ConnectPermission table
 * (seeded from the blueprint's role table); these functions only read whatever rows they are given.
 */

export const CONNECT_ROLES = ["CEO", "COO", "CFO", "HOG", "AGENCY_OWNER", "WORKER", "AMBASSADOR", "CLIENT"] as const;
export type ConnectRole = (typeof CONNECT_ROLES)[number];

export interface PermissionRow {
  role: string;
  canMessage: string[];
  canOpen: string[];
  canStartCall: string[];
  enabled: boolean;
}

/** The blueprint's role table: the same rows the migration seeds. Used when the table cannot be read, never instead of it. */
export const DEFAULT_PERMISSIONS: PermissionRow[] = [
  { role: "CEO", canMessage: ["COO", "CFO", "HOG"], canOpen: ["PROJECT_ROOMS_ALL", "EXEC_SPACE", "RECORDINGS", "AUDIT_LOG"], canStartCall: ["COO", "CFO", "HOG"], enabled: true },
  { role: "COO", canMessage: ["CLIENT", "WORKER", "CEO", "CFO", "HOG"], canOpen: ["PROJECT_ROOMS_ALL", "SUPPORT_INBOX", "EXEC_SPACE"], canStartCall: ["CLIENT", "WORKER", "CEO", "CFO", "HOG"], enabled: true },
  { role: "CFO", canMessage: ["CEO", "COO", "HOG"], canOpen: ["FINANCE_ALERTS", "EXEC_SPACE"], canStartCall: ["CEO", "COO", "HOG"], enabled: true },
  { role: "HOG", canMessage: ["CEO", "COO", "CFO", "AMBASSADOR", "AGENCY_OWNER"], canOpen: ["AMBASSADOR_CHANNELS", "EXEC_SPACE"], canStartCall: ["CEO", "COO", "CFO", "AMBASSADOR", "AGENCY_OWNER"], enabled: true },
  { role: "AGENCY_OWNER", canMessage: ["HOG", "AMBASSADOR"], canOpen: ["OWN_GROUPS"], canStartCall: ["HOG"], enabled: false },
  { role: "WORKER", canMessage: ["COO"], canOpen: ["PROJECT_ROOMS_ASSIGNED"], canStartCall: ["COO"], enabled: true },
  { role: "AMBASSADOR", canMessage: ["HOG", "AGENCY_OWNER", "AMBASSADOR"], canOpen: ["OWN_GROUPS"], canStartCall: ["HOG"], enabled: true },
  { role: "CLIENT", canMessage: [], canOpen: ["PROJECT_ROOMS_OWN"], canStartCall: [], enabled: true },
];

/** An HQ login's Connect role. OPS_MANAGER is retired and counts as the COO (rbac.ts). */
export function connectRoleOf(userRole: string | null | undefined): ConnectRole | null {
  switch (userRole) {
    case "SUPER_ADMIN":
      return "CEO";
    case "COO":
    case "OPS_MANAGER":
      return "COO";
    case "CO_CEO_CFO":
      return "CFO";
    case "HOG":
      return "HOG";
    case "WORKER":
      return "WORKER";
    case "AMBASSADOR":
      return "AMBASSADOR";
    case "CLIENT":
      return "CLIENT";
    default:
      return null;
  }
}

export const EXEC_ROLES: readonly ConnectRole[] = ["CEO", "COO", "CFO", "HOG"];
export const isExec = (r: ConnectRole | null): boolean => r !== null && EXEC_ROLES.includes(r);

function row(perms: PermissionRow[], role: ConnectRole): PermissionRow | undefined {
  return perms.find((p) => p.role === role);
}

export function roleEnabled(perms: PermissionRow[], role: ConnectRole | null): boolean {
  return role !== null && Boolean(row(perms, role)?.enabled);
}

/** Facts about the two people that the table alone cannot know. */
export interface PairFacts {
  /** Ambassadors: one is the other's Core, or both are Subs of the same Core. */
  sameAmbassadorTeam?: boolean;
}

/**
 * May `from` start (or keep writing in) a direct chat with `to`? Both roles must be switched on, the table must say
 * so, and the blueprint's hard rules hold whatever the table says: workers never message workers, nobody but the COO
 * messages a client, a client starts nothing, and an ambassador reaches another ambassador only within their team.
 */
export function mayMessage(perms: PermissionRow[], from: ConnectRole | null, to: ConnectRole | null, facts: PairFacts = {}): boolean {
  if (!from || !to || !roleEnabled(perms, from) || !roleEnabled(perms, to)) return false;
  if (!row(perms, from)!.canMessage.includes(to)) return false;
  if (from === "WORKER" && to === "WORKER") return false;
  if (to === "CLIENT" && from !== "COO") return false;
  if (from === "CLIENT") return false;
  if (from === "AMBASSADOR" && to === "AMBASSADOR" && !facts.sameAmbassadorTeam) return false;
  return true;
}

/** A direct chat already open is a conversation between two people: either side may answer if either may message the other. */
export function mayWriteDirect(perms: PermissionRow[], me: ConnectRole | null, other: ConnectRole | null, facts: PairFacts = {}): boolean {
  return mayMessage(perms, me, other, facts) || mayMessage(perms, other, me, facts);
}

export function mayOpen(perms: PermissionRow[], role: ConnectRole | null, area: string): boolean {
  return role !== null && roleEnabled(perms, role) && row(perms, role)!.canOpen.includes(area);
}

/** One direct chat per pair, whoever starts it. */
export function directKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

// ── Groups ──────────────────────────────────────────────────────────────

export const MAX_GROUP_MEMBERS = 256;
export const MAX_TITLE = 60;
export const MAX_DESCRIPTION = 300;

/** Who may make a group: executives (any people they may message) and a Core for their own team. */
export function mayCreateGroup(role: ConnectRole | null): boolean {
  return role === "CEO" || role === "COO" || role === "CFO" || role === "HOG" || role === "AMBASSADOR";
}

export function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
}

export interface GroupMemberView {
  userId: string;
  role: "MEMBER" | "ADMIN";
}

/** May this member post? In a channel or an admins-only group only admins do. */
export function mayPost(conv: { kind: string; onlyAdminsPost: boolean; systemKey?: string | null }, me: GroupMemberView | null): boolean {
  if (!me) return false;
  if (conv.kind === "CHANNEL" || conv.onlyAdminsPost) return me.role === "ADMIN";
  return true;
}

/** Admins rename, add, remove and set admins; a built-in group's members come from HQ's data, so nobody edits them by hand. */
export function mayManage(conv: { systemKey?: string | null }, me: GroupMemberView | null): boolean {
  return Boolean(me && me.role === "ADMIN" && !conv.systemKey);
}

/** The last admin cannot leave or be demoted without another admin, or the group would be stuck. */
export function wouldOrphan(members: GroupMemberView[], leavingOrDemoted: string): boolean {
  const admins = members.filter((m) => m.role === "ADMIN");
  const others = members.filter((m) => m.userId !== leavingOrDemoted);
  return others.length > 0 && admins.length === 1 && admins[0].userId === leavingOrDemoted;
}

// ── Per-person chat settings ───────────────────────────────────────────

export const MUTE_CHOICES = { "8h": 8 * 3_600_000, "1w": 7 * 86_400_000, always: 100 * 365 * 86_400_000 } as const;
export type MuteChoice = keyof typeof MUTE_CHOICES | "off";

export function muteUntil(choice: MuteChoice, now = Date.now()): Date | null {
  return choice === "off" ? null : new Date(now + MUTE_CHOICES[choice]);
}

export function isMuted(mutedUntil: Date | string | null | undefined, now = Date.now()): boolean {
  return Boolean(mutedUntil && new Date(mutedUntil).getTime() > now);
}

/** A new message brings an archived chat back to the list, as on WhatsApp. */
export function isArchived(archivedAt: Date | string | null | undefined, lastMessageAt: Date | string | null | undefined): boolean {
  if (!archivedAt) return false;
  return !lastMessageAt || new Date(lastMessageAt).getTime() <= new Date(archivedAt).getTime();
}

/** The chat list's order: the newest message first; a chat with nothing in it by when it was made. */
export function listOrder<T extends { lastMessageAt: string | null; createdAt: string }>(a: T, b: T): number {
  return (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt);
}

// ── Audit ──────────────────────────────────────────────────────────────

export type AuditAction = "opened_outside_area" | "super_admin_opened" | "deleted_for_everyone" | "exported" | "group_member_removed";

/** Does opening this chat need an audit row? Members never do; the CEO opening anyone's chat and an executive outside their area always do. */
export function auditForOpening(viewerRole: ConnectRole | null, isMember: boolean): AuditAction | null {
  if (isMember) return null;
  if (viewerRole === "CEO") return "super_admin_opened";
  if (isExec(viewerRole)) return "opened_outside_area";
  return null;
}

/** Connect never shows money: a message naming a commission, bucket, draw or earnings is fine to send, but no screen of Connect reads those tables. */
export const NEVER_SHOWN = ["commissions", "buckets", "draws", "earnings"] as const;


// ── Typing and online status (1.8) ───────────────────────────────────────────

/** While someone types, their screen says so at most this often; the other screen shows it for TYPING_SHOW_MS. */
export const TYPING_SEND_EVERY_MS = 3_000;
export const TYPING_SHOW_MS = 6_000;
/** Each open HQ screen says "still here" this often; someone seen within ONLINE_WITHIN_MS is online. */
export const PRESENCE_PING_MS = 60_000;
export const ONLINE_WITHIN_MS = 2 * 60_000;
/** The server writes "last seen" at most this often per person (a ping between writes changes nothing). */
export const PRESENCE_WRITE_EVERY_MS = 45_000;

export function isOnline(lastSeenAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;
  return now - new Date(lastSeenAt).getTime() < ONLINE_WITHIN_MS;
}

/** "online", "last seen today at 14:02", "last seen yesterday at 09:10", "last seen 12 Dec"; "" when never seen. */
export function lastSeenLabel(lastSeenAt: Date | string | null | undefined, now = Date.now(), timeZone = "Africa/Lagos"): string {
  if (!lastSeenAt) return "";
  if (isOnline(lastSeenAt, now)) return "online";
  const d = new Date(lastSeenAt);
  const day = (x: Date) => x.toLocaleDateString("en-GB", { timeZone });
  const at = d.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
  if (day(d) === day(new Date(now))) return `last seen today at ${at}`;
  if (day(d) === day(new Date(now - 86_400_000))) return `last seen yesterday at ${at}`;
  const sameYear = d.toLocaleDateString("en-GB", { timeZone, year: "numeric" }) === new Date(now).toLocaleDateString("en-GB", { timeZone, year: "numeric" });
  return `last seen ${d.toLocaleDateString("en-GB", { timeZone, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })}`;
}
