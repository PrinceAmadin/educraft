import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { LuPhone, LuMail, LuBuilding2, LuBellRing, LuCalendarClock, LuMonitorPlay, LuPencilLine } from "react-icons/lu";
import { getAmbassadorDetail, listParentCandidates } from "@/lib/services/ambassadors";
import { getNameHistory } from "@/lib/services/ambassador-name";
import { NAME_CHANGE_TEXT } from "@/lib/ambassadors/name-change";
import { getDirectoryDetail, listSubCandidates } from "@/lib/services/ambassador-platform/directory";
import { DirectoryProfile } from "@/components/ambassadors/platform/DirectoryProfile";
import { SuspendControl } from "@/components/ambassadors/platform/SuspendControl";
import { ActivityBadge } from "@/components/ambassadors/platform/ActivityBadge";
import { AmbassadorNotes } from "@/components/ambassadors/platform/AmbassadorNotes";
import { LuLink, LuUserPlus } from "react-icons/lu";
import { getActiveCashflow } from "@/lib/services/cashflow";
import { coreOverrideFor } from "@/lib/finance/cashflow-rules";
import { ambassadorTotalRate, ratePercentForTier } from "@/lib/finance/commission-config";
import { percentLabel, subTeamThresholdLabel } from "@/lib/ambassadors/tier-utils";
import { getLinkedWorker } from "@/lib/services/linked-profiles";
import { LinkedProfileLink } from "@/components/shared/LinkedProfileLink";
import { RoleChip } from "@/components/layout/RoleChip";
import { execRoleOfAmbassador } from "@/lib/services/executives";
import { TierBadge } from "@/components/ambassadors/TierBadge";
import { ReferralLinkCard } from "@/components/ambassadors/ReferralLinkCard";
import { AmbassadorGroupLink } from "@/components/ambassadors/AmbassadorGroupLink";
import { getGroupInvite } from "@/lib/services/ambassador-group";
import { siteUrl } from "@/lib/site-url";
import { AmbassadorControls } from "@/components/ambassadors/AmbassadorControls";
import { ParentAssignment } from "@/components/ambassadors/ParentAssignment";
import { MessageAmbassadorButton } from "@/components/ambassadors/MessageAmbassadorButton";
import { SendWelcomeButton } from "@/components/ambassadors/SendWelcomeButton";
import { EditAmbassadorDialog } from "@/components/ambassadors/EditAmbassadorDialog";
import { RemoveAmbassadorButton } from "@/components/ambassadors/RemoveAmbassadorButton";
import { REMOVAL_TEXT } from "@/lib/ambassadors/removal";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { CreateLoginControl } from "@/components/shared/CreateLoginControl";
import { StatusBadge } from "@/components/projects/StatusBadge";
import { AdminAnalytics } from "@/components/ambassador-analytics/AdminAnalytics";
import { getAmbassadorLink } from "@/lib/services/ambassador-analytics";
import { cn, formatDate, formatNaira } from "@/lib/utils";
import { isProvisional, provisionalDaysLeft } from "@/lib/ambassador";
import type { ProjectStatus } from "@prisma/client";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: { id: string };
}): Promise<Metadata> {
  const data = await getAmbassadorDetail(params.id);
  return { title: data ? data.ambassador.fullName : "Ambassador not found" };
}

