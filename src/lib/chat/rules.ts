/**
 * The chat's rules, shared by the server and the screen (no database here). The base of EduCraft's own
 * messenger: today the Team chat and the client chat on each project.
 */

export type ChatKind = "PROJECT_TEAM" | "PROJECT_CLIENT";
export type ChatSide = "WORKER" | "STAFF" | "CLIENT";
export type Tick = "sent" | "delivered" | "read";

/** WhatsApp's own limit for editing. */
export const EDIT_WINDOW_MS = 15 * 60_000;
/** How long the author may still delete a message for everyone. */
export const DELETE_WINDOW_MS = 48 * 3_600_000;
export const MAX_PINS = 3;
export const MAX_BODY = 4000;
export const MAX_FILES_PER_MESSAGE = 5;
/** WhatsApp's six quick reactions. They are something people send, not an icon of the interface. */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
export type Reaction = (typeof REACTIONS)[number];
/** One bell and phone alert per chat per this long while the earlier message is still unread. */
export const ALERT_QUIET_MS = 2 * 60_000;
/** How often an open chat asks for news. */
export const POLL_MS = 3_500;
/** While the live connection is up, a slow safety poll in case an event is missed. */
export const LIVE_POLL_MS = 30_000;

/** Who sits on each side of a chat. The Team chat: the specialist and the office; the client chat: the client and EduCraft. */
export function sidesOf(kind: ChatKind): readonly [ChatSide, ChatSide] {
  return kind === "PROJECT_TEAM" ? ["WORKER", "STAFF"] : ["CLIENT", "STAFF"];
}

export function otherSide(kind: ChatKind, side: ChatSide): ChatSide {
  const [a, b] = sidesOf(kind);
  return side === a ? b : a;
}

/** Whether a person on this side may be in this chat at all. The client never reaches the Team chat, a worker never the client chat. */
export function sideMayJoin(kind: ChatKind, side: ChatSide): boolean {
  return sidesOf(kind).includes(side);
}

export interface OwnMessage {
  authorUserId: string;
  kind: "TEXT" | "VOICE" | "FILE";
  createdAt: Date | string;
  deletedAt: Date | string | null;
}

const age = (m: { createdAt: Date | string }, now: number) => now - new Date(m.createdAt).getTime();

export function canEdit(m: OwnMessage, userId: string, now = Date.now()): boolean {
  return m.authorUserId === userId && !m.deletedAt && m.kind === "TEXT" && age(m, now) <= EDIT_WINDOW_MS;
}

export function canDelete(m: OwnMessage, userId: string, now = Date.now()): boolean {
  return m.authorUserId === userId && !m.deletedAt && age(m, now) <= DELETE_WINDOW_MS;
}

/** The ticks on your own message. */
export function tickFor(m: { deliveredAt: Date | string | null; readAt: Date | string | null }): Tick {
  return m.readAt ? "read" : m.deliveredAt ? "delivered" : "sent";
}

export function isReaction(x: unknown): x is Reaction {
  return typeof x === "string" && (REACTIONS as readonly string[]).includes(x);
}

/** Pinning a fourth message lets go of the oldest pin, as WhatsApp does. Returns the pins to let go of. */
export function pinsToRelease(pinned: readonly { id: string; pinnedAt: Date | string }[], max = MAX_PINS): string[] {
  const sorted = [...pinned].sort((a, b) => new Date(a.pinnedAt).getTime() - new Date(b.pinnedAt).getTime());
  return sorted.slice(0, Math.max(0, sorted.length - (max - 1))).map((p) => p.id);
}

/** A reaction tap: the same emoji again takes it off; another replaces it. One per person per message. */
export function nextReaction(current: string | null, tapped: Reaction): Reaction | null {
  return current === tapped ? null : tapped;
}

/** Skip the alert when the same side already sent something in this chat a moment ago that is still unread. */
export function shouldAlert(lastUnreadFromSameSide: Date | null, now = Date.now()): boolean {
  return !lastUnreadFromSameSide || now - lastUnreadFromSameSide.getTime() >= ALERT_QUIET_MS;
}

/** A name to show for a person: never a login email. */
export function displayName(candidates: readonly (string | null | undefined)[], fallback: string): string {
  for (const c of candidates) {
    const t = c?.trim();
    if (t && !t.includes("@")) return t;
  }
  return fallback;
}

/** "Today", "Yesterday", or "Mon 14 Dec" (with the year when it is not this year), in the viewer's own time zone. */
export function dayLabel(at: Date | string, now = new Date()): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

export function dayKey(at: Date | string): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** What a quoted or listed message says in one line. */
export function previewOf(m: { kind: "TEXT" | "VOICE" | "FILE"; body: string; voiceDurationSec?: number | null; fileNames?: string[]; deletedAt?: Date | string | null }): string {
  if (m.deletedAt) return "This message was deleted";
  if (m.kind === "VOICE") return `Voice note (${clock(m.voiceDurationSec ?? 0)})`;
  const text = m.body.trim();
  if (text) return text.length > 140 ? `${text.slice(0, 137)}…` : text;
  const names = m.fileNames ?? [];
  if (names.length === 1) return names[0];
  return names.length ? `${names.length} files` : "";
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Photos show in the chat; everything else is a file card. */
export function isPhoto(fileName: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(fileName);
}

/** Connect 1.11: phone videos (MP4 from Android, MOV from iPhone, 3GP from older phones). */
export function isVideo(fileName: string): boolean {
  return /\.(mp4|mov|3gp)$/i.test(fileName);
}

export function isAudio(fileName: string): boolean {
  return /\.(ogg|opus|webm|m4a|mp3|wav|aac)$/i.test(fileName);
}
