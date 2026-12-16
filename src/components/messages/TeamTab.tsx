import { MessageThread } from "@/components/messages/MessageThread";
import type { ThreadMessage } from "@/lib/services/client-messages";

const TEXT = {
  heading: "Team",
  worker: "Ask the COO anything about this project here. The client never sees this.",
  staff: (name: string) => `You and ${name}, with every hand-over on this project. The client never sees this.`,
  empty: "Nothing yet. Write the first message.",
  workerPlaceholder: "Write to the COO…",
  staffPlaceholder: (name: string) => `Write to ${name}…`,
  workerNote: "The COO is told at once.",
  staffNote: (name: string) => `${name} is told at once.`,
} as const;

export const teamLabel = (unread: number) => (unread > 0 ? `Team · ${unread}` : "Team");

/** The thread between the specialist and the office, on both project pages. */
export function TeamTab({ side, projectCode, initial, otherName }: { side: "WORKER" | "STAFF"; projectCode: string; initial: ThreadMessage[]; otherName: string | null }) {
  const name = otherName ?? "the specialist";
  const worker = side === "WORKER";
  return (
    <section className="max-w-3xl space-y-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">{TEXT.heading}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{worker ? TEXT.worker : TEXT.staff(name)}</p>
      </div>
      <MessageThread
        endpoint={`/api/${worker ? "worker" : "admin"}/projects/${encodeURIComponent(projectCode)}/team`}
        viewer={worker ? "CLIENT" : "ADMIN"}
        initial={initial}
        otherName={worker ? "The office" : name}
        emptyHint={TEXT.empty}
        readOnly={!worker && !otherName}
        words={{ other: worker ? "The office" : name, placeholder: worker ? TEXT.workerPlaceholder : TEXT.staffPlaceholder(name), note: worker ? TEXT.workerNote : TEXT.staffNote(name) }}
      />
    </section>
  );
}
