import Link from "next/link";
import { LiveRefresh } from "@/components/connect/LiveRefresh";
import { LuCalendarClock, LuCircleCheck, LuHourglass, LuPause, LuTriangleAlert } from "react-icons/lu";
import { ClientFormattingReportCard } from "@/components/client/ClientFormattingReportCard";
import { clientFormattingReport } from "@/lib/formatting/run";
import { FormattingTierPanel } from "@/components/formatting/FormattingTierPanel";
import { formatTierFor, pagesLine } from "@/lib/formatting/rules";
import { TIER_COPY } from "@/lib/formatting/tier-copy";
import type { ClientProjectView } from "@/lib/services/client-portal";
import { getClientPayments, papersFromReport } from "@/lib/services/client-portal";
import { PAPERS_ORDER_TEXT } from "@/lib/publication/papers-order-rules";
import { listUpdates } from "@/lib/services/client-updates";
import { getChat } from "@/lib/services/chat";
import { auth } from "@/lib/auth";
import { ClientRegistrationCard, RegistrationSummary } from "@/components/client/ClientRegistrationCard";
import { getRegistrationView } from "@/lib/services/registration-view";
import { REGISTRATION_TEXT } from "@/lib/registration/rules";
import { ClientProjectTabs, REGISTRATION_TABS, type ClientTabKey } from "@/components/client/ClientProjectTabs";
import { StatusStepper } from "@/components/client/StatusStepper";
import { ClientActivityFeed } from "@/components/client/ClientActivityFeed";
import { ClientPaymentsPanel } from "@/components/client/ClientPaymentsPanel";
import { ClientSlidesCharges } from "@/components/client/ClientSlidesCharges";
import { ClientPayButton } from "@/components/client/ClientPayButton";
import { ChatView } from "@/components/chat/ChatView";
import { ClientDocumentsTab } from "@/components/client/ClientDocumentsTab";
import { ClientSupervisorTab } from "@/components/client/ClientSupervisorTab";
import { ClientCorrectionsCard } from "@/components/corrections/ClientCorrectionsCard";
import { getClientCorrections } from "@/lib/services/corrections/intake";
import { ClientDataPauseBanner } from "@/components/client/ClientDataPauseBanner";
import { getClientPauseView } from "@/lib/services/client-data-pause";
import { ClientTopicCard } from "@/components/client/ClientTopicCard";
import { ClientQuestionnaireCard } from "@/components/questionnaire/ClientQuestionnaireCard";
import { getClientQuestionnaire } from "@/lib/services/questionnaire";
import { getTopicView } from "@/lib/services/topic-view";
import { ClientTopicChangeCard } from "@/components/client/ClientTopicChangeCard";
import { getClientTopicChanges } from "@/lib/services/topic-change";
import { getHqContact } from "@/lib/services/hq-contact";
import { getDirectTransferFor } from "@/lib/settings";
import { db } from "@/lib/db";
import { siteUrl } from "@/lib/site-url";
import { cn, formatDate, formatNaira } from "@/lib/utils";

/**
 * A client's project page body: header, tabs and the open tab. The client's
 * own page and the admin "client preview" both render THIS, so the preview is
 * exactly what the client sees. In preview mode nothing is actionable (no pay
 * buttons, no composer, no receipts) and nothing is marked read.
 */