export default async function AmbassadorDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { view?: string; tab?: string; from?: string; to?: string };
}) {
  const data = await getAmbassadorDetail(params.id);
  if (!data) notFound();

  const { ambassador, metrics, payouts, parentCommission } = data;
  const view = searchParams.view === "analytics" ? "analytics" : "profile";
  const [parentCandidates, active, linkedWorker, session, universities, platform, subCandidates, execRole, groupInviteView, slotLink, nameHistory] = await Promise.all([
    listParentCandidates(ambassador.id),
    getActiveCashflow(),
    getLinkedWorker(ambassador.userId),
    auth(),
    db.university.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, abbreviation: true },
    }),
    getDirectoryDetail(ambassador.id),
    listSubCandidates(ambassador.id),
    execRoleOfAmbassador(ambassador.id),
    getGroupInvite(ambassador.id),
    getAmbassadorLink(ambassador.id),
    getNameHistory(ambassador.id),
  ]);
  if (!platform) notFound();
  const groupInvite = groupInviteView
    ? { ...groupInviteView, boundAt: groupInviteView.boundAt?.toISOString() ?? null, url: `${siteUrl()}/ambassador-group/${groupInviteView.token}` }
    : null;
  const removed = ambassador.status === "Terminated";
  const removal = await db.ambassador.findUnique({
    where: { id: ambassador.id },
    select: {
      removedAt: true,
      removedReason: true,
      removedFromSlot: true,
      removedById: true,
      _count: { select: { projects: true, subReferredProjects: true, referredClients: true, children: true } },
    },
  });
  const removedBy = removal?.removedById
    ? await db.user.findUnique({ where: { id: removal.removedById }, select: { displayName: true, preferredName: true } })
    : null;
  const historyCount = removal
    ? removal._count.projects + removal._count.subReferredProjects + removal._count.referredClients + removal._count.children
    : 0;
  const slotLabel = ambassador.legacySlotId
    ? /^\d+$/.test(ambassador.legacySlotId)
      ? `EduCraftA-${ambassador.legacySlotId}`
      : ambassador.legacySlotId
    : null;
  // No login yet, but this email already belongs to one (the same person holding
  // another role, e.g. an executive): offer to link onto it, not create a second.
  const canLinkLogin =
    !ambassador.userId && ambassador.email
      ? Boolean(await db.user.findUnique({ where: { email: ambassador.email.toLowerCase() }, select: { id: true } }))
      : false;
  // What a Core earns on this ambassador's jobs by default: the ambassador total less their tier rate.
  const defaultParentRate = coreOverrideFor(ratePercentForTier(ambassador.tier, active.structure.tiers), active.structure);
  const ambassadorTotalLabel = percentLabel(ambassadorTotalRate(active.structure));
  const subTeamThreshold = subTeamThresholdLabel(active.structure.tiers);

  return (
    <div className="space-y-5">
      <Link
        href="/admin/ambassadors/list"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All ambassadors
      </Link>

      {/* Header */}
      <div className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl font-bold tracking-tight text-foreground">
                {ambassador.fullName}
              </h1>
              <RoleChip role={execRole} />
              <TierBadge tier={ambassador.tier} />
              <ActivityBadge status={platform.activity} />
              <StatusPill
                status={ambassador.status}
                provisionalUntil={ambassador.provisionalUntil}
                activatedAt={ambassador.activatedAt}
              />
            </div>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">
              {ambassador.ambassadorId}
            </p>
            {linkedWorker ? (
              <div className="mt-2">
                <LinkedProfileLink linked={linkedWorker} />
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <EditAmbassadorDialog
              universities={universities}
              ambassador={{
                id: ambassador.id,
                fullName: ambassador.fullName,
                phone: ambassador.phone,
                email: ambassador.email,
                universityId: ambassador.universityId,
                department: ambassador.department,
                level: ambassador.level,
                bankName: ambassador.bankName,
                accountNumber: ambassador.accountNumber,
                accountName: ambassador.accountName,
                hasLogin: Boolean(ambassador.userId),
              }}
            />
            <SendWelcomeButton ambassadorId={ambassador.id} />
            <MessageAmbassadorButton
              ambassadorId={ambassador.id}
              ambassadorName={ambassador.fullName}
              hasEmail={Boolean(ambassador.email)}
            />
            <CreateLoginControl
              endpoint={`/api/admin/ambassadors/${ambassador.id}/login`}
              hasLogin={Boolean(ambassador.userId)}
              prefillEmail={ambassador.email ?? ""}
              canLink={canLinkLogin}
            />
            {!removed ? (
              <>
                <SuspendControl ambassadorId={ambassador.id} fullName={ambassador.fullName} status={ambassador.status} />
                {!execRole ? (
                  <RemoveAmbassadorButton
                    ambassadorId={ambassador.id}
                    fullName={ambassador.fullName}
                    slotLabel={slotLabel}
                    hasHistory={historyCount > 0}
                    subCount={removal?._count.children ?? 0}
                  />
                ) : null}
                <AmbassadorControls
                  ambassadorId={ambassador.id}
                  status={ambassador.status}
                  tier={ambassador.tier}
                  provisional={isProvisional(ambassador)}
                />
              </>
            ) : null}
          </div>
        </div>

        {removed ? (
          <div className="mt-4 rounded-lg bg-danger/10 px-3 py-2.5 text-sm text-foreground">
            <p className="font-medium">
              {REMOVAL_TEXT.removedBanner(
                formatDate(removal?.removedAt ?? new Date()),
                removedBy ? (removedBy.preferredName ?? removedBy.displayName) : null
              )}{" "}
              {removal?.removedFromSlot ? REMOVAL_TEXT.removedSlot(removal.removedFromSlot) : null}
            </p>
            {removal?.removedReason ? <p className="mt-0.5 text-muted-foreground">{removal.removedReason}</p> : null}
          </div>
        ) : null}

        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Field icon={LuPhone} label="Phone">
            {ambassador.phone ? (
              <a href={`tel:${ambassador.phone}`} className="hover:text-primary">
                {ambassador.phone}
              </a>
            ) : (
              <span className="text-subtle">Not provided</span>
            )}
          </Field>
          <Field icon={LuMail} label="Email">
            {ambassador.email ? (
              <a href={`mailto:${ambassador.email}`} className="hover:text-primary">
                {ambassador.email}
              </a>
            ) : (
              <span className="text-subtle">Not provided</span>
            )}
          </Field>
          <Field icon={LuBellRing} label="Weekly summary email">
            <WeeklySummaryStatus
              hasEmail={Boolean(ambassador.email)}
              hasSlot={Boolean(ambassador.legacySlotId)}
              optedOut={ambassador.weeklyEmailOptOut}
              active={ambassador.status === "Active"}
            />
          </Field>
          <Field icon={LuMonitorPlay} label="Tutorial video">
            {ambassador.tourWatchedAt ? (
              <>
                Watched
                <span className="block text-xs text-muted-foreground">{formatDate(ambassador.tourWatchedAt)}</span>
              </>
            ) : ambassador.tourDismissedAt ? (
              <>
                Chose to watch later
                <span className="block text-xs text-muted-foreground">
                  {formatDate(ambassador.tourDismissedAt)}
                  {ambassador.tourStartedAt ? " · started, not finished" : ""}
                </span>
              </>
            ) : ambassador.tourStartedAt ? (
              <>
                Started, not finished
                <span className="block text-xs text-muted-foreground">
                  Opened {formatDate(ambassador.tourStartedAt)}
                </span>
              </>
            ) : (
              <span className="text-subtle">Not watched</span>
            )}
          </Field>
          <Field icon={LuBuilding2} label="University">
            {ambassador.university?.name ?? "—"}
            {ambassador.department ? (
              <span className="block text-xs text-muted-foreground">{ambassador.department}</span>
            ) : null}
          </Field>
          <Field icon={LuCalendarClock} label="Slot">
            <SlotStatus
              status={ambassador.status}
              provisionalUntil={ambassador.provisionalUntil}
              activatedAt={ambassador.activatedAt}
            />
          </Field>
          {/* A rename never touches the referral code or any attribution, so this
              is here to be seen, not acted on: who they used to be, and when. */}
          <Field icon={LuPencilLine} label="Name history">
            {nameHistory.length === 0 ? (
              <span className="text-subtle">Never changed</span>
            ) : (
              <>
                {NAME_CHANGE_TEXT.formerly(nameHistory[0].oldName)}
                <span className="block text-xs text-muted-foreground">
                  {formatDate(nameHistory[0].createdAt)} ·{" "}
                  {nameHistory[0].source === "SELF" ? "their own change" : "changed by an admin"}
                  {nameHistory.length > 1 ? ` · ${nameHistory.length} changes in all` : ""}
                </span>
              </>
            )}
          </Field>
          <Field icon={LuLink} label="Referral code">
            <span className="font-mono">{ambassador.referralCode}</span>
            <span className="block text-xs text-muted-foreground">
              {ambassador.level ? `${ambassador.level} · ` : ""}Joined {formatDate(ambassador.createdAt)}
            </span>
          </Field>
          <Field icon={LuUserPlus} label="Referred by">
            {platform.recruitedByType === "HOG"
              ? `Direct recruitment by HOG${platform.recruiterName ? ` (${platform.recruiterName})` : ""}`
              : platform.recruitedByType === "AMBASSADOR"
                ? `Ambassador${platform.recruiterName ? ` ${platform.recruiterName}` : ""}`
                : platform.recruitedByType === "PARTNERSHIP"
                  ? `Through a partnership${platform.recruiterName ? ` (${platform.recruiterName})` : ""}`
                : platform.recruitedByType === "APPLICATION"
                  ? "Applied at /apply"
                  : "Not recorded"}
          </Field>
        </dl>
        <AmbassadorNotes ambassadorId={ambassador.id} notes={platform.notes} />
      </div>

      <nav aria-label="Ambassador sections" className="inline-flex gap-1 rounded-xl bg-zone p-1">
        {[
          { key: "profile", label: "Profile", href: `/admin/ambassadors/${ambassador.id}` },
          { key: "analytics", label: "Link analytics", href: `/admin/ambassadors/${ambassador.id}?view=analytics` },
        ].map((t) => (
          <Link
            key={t.key}
            href={t.href}
            scroll={false}
            aria-current={t.key === view ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium transition-colors",
              t.key === view ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {view === "analytics" ? (
        <AdminAnalytics
          ambassadorId={ambassador.id}
          ambassadorName={ambassador.fullName}
          basePath={`/admin/ambassadors/${ambassador.id}`}
          tab={searchParams.tab}
          from={searchParams.from}
          to={searchParams.to}
        />
      ) : (
      <>
      <ReferralLinkCard code={slotLink ? slotLink.slotCode : ambassador.referralCode} path={slotLink?.linkPath} />

      <AmbassadorGroupLink ambassadorId={ambassador.id} initial={groupInvite} />

      <ParentAssignment
        ambassadorId={ambassador.id}
        current={ambassador.parent}
        currentRate={ambassador.parentCommRate}
        candidates={parentCandidates}
        defaultRate={defaultParentRate}
      />
      <DirectoryProfile detail={platform} subCandidates={subCandidates} ambassadorTotalLabel={ambassadorTotalLabel} subTeamThreshold={subTeamThreshold} />

      {/* Legacy commission ledger (job allocations) + bank details */}
      <section className="surface p-4">
        <h2 className="text-sm font-semibold text-foreground">Commission ledger</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Job allocations on this ambassador&apos;s projects; the Finance payout queue pays from here.</p>
        <dl className="mt-2 space-y-2 text-sm">
          <Line label="Revenue generated" value={formatNaira(metrics.revenueGenerated)} />
          <Line label="Total earned (completed)" value={formatNaira(metrics.commissionEarned)} />
          <Line label="Total paid" value={formatNaira(metrics.commissionPaid)} />
          <Line label="Outstanding balance" value={formatNaira(metrics.commissionBalance)} strong />
        </dl>
        {parentCommission ? (
          <dl className="mt-3 space-y-2 border-t border-border pt-3 text-sm">
            <Line label="Core override earned" value={formatNaira(parentCommission.totalEarned)} />
            <Line label="Core override paid" value={formatNaira(parentCommission.totalPaid)} />
          </dl>
        ) : null}
        <div className="mt-3 border-t border-border pt-3">
          <p className="meta-label">
            Bank details
          </p>
          <dl className="mt-1.5 space-y-1.5 text-sm">
            <Line label="Bank" value={ambassador.bankName || "—"} />
            <Line label="Account number" value={ambassador.accountNumber || "—"} mono />
            <Line label="Account name" value={ambassador.accountName || "—"} />
          </dl>
        </div>
      </section>

      {/* Referred clients (Client.referredById) */}
      {ambassador.referredClients.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Referred clients
            <span className="ml-2 font-mono text-xs text-muted-foreground">
              {ambassador.referredClients.length}
            </span>
          </h2>
          <ul className="divide-y divide-border/80">
            {ambassador.referredClients.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/admin/clients/${c.id}`}
                  className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none"
                >
                  <span className="min-w-0">
                    <span className="block text-sm text-foreground">{c.fullName}</span>
                    <span className="block font-mono text-xs text-muted-foreground">
                      {c.clientId} · joined {formatDate(c.createdAt)}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium",
                      c._count.projects > 0
                        ? "border-transparent bg-success/15 text-success"
                        : "border-border bg-elevated text-muted-foreground"
                    )}
                  >
                    {c._count.projects > 0
                      ? `${c._count.projects} project${c._count.projects === 1 ? "" : "s"}`
                      : "No order yet"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Payout history */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Payout history</h2>
        {payouts.length === 0 ? (
          <p className="rounded-2xl bg-zone px-4 py-6 text-sm text-muted-foreground">
            No commission payments recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-border/80">
            {payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className="font-mono text-xs text-muted-foreground">{p.paymentId}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(p.date)} · {p.status}
                    {p.reference ? ` · ref ${p.reference}` : ""}
                  </p>
                </div>
                <span className="font-mono tabular-nums text-foreground">
                  −{formatNaira(p.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Ambassador projects */}
      {ambassador.projects.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Projects</h2>
          <ul className="divide-y divide-border/80">
            {ambassador.projects.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/admin/projects/${p.projectId}`}
                  className="flex min-h-12 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none"
                >
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-sm text-foreground">{p.projectId}</span>
                    <StatusBadge status={p.status as ProjectStatus} short />
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {p.ambassadorCommission != null ? formatNaira(p.ambassadorCommission) : "—"}
                    {p.ambassadorCommPaid ? " · paid" : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      </>
      )}
    </div>
  );
}

const STATUS_PILL: Record<string, string> = {
  Active: "bg-success/10 text-success",
  Paused: "bg-gold/15 text-gold",
  Suspended: "bg-danger/10 text-danger",
  Terminated: "bg-danger/10 text-danger",
  Lapsed: "bg-zone text-muted-foreground",
};

/**
 * Status was previously only visible as the current value of a <Select>, so
 * nothing on the page said "suspended" out loud. A provisional slot needs
 * saying most of all, since it expires.
 */
/** What the two controls are called on screen: Pause and Remove from the team. */
const STATUS_LABEL: Record<string, string> = { Suspended: "Paused", Terminated: "Removed" };

function StatusPill({
  status,
  provisionalUntil,
  activatedAt,
}: {
  status: string;
  provisionalUntil: Date | null;
  activatedAt: Date | null;
}) {
  const provisional = isProvisional({ provisionalUntil, activatedAt });
  if (provisional && status === "Active") {
    const left = provisionalDaysLeft(provisionalUntil!);
    return (
      <span className="rounded-full bg-gold/15 px-2 py-0.5 text-xs font-medium text-gold">
        Provisional · {left} day{left === 1 ? "" : "s"} left
      </span>
    );
  }
  if (status === "Active") return null;
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_PILL[status] ?? "bg-zone text-muted-foreground")}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** Where the slot stands: still on trial, settled, or handed back. */
function SlotStatus({
  status,
  provisionalUntil,
  activatedAt,
}: {
  status: string;
  provisionalUntil: Date | null;
  activatedAt: Date | null;
}) {
  if (status === "Lapsed") {
    return (
      <>
        <span className="text-muted-foreground">Released</span>
        <span className="block text-xs text-muted-foreground">30 days passed with no confirmed order</span>
      </>
    );
  }
  if (isProvisional({ provisionalUntil, activatedAt })) {
    const left = provisionalDaysLeft(provisionalUntil!);
    return (
      <>
        <span className="text-gold">
          Provisional · {left} day{left === 1 ? "" : "s"} left
        </span>
        <span className="block text-xs text-muted-foreground">
          Released {formatDate(provisionalUntil!)} unless a referred order is confirmed
        </span>
      </>
    );
  }
  if (activatedAt) {
    return (
      <>
        <span className="text-success">Confirmed</span>
        <span className="block text-xs text-muted-foreground">First order confirmed {formatDate(activatedAt)}</span>
      </>
    );
  }
  return (
    <>
      <span className="text-foreground">Permanent</span>
      <span className="block text-xs text-muted-foreground">Joined before the 30-day rule</span>
    </>
  );
}

/**
 * Read-only: whether the Monday summary reaches this ambassador, and if not,
 * why. It is the ambassador's own choice, so admins see it but do not flip it.
 */
function WeeklySummaryStatus({
  hasEmail,
  hasSlot,
  optedOut,
  active,
}: {
  hasEmail: boolean;
  hasSlot: boolean;
  optedOut: boolean;
  active: boolean;
}) {
  if (optedOut) {
    return (
      <>
        <span className="text-gold">Off</span>
        <span className="block text-xs text-muted-foreground">They unsubscribed</span>
      </>
    );
  }
  const blocker = !active ? "Not active" : !hasEmail ? "No email on file" : !hasSlot ? "No link assigned yet" : null;
  if (blocker) {
    return (
      <>
        <span className="text-muted-foreground">Not sent</span>
        <span className="block text-xs text-muted-foreground">{blocker}</span>
      </>
    );
  }
  return (
    <>
      <span className="text-success">On</span>
      <span className="block text-xs text-muted-foreground">Every Monday morning</span>
    </>
  );
}

function Field({
  icon: Icon,
  label,
  children,
}: {
  icon: (props: { className?: string; "aria-hidden"?: boolean }) => React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 meta-label">
        <Icon className="size-3" aria-hidden />
        {label}
      </dt>
      <dd className="mt-0.5 text-foreground">{children}</dd>
    </div>
  );
}

function Line({
  label,
  value,
  strong,
  mono,
}: {
  label: string;
  value: string;
  strong?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border pb-2 last:border-0">
      <dt className={strong ? "font-medium text-foreground" : "text-muted-foreground"}>{label}</dt>
      <dd
        className={`${mono ? "font-mono" : ""} tabular-nums ${
          strong ? "font-semibold text-foreground" : "text-foreground"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
