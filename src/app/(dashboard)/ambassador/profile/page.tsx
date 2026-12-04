import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { LuArrowRight, LuInbox } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { getAmbassadorByUserId, getAmbassadorProfile } from "@/lib/services/ambassador-portal";
import { AmbassadorBankForm } from "@/components/ambassadors/AmbassadorBankForm";
import { AmbassadorNameForm } from "@/components/ambassadors/AmbassadorNameForm";
import { WeeklyEmailToggle } from "@/components/ambassadors/WeeklyEmailToggle";
import { TierBadge } from "@/components/ambassadors/TierBadge";
import { EmptyState } from "@/components/shared/EmptyState";
import { referralLink } from "@/lib/ambassador";
import { NAME_CHANGE_TEXT } from "@/lib/ambassadors/name-change";
import { getNameChangeView } from "@/lib/services/ambassador-name";
import { PAYING_CLIENTS_HINT, tierProgressLine } from "@/lib/ambassador-copy";
import { TOUR_TEXT } from "@/lib/ambassador-tour";
import { getAmbassadorTourVideo } from "@/lib/services/settings";
import { formatDate } from "@/lib/utils";
import { preferredNameFor } from "@/lib/services/call-name";
import { CallNamePrompt } from "@/components/account/CallNamePrompt";

export const metadata: Metadata = { title: "My profile" };
export const dynamic = "force-dynamic";

function origin(): string {
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "educraft.ng";
  const proto = h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function AmbassadorProfilePage() {
  const session = await auth();
  const ambassador = session?.user ? await getAmbassadorByUserId(session.user.id) : null;
  if (!ambassador) {
    return <EmptyState icon={LuInbox} title="No ambassador profile" description="Contact an admin." />;
  }

  const [{ profile, progress, rate, nextRate, rates, ladder }, tourVideo, name, preferredName] = await Promise.all([
    getAmbassadorProfile(ambassador.id),
    getAmbassadorTourVideo(),
    getNameChangeView(ambassador.id),
    preferredNameFor(session!.user.id),
  ]);
  const link = referralLink(origin(), profile.referralCode);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">My profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Contact an admin to change your university or department.
        </p>
      </div>

      <section className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">{profile.fullName}</h2>
          <span className="font-mono text-xs text-muted-foreground">{profile.ambassadorId}</span>
          <TierBadge tier={profile.tier} />
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3 text-sm sm:grid-cols-3">
          <Item label="Phone">{profile.phone}</Item>
          <Item label="Email">{profile.email || "—"}</Item>
          <Item label="University">
            {profile.university?.name ?? "—"}
            {profile.university?.abbreviation ? ` (${profile.university.abbreviation})` : ""}
          </Item>
          <Item label="Department">{profile.department || "—"}</Item>
          <Item label="Level">{profile.level || "—"}</Item>
          <Item label="Joined">{formatDate(profile.createdAt)}</Item>
        </dl>
        <div className="mt-4 border-t border-border pt-4">
          <CallNamePrompt current={preferredName} variant="field" />
        </div>
      </section>

      <section className="surface p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">Referral code &amp; link</h2>
        <p className="mt-2 font-mono text-sm text-foreground">{profile.referralCode}</p>
        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{link}</p>
      </section>

      <section className="surface p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">Your level</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          You are <span className="font-medium text-foreground">{progress.currentLabel}</span>, earning{" "}
          {rate}% on every project. {tierProgressLine(progress, { current: rate, next: nextRate })}
        </p>
        <ol className="mt-3 flex flex-wrap gap-2">
          {ladder.map((t) => (
            <li
              key={t.tier}
              className={
                t.tier === profile.tier
                  ? "rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary"
                  : "rounded-full bg-elevated px-2.5 py-0.5 text-xs text-muted-foreground"
              }
            >
              {t.label} · {rates[t.tier]}% ·{" "}
              {t.minPayingClients === 0
                ? "everyone starts here"
                : `from ${t.minPayingClients} paying clients`}
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">{PAYING_CLIENTS_HINT}.</p>
      </section>

      <section className="surface p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold text-foreground">{NAME_CHANGE_TEXT.heading}</h2>
        <AmbassadorNameForm
          initial={{
            fullName: name.fullName,
            canChange: name.cooldown.canChange,
            cooldownMessage: name.cooldownMessage,
            bankNudge: name.bankNudge,
            history: name.history.map((h) => ({
              oldName: h.oldName,
              newName: h.newName,
              createdAt: h.createdAt.toISOString(),
            })),
          }}
        />
      </section>

      <section className="surface p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold text-foreground">Email preferences</h2>
        <WeeklyEmailToggle initialOn={!profile.weeklyEmailOptOut} hasEmail={Boolean(profile.email)} />
      </section>

      <section className="surface p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">Bank details</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Where your commission is paid. Saving notifies the finance team.
        </p>
        <div className="mt-3">
          <AmbassadorBankForm
            initial={{
              bankName: profile.bankName,
              accountNumber: profile.accountNumber,
              accountName: profile.accountName,
            }}
          />
        </div>
      </section>

      {/* The tour itself lives on the dashboard; this is the signpost to it. */}
      {tourVideo.videoUrl ? (
        <Link
          href="/ambassador#how-it-works"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {TOUR_TEXT.watchLabel} again
          <LuArrowRight className="size-4" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="meta-label">
        {label}
      </dt>
      <dd className="mt-0.5 text-foreground">{children}</dd>
    </div>
  );
}