export async function ClientProjectScreen({
  view,
  tab: asked,
  basePath,
  preview = false,
  returnedFromPaystack = false,
}: {
  view: ClientProjectView;
  tab: ClientTabKey;
  basePath: string;
  preview?: boolean;
  returnedFromPaystack?: boolean;
}) {
  const registration = view.registrationStage != null;
  // A link to a tab this project does not have opens Progress.
  const tab: ClientTabKey = (registration ? REGISTRATION_TABS.some((t) => t.key === asked) : asked !== "topic") ? asked : "progress";
  return (
    <div className="space-y-6">
      {/* A new message shows its count on the Messages tab at once (EduCraft Connect). */}
      <LiveRefresh on={["chat"]} />
      <header>
        <p className="font-mono text-sm text-muted-foreground">{view.code}</p>
        <h1 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight text-foreground sm:text-[1.75rem]">
          {view.title}
        </h1>
        {view.title !== view.serviceName ? <p className="mt-1 text-sm text-muted-foreground">{view.serviceName}</p> : null}
        {view.fromReport ? (
          // The admin preview shows the same line with nothing to click: that address is the client's own.
          preview ? (
            <p className="mt-1 text-sm text-muted-foreground">{PAPERS_ORDER_TEXT.fromReport(view.fromReport)}</p>
          ) : (
            <Link href={`/client/projects/${encodeURIComponent(view.fromReport)}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
              {PAPERS_ORDER_TEXT.fromReport(view.fromReport)}
            </Link>
          )
        ) : null}
      </header>

      <ClientProjectTabs
        basePath={basePath}
        active={tab}
        registration={registration}
        badges={{
          messages: tab === "messages" ? 0 : view.unreadMessages,
          payments:
            (view.canPayDownpayment && (!view.payOnce || view.status === "APPROVED")) || (view.canPayBalance && (view.status === "APPROVED" || view.plan?.next?.isDue))
              ? "dot"
              : undefined,
        }}
      />

      {tab === "progress" ? <ProgressTab view={view} basePath={basePath} preview={preview} /> : null}
      {tab === "topic" ? <TopicTab view={view} preview={preview} returnedFromPaystack={returnedFromPaystack} /> : null}
      {tab === "documents" ? <ClientDocumentsTab view={view} basePath={basePath} preview={preview} /> : null}
      {tab === "supervisor" ? <SupervisorTab view={view} preview={preview} /> : null}
      {tab === "corrections" ? <CorrectionsTab view={view} preview={preview} /> : null}
      {tab === "payments" ? <PaymentsTab view={view} preview={preview} returnedFromPaystack={returnedFromPaystack} /> : null}
      {tab === "messages" ? <MessagesTab view={view} preview={preview} /> : null}
    </div>
  );
}

/** A registered project's Topic tab: the approved topic, or the topics they bought (in their own card). */
async function TopicTab({ view, preview, returnedFromPaystack }: { view: ClientProjectView; preview: boolean; returnedFromPaystack: boolean }) {
  const registration = await getRegistrationView(view.id);
  if (!registration) return null;
  const waiting = registration.stage === "AWAITING_TOPIC" || registration.stage === "TOPICS_UNAPPROVED";
  const topic = waiting && view.topicStage ? await getTopicView(view.id, "client") : null;
  return (
    <div className="space-y-10">
      {returnedFromPaystack && registration.canBuyTopics ? (
        <p className="flex items-start gap-2 rounded-2xl bg-gold/10 p-4 text-sm text-foreground">
          <LuHourglass className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
          If you have just paid, we&apos;re confirming it. Refresh in a minute.
        </p>
      ) : null}
      {topic ? <ClientTopicCard key={topic.stage} projectCode={view.code} initial={topic} preview={preview} /> : null}
      <ClientRegistrationCard projectCode={view.code} view={registration} preview={preview} />
    </div>
  );
}

async function SupervisorTab({ view, preview }: { view: ClientProjectView; preview: boolean }) {
  const job = await db.researchJob.findUnique({
    where: { projectId: view.id },
    select: { status: true, shareToken: true, supervisorViews: true, supervisorFirstViewedAt: true },
  });
  const supervisorUrl =
    job?.status === "PASSED" && job.shareToken ? `${siteUrl()}/research/${job.shareToken}` : null;
  return (
    <ClientSupervisorTab
      projectCode={view.code}
      projectTitle={view.title}
      supervisorUrl={supervisorUrl}
      supervisorViews={job?.supervisorViews ?? 0}
      supervisorFirstViewedAt={job?.supervisorFirstViewedAt ? job.supervisorFirstViewedAt.toISOString() : null}
      preview={preview}
    />
  );
}

/** Correction Arm: the supervisor's corrections the client sends us, in their own tab so they are easy to find. */
async function CorrectionsTab({ view, preview }: { view: ClientProjectView; preview: boolean }) {
  const corrections = await getClientCorrections(view.id).catch((e) => {
    console.error("[client corrections tab]", e);
    return null;
  });
  if (!corrections) {
    return <p className="rounded-2xl bg-zone p-5 text-sm text-muted-foreground">This page could not be loaded just now. Refresh to try again.</p>;
  }
  return <ClientCorrectionsCard projectCode={view.code} initial={corrections} preview={preview} />;
}

async function ProgressTab({ view, basePath, preview }: { view: ClientProjectView; basePath: string; preview: boolean }) {
  if (view.registrationStage) {
    const [updates, registration] = await Promise.all([listUpdates(view.id, { take: 40 }), getRegistrationView(view.id)]);
    return (
      <div className="space-y-10">
        {registration ? (
          <div className="space-y-4">
            <RegistrationSummary view={registration} />
            {registration.stage === "AWAITING_TOPIC" || registration.stage === "TOPICS_UNAPPROVED" ? (
              <Link
                href={`${basePath}?tab=topic`}
                className="inline-flex min-h-12 items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                {REGISTRATION_TEXT.openTopic}
              </Link>
            ) : null}
          </div>
        ) : null}
        <section>
          <h2 className="mb-4 text-base font-semibold text-foreground">Updates</h2>
          <ClientActivityFeed updates={updates} />
        </section>
      </div>
    );
  }
  // A topic package shows its own card (topics, the page, the supervisor's
  // answer, Start my project) in place of the project's progress and steps.
  if (view.topicStage) {
    const [updates, topic] = await Promise.all([listUpdates(view.id, { take: 40, before: view.hideUpdatesFrom ? new Date(view.hideUpdatesFrom) : null }), getTopicView(view.id, "client")]);
    return (
      <div className="space-y-10">
        {topic ? <ClientTopicCard projectCode={view.code} initial={topic} preview={preview} /> : null}
        <section>
          <h2 className="mb-4 text-base font-semibold text-foreground">Updates</h2>
          <ClientActivityFeed updates={updates} />
        </section>
      </div>
    );
  }
  const [updates, dataPause, topicChanges, questionnaire, formattingReport, papers] = await Promise.all([
    listUpdates(view.id, { take: 40, before: view.hideUpdatesFrom ? new Date(view.hideUpdatesFrom) : null }),
    // D4: the report waiting for the client's data files (only while one is active).
    view.dataPause ? getClientPauseView(view.id) : Promise.resolve(null),
    // A topic change waiting for the client: a fee to accept, or a new topic's top-up.
    // Never let it break the page (a failed read shows nothing, as before topic changes existed).
    getClientTopicChanges(view.id)
      .then((all) => all.filter((c) => (c.status === "QUOTED" && c.fee > 0) || c.status === "ACCEPTED"))
      .catch((error) => {
        console.warn("[topic change] client card not loaded", error instanceof Error ? error.message : error);
        return [];
      }),
    // Mode 2: the questionnaire for their supervisor (nothing until it is sent).
    getClientQuestionnaire(view.id).catch(() => null),
    // A formatted (or edited) document delivered: what we noticed in the writing and left alone.
    formatTierFor(view.serviceCode)
      ? Promise.all([clientFormattingReport(view.id), getHqContact()])
          .then(([report, hq]) => (report ? { report, whatsapp: hq.whatsapp } : null))
          .catch(() => null)
      : Promise.resolve(null),
    // Papers ordered from this report, each an order of its own.
    papersFromReport(view.id).catch(() => []),
  ]);
  const { progress, countdown } = view;
  const tone = progress.tone;
  const formatTier = formatTierFor(view.serviceCode);

  return (
    <div className="space-y-10">
      {questionnaire ? <ClientQuestionnaireCard projectCode={view.code} initial={questionnaire} preview={preview} /> : null}
      {topicChanges.map((c) => (
        <ClientTopicChangeCard key={`${c.id}-${c.status}`} projectCode={view.code} change={c} preview={preview} />
      ))}
      {dataPause ? (
        <ClientDataPauseBanner
          key={`${dataPause.id}-${dataPause.round}-${dataPause.status}`}
          projectCode={view.code}
          initial={dataPause}
          preview={preview}
        />
      ) : null}
      <section
        className={cn(
          "rounded-2xl p-5",
          tone === "attention" ? "bg-gold/10" : tone === "closed" ? "bg-danger/10" : tone === "done" ? "bg-success/10" : "bg-zone"
        )}
      >
        <p className="flex items-start gap-2 text-[15px] font-medium leading-snug text-foreground">
          {tone === "attention" ? <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden /> : null}
          {tone === "paused" ? <LuPause className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden /> : null}
          {tone === "done" ? <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : null}
          {progress.headline}
        </p>
        {/* Nothing has started before the downpayment: no progress to show yet. */}
        {view.status !== "NEW" ? (
          <div className="mt-4 flex items-center gap-3">
            <div
              className="h-2 flex-1 overflow-hidden rounded-full bg-card"
              role="progressbar"
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Project progress"
            >
              <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${progress.percent}%` }} />
            </div>
            <span className="font-mono text-sm tabular-nums text-foreground">{progress.percent}%</span>
          </div>
        ) : null}
        {view.canPayDownpayment && !preview && (!view.payOnce || view.status === "APPROVED") ? (
          <div className="mt-4">
            <ClientPayButton projectCode={view.code} leg="downpayment" label={view.payOnce ? PAPERS_ORDER_TEXT.client.payButton(formatNaira(view.downpaymentAmount)) : `Pay ${formatNaira(view.downpaymentAmount)} to start`} />
          </div>
        ) : null}
      </section>

      {countdown.label ? (
        <section className="flex items-start gap-3">
          <LuCalendarClock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          <div>
            <p className="meta-label">Expected delivery</p>
            {countdown.date ? <p className="mt-0.5 font-mono text-lg text-foreground">{formatDate(countdown.date)}</p> : null}
            <p
              className={cn(
                "mt-0.5 text-sm",
                countdown.tone === "danger"
                  ? "text-danger"
                  : countdown.tone === "gold"
                    ? "text-gold"
                    : countdown.tone === "success"
                      ? "text-success"
                      : "text-muted-foreground"
              )}
            >
              {countdown.label}
            </p>
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-4 text-base font-semibold text-foreground">Steps</h2>
        <StatusStepper steps={progress.steps} />
      </section>

      {papers.length > 0 ? (
        <section>
          <h2 className="mb-2 text-base font-semibold text-foreground">{PAPERS_ORDER_TEXT.listHeading}</h2>
          <ul className="divide-y divide-border/80">
            {papers.map((p) => (
              <li key={p.code} className="py-3">
                {preview ? (
                  <p className="text-sm text-foreground">{p.title}</p>
                ) : (
                  <Link href={`/client/projects/${encodeURIComponent(p.code)}`} className="flex min-h-11 items-center text-sm font-medium text-primary hover:underline">
                    {p.title}
                  </Link>
                )}
                <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {formattingReport ? <ClientFormattingReportCard report={formattingReport.report} projectCode={view.code} whatsapp={formattingReport.whatsapp} /> : null}

      {formatTier ? (
        <div className="space-y-3">
          <FormattingTierPanel tier={formatTier} heading={`What you ordered: ${TIER_COPY[formatTier].name}`} />
          {view.billedPages && view.billedWords ? (
            <p className="text-sm text-muted-foreground">
              Priced on <span className="font-mono tabular-nums text-foreground">{pagesLine(view.billedWords, view.billedPages)}</span> counted in the file you sent us.
            </p>
          ) : null}
        </div>
      ) : null}

      <section>
        <h2 className="mb-4 text-base font-semibold text-foreground">Updates</h2>
        <ClientActivityFeed updates={updates} />
      </section>
    </div>
  );
}

async function PaymentsTab({
  view,
  preview,
  returnedFromPaystack,
}: {
  view: ClientProjectView;
  preview: boolean;
  returnedFromPaystack: boolean;
}) {
  const [payments, hq, transfer] = await Promise.all([getClientPayments(view.id), getHqContact(), getDirectTransferFor(view.code)]);
  const pending = payments.some((p) => p.status === "Pending");
  return (
    <div className="space-y-6">
      {returnedFromPaystack ? (
        pending ? (
          <p className="flex items-start gap-2 rounded-2xl bg-gold/10 p-4 text-sm text-foreground">
            <LuHourglass className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
            Thank you. We&apos;re confirming your payment; refresh in a minute if it still shows as being
            confirmed.
          </p>
        ) : (
          <p className="flex items-start gap-2 rounded-2xl bg-success/10 p-4 text-sm text-foreground">
            <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            Thank you. Your payment is confirmed and your receipt is below.
          </p>
        )
      ) : null}
      <ClientPaymentsPanel project={view} payments={payments} whatsapp={hq.whatsapp} transfer={transfer} preview={preview} />
      <ClientSlidesCharges reportId={view.id} preview={preview} />
    </div>
  );
}

async function MessagesTab({ view, preview }: { view: ClientProjectView; preview: boolean }) {
  // The client opening this tab reads EduCraft's messages; an admin preview must not.
  const session = preview ? null : await auth();
  const chat = await getChat(view.id, "PROJECT_CLIENT", { userId: session?.user?.id ?? "preview", side: "CLIENT" });
  return (
    <section className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Questions about your project? Write to the EduCraft team here, and attach files if you need to. We&apos;ll reply
        on this page and let you know.
      </p>
      <ChatView
        endpoint={`/api/client/projects/${encodeURIComponent(view.code)}/chat/client`}
        initial={chat!}
        placeholder="Message EduCraft"
        emptyHint="No messages yet. Write to us, send a photo or a file, or tap the mic for a voice note."
        note="Our team usually replies within a few hours."
        readOnly={preview}
        typingName="EduCraft HQ"
        uploadEndpoint={`/api/client/projects/${encodeURIComponent(view.code)}/upload`}
        filesBase={`/api/client/projects/${encodeURIComponent(view.code)}/files`}
      />
    </section>
  );
}
