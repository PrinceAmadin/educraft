import type { ChatSide, Tick } from "@/lib/chat/rules";

/** One line of a chat as the screen gets it. */
export interface ChatItem {
  id: string;
  /** Written by the person looking at it (right-hand side). */
  mine: boolean;
  side: ChatSide;
  authorName: string;
  authorUserId: string;
  kind: "TEXT" | "VOICE" | "FILE";
  body: string;
  voiceDurationSec: number | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** The founder only: what a deleted message said, for disputes. */
  deletedOriginal?: string | null;
  replyTo: { id: string; authorName: string; preview: string } | null;
  attachments: { id: string; fileName: string; fileSize: number | null }[];
  reactions: { emoji: string; count: number; mine: boolean; names: string[] }[];
  pinned: boolean;
  /** Your own messages only. */
  tick: Tick | null;
  /** The Team chat's hand-overs ("Sent to QA"): something that happened, not something somebody wrote. */
  event?: string;
}

export interface ChatState {
  items: ChatItem[];
  /** Ask again with this; an unchanged chat answers 204. */
  version: string;
}
