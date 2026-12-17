/**
 * The client chat (client <-> EduCraft on a project) as the rest of HQ asks about it: the client inbox, the
 * counts, and staff writing to a client from elsewhere. The chat itself lives in services/chat.ts since
 * 17 Dec 2026 (the base of EduCraft's own messenger). Workers never see this chat.
 */

import { db } from "@/lib/db";
import { previewOf } from "@/lib/chat/rules";
import type { ChatItem } from "@/lib/chat/types";
import { ChatError, sendMessage, unreadByProject } from "@/lib/services/chat";

/** Kept under its old name for the operations routes. */
export { ChatError as MessageError };

/** Staff (or the client) writing in the client chat from outside the chat screen, e.g. "Request client update". */
export function postMessage(input: { projectDbId: string; authorUserId: string; side: "ADMIN" | "CLIENT"; body: string }): Promise<ChatItem> {
  return sendMessage({
    projectDbId: input.projectDbId,
    kind: "PROJECT_CLIENT",
    viewer: { userId: input.authorUserId, side: input.side === "CLIENT" ? "CLIENT" : "STAFF" },
    body: input.body,
  });
}

export interface InboxRow {
  projectDbId: string;
  projectCode: string;
  clientName: string;
  lastMessage: string;
  lastAt: string;
  /** Client messages the team has not opened yet. */
  unread: number;
}

/** Chats waiting on EduCraft: the latest message is from the client. Oldest waiting first, so nobody is left hanging. */
export async function listUnansweredThreads(): Promise<InboxRow[]> {
  const chats = await db.conversation.findMany({
    where: { kind: "PROJECT_CLIENT", projectId: { not: null }, lastMessageAt: { not: null } },
    select: {
      projectId: true,
      project: { select: { projectId: true, client: { select: { fullName: true } } } },
      messages: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { authorSide: true, kind: true, body: true, voiceDurationSec: true, createdAt: true, files: { select: { fileName: true } } },
      },
    },
  });
  const waiting = chats.filter((c) => c.project && c.messages[0]?.authorSide === "CLIENT");
  if (!waiting.length) return [];
  const unread = await unreadByProject(waiting.map((c) => c.projectId!), "PROJECT_CLIENT", "STAFF");
  return waiting
    .map((c) => {
      const m = c.messages[0];
      return {
        projectDbId: c.projectId!,
        projectCode: c.project!.projectId,
        clientName: c.project!.client.fullName,
        lastMessage: previewOf({ ...m, fileNames: m.files.map((f) => f.fileName) }),
        lastAt: m.createdAt.toISOString(),
        unread: unread.get(c.projectId!) ?? 0,
      };
    })
    .sort((a, b) => a.lastAt.localeCompare(b.lastAt));
}

/** For the Command Center: chats waiting on us, and how many for more than a day. */
export async function countUnansweredThreads(): Promise<{ total: number; overADay: number }> {
  const rows = await listUnansweredThreads();
  const dayAgo = Date.now() - 86_400_000;
  return { total: rows.length, overADay: rows.filter((r) => new Date(r.lastAt).getTime() < dayAgo).length };
}
