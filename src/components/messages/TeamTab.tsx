import { ChatView } from "@/components/chat/ChatView";
import type { ChatState } from "@/lib/chat/types";

const TEXT = {
  heading: "Team",
  worker: "Ask the COO anything about this project here. The client never sees this.",
  staff: (name: string) => `You and ${name}, with every hand-over on this project. The client never sees this.`,
  empty: "Nothing yet. Write the first message, or tap the mic for a voice note.",
  workerPlaceholder: "Message the COO",
  staffPlaceholder: (name: string) => `Message ${name}`,
  workerNote: "The COO is told at once.",
  staffNote: (name: string) => `${name} is told at once.`,
} as const;

export const teamLabel = (unread: number) => (unread > 0 ? `Team · ${unread}` : "Team");

/** The chat between the specialist and the office, on both project pages. */
export function TeamTab({ side, projectCode, initial, otherName, founder }: { side: "WORKER" | "STAFF"; projectCode: string; initial: ChatState; otherName: string | null; founder?: boolean }) {
  const name = otherName ?? "the specialist";
  const worker = side === "WORKER";
  const base = `/api/${worker ? "worker" : "admin"}/projects/${encodeURIComponent(projectCode)}`;
  return (
    <section className="max-w-3xl space-y-3">
      <div>
        <h2 className="text-base font-semibold text-foreground">{TEXT.heading}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{worker ? TEXT.worker : TEXT.staff(name)}</p>
      </div>
      <ChatView
        endpoint={`${base}/chat/team`}
        uploadEndpoint={`${base}/upload`}
        filesBase={`${base}/files`}
        initial={initial}
        placeholder={worker ? TEXT.workerPlaceholder : TEXT.staffPlaceholder(name)}
        emptyHint={TEXT.empty}
        note={worker ? TEXT.workerNote : TEXT.staffNote(name)}
        readOnly={!worker && !otherName && initial.items.every((i) => i.event)}
        founder={founder}
        typingName={worker ? "EduCraft HQ" : (otherName?.split(" ")[0] ?? "The specialist")}
      />
    </section>
  );
}
