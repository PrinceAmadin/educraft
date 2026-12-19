import Link from "next/link";
import { LuExternalLink, LuMessageCircle } from "react-icons/lu";
import { getChat } from "@/lib/services/chat";
import { auth } from "@/lib/auth";
import { listUpdates } from "@/lib/services/client-updates";
import { ChatView } from "@/components/chat/ChatView";
import { PostUpdateForm } from "@/components/projects/client/PostUpdateForm";
import { AdminUpdatesList } from "@/components/projects/client/AdminUpdatesList";
import { ExpectedDeliveryEditor } from "@/components/projects/client/ExpectedDeliveryEditor";
import { ClientUpdateTab } from "@/components/projects/tabs/ClientUpdateTab";
import { toWaNumber, waLink } from "@/lib/whatsapp";
import { siteUrl } from "@/lib/site-url";
import { clientProjectPath } from "@/lib/services/client-notify";
import { db } from "@/lib/db";
import type { ProjectDetail } from "@/lib/services/projects";
import type { ResearchSummary } from "@/lib/services/research-summary";
import { callName } from "@/lib/call-name";

/**
 * Everything the client sees from EduCraft, managed in one place: the message
 * thread (workers never see it), the activity feed, the delivery date shown to
 * the client, and the WhatsApp messages to send by hand.
 *
 * The thread is read with markRead false: this tab is mounted, hidden, every
 * time the project page opens. It is marked read when it is actually on screen.
 */
export async function ClientMessagesTab({
  project,
  researchSummary,
}: {
  project: ProjectDetail;
  researchSummary: ResearchSummary | null;
}) {
  const session = await auth();
  const [chat, updates, research] = await Promise.all([
    getChat(project.id, "PROJECT_CLIENT", { userId: session?.user?.id ?? "", side: "STAFF", founder: session?.user?.role === "SUPER_ADMIN" }),
    listUpdates(project.id, { includeHidden: true, take: 60 }),
    db.researchJob.findUnique({
      where: { projectId: project.id },
      select: {
        releasedToClientAt: true,
        shareToken: true,
        supervisorViews: true,
        supervisorFirstViewedAt: true,
        supervisorLastViewedAt: true,
      },
    }),
  ]);
  const firstName = callName(project.client.fullName, null, "the client");
  const wa = toWaNumber(project.client.phone);

  return (
    <div className="space-y-12">
      <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">Messages with {firstName}</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              The client writes from their dashboard. Workers never see this thread.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {wa ? (
              <a
                href={waLink(wa, `Hi ${firstName}, this is EduCraft about your project ${project.projectId}. `)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-zone px-3 text-sm font-medium text-foreground transition-colors hover:bg-elevated"
              >
                <LuMessageCircle className="size-4 text-primary" aria-hidden />
                WhatsApp {firstName}
              </a>
            ) : null}
            <Link
              href={`/admin/projects/${project.projectId}/client-preview`}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-zone px-3 text-sm font-medium text-foreground transition-colors hover:bg-elevated"
            >
              <LuExternalLink className="size-4 text-primary" aria-hidden />
              See what the client sees
            </Link>
          </div>
        </div>
        <div className="max-w-3xl">
          <ChatView
            endpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/chat/client`}
            initial={chat!}
            placeholder={`Message ${firstName}`}
            emptyHint="No messages yet. Anything you write here reaches the client's dashboard and email."
            note={`${firstName} sees this on their dashboard and gets an email.`}
            uploadEndpoint={`/api/admin/projects/${encodeURIComponent(project.projectId)}/upload`}
            filesBase={`/api/admin/projects/${encodeURIComponent(project.projectId)}/files`}
            founder={session?.user?.role === "SUPER_ADMIN"}
            typingName={firstName}
          />
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Delivery date shown to the client</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Separate from the internal deadline. It moves on by itself while the project waits for the client.
          </p>
        </div>
        <ExpectedDeliveryEditor
          projectCode={project.projectId}
          current={project.expectedDeliveryAt ? project.expectedDeliveryAt.toISOString() : null}
        />
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Updates the client sees</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Payments and progress are added by themselves. Post your own in words the client should read.
          </p>
        </div>
        <PostUpdateForm projectCode={project.projectId} />
        <AdminUpdatesList projectCode={project.projectId} updates={updates} />
      </section>

      <section className="space-y-4">
        <ClientUpdateTab
          clientFullName={project.client.fullName}
          projectCode={project.projectId}
          clientId={project.client.clientId}
          clientPhone={project.client.phone}
          documentsUrl={`${siteUrl()}${clientProjectPath(project.projectId, "documents")}`}
          supervisorUrl={research?.shareToken ? `${siteUrl()}/research/${research.shareToken}` : null}
          supervisorViews={research?.supervisorViews ?? 0}
          supervisorFirstViewedAt={research?.supervisorFirstViewedAt ? research.supervisorFirstViewedAt.toISOString() : null}
          supervisorLastViewedAt={research?.supervisorLastViewedAt ? research.supervisorLastViewedAt.toISOString() : null}
          shared={Boolean(research?.releasedToClientAt)}
          summary={researchSummary}
        />
      </section>
    </div>
  );
}
