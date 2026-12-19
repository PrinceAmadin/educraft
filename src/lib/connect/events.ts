/**
 * EduCraft Connect live events (0.5). Pure: shared by the server that sends them and the browser that hears them.
 *
 * An event never carries content: no message text, no names, no ids of people, no counts. It only says "this
 * changed, look again", and the screen re-reads through HQ's own routes, which already mask for whoever is
 * looking (the client sees EduCraft HQ, a worker sees the Client ID). So no live event can leak anything,
 * whichever channel it reaches, and a new kind of masking never needs a second copy here.
 */

export const LIVE_EVENT = "live";
export const SERVER_SENDER = "educraft-hq-server";

export type LiveChatSlug = "team" | "client";

export type LiveEvent =
  /** A project chat changed: a message, an edit, a delete, a reaction, a pin, or ticks (delivered / read). */
  | { t: "chat"; project: string; code: string; chat: LiveChatSlug }
  /** A Connect chat (direct, group or channel) changed, or its members did. */
  | { t: "conv"; id: string }
  /** Something new in the bell (a notification row was written for this person). */
  | { t: "bell" }
  /**
   * Someone on the other side of a project chat is typing (1.8). It names nobody: it only reaches the other side
   * (the office's typing goes to the client or the specialist, theirs to the office), so the screen already knows
   * who it is, and a client only ever reads "EduCraft HQ".
   */
  | { t: "typing"; project: string; code: string; chat: LiveChatSlug }
  /** A member of a Connect chat is typing; `by` is their HQ user id, which every member already sees in the chat's header. */
  | { t: "ctyping"; id: string; by: string };

export function chatEvent(projectDbId: string, projectCode: string, chat: LiveChatSlug): LiveEvent {
  return { t: "chat", project: projectDbId, code: projectCode, chat };
}

export const BELL_EVENT: LiveEvent = { t: "bell" };

export function convEvent(conversationId: string): LiveEvent {
  return { t: "conv", id: conversationId };
}

export function typingEvent(projectDbId: string, projectCode: string, chat: LiveChatSlug): LiveEvent {
  return { t: "typing", project: projectDbId, code: projectCode, chat };
}

export function convTypingEvent(conversationId: string, userId: string): LiveEvent {
  return { t: "ctyping", id: conversationId, by: userId };
}

export function isTypingEvent(e: LiveEvent): e is Extract<LiveEvent, { t: "typing" | "ctyping" }> {
  return e.t === "typing" || e.t === "ctyping";
}

/** Every key an event may carry: `check:connect` fails if one grows a field that could hold content. */
export const ALLOWED_KEYS: Record<LiveEvent["t"], readonly string[]> = { chat: ["t", "project", "code", "chat"], conv: ["t", "id"], bell: ["t"], typing: ["t", "project", "code", "chat"], ctyping: ["t", "id", "by"] };

export function userTopic(userId: string): string {
  return `user:${userId}`;
}

/** Read an event that arrived from the network; anything unexpected is dropped. */
export function parseLiveEvent(raw: unknown): LiveEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (e.t === "bell") return BELL_EVENT;
  if (e.t === "conv" && typeof e.id === "string" && e.id.length > 0 && e.id.length < 60) return convEvent(e.id);
  const okId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 60;
  if (e.t === "ctyping" && okId(e.id) && okId(e.by)) return convTypingEvent(e.id, e.by);
  if (e.t === "typing" && okId(e.project) && okId(e.code) && (e.chat === "team" || e.chat === "client")) return typingEvent(e.project, e.code, e.chat);
  if (e.t === "chat" && typeof e.project === "string" && typeof e.code === "string" && (e.chat === "team" || e.chat === "client")) {
    return chatEvent(e.project, e.code, e.chat);
  }
  return null;
}

/** Does this event concern the chat a screen shows? The screen knows its chat by its own address. */
export function eventMatchesEndpoint(event: LiveEvent, endpoint: string): boolean {
  if (event.t === "conv" || event.t === "ctyping") {
    const c = /\/api\/connect\/conversations\/([^/?#]+)\/messages(?:[?#]|$)/.exec(endpoint);
    return Boolean(c) && decodeURIComponent(c![1]) === event.id;
  }
  if (event.t !== "chat" && event.t !== "typing") return false;
  const m = /\/projects\/([^/?#]+)\/chat\/(team|client)(?:[?#]|$)/.exec(endpoint);
  if (!m || m[2] !== event.chat) return false;
  const id = decodeURIComponent(m[1]);
  return id === event.project || id === event.code;
}
