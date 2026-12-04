import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { LuLayoutDashboard, LuLock, LuMegaphone, LuUsers } from "react-icons/lu";
import { getHqContact } from "@/lib/services/hq-contact";
import { getAmbassadorGroupUrl } from "@/lib/services/settings";
import {
  groupDeviceCookieName,
  groupLinkState,
  inviteIdForGroupToken,
  welcomeInfoForGroupToken,
} from "@/lib/services/ambassador-group";
import { WELCOME_PAGE_TEXT as T, ambassadorIdLabel, ambassadorLinkFor } from "@/lib/ambassadors/welcome-message";
import { siteUrl } from "@/lib/site-url";
import { AmbassadorGroupClaim } from "@/components/ambassadors/AmbassadorGroupClaim";
import { CopyLinkButton } from "@/components/ambassadors/CopyLinkButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: T.metaTitle,
  robots: { index: false, follow: false },
};

const BUTTON =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-zone p-6">
      <LuLock className="size-6 text-muted-foreground" aria-hidden />
      <h1 className="mt-3 text-xl font-semibold tracking-tight text-foreground">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function Step({ icon: Icon, title, children }: { icon: typeof LuUsers; title: string; children: React.ReactNode }) {
  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Icon className="size-5 shrink-0 text-primary" aria-hidden />
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

/**
 * The page the HOG's WhatsApp welcome links to. Only the group button is
 * device-locked (the first browser to open the page owns it); the dashboard and
 * promotional-material guidance shows for anyone holding a valid link.
 */
export default async function AmbassadorWelcomePage({ params }: { params: { token: string } }) {
  const [inviteId, info, hq] = await Promise.all([
    inviteIdForGroupToken(params.token),
    welcomeInfoForGroupToken(params.token),
    getHqContact(),
  ]);
  const secret = inviteId ? (cookies().get(groupDeviceCookieName(inviteId))?.value ?? null) : null;
  const link = await groupLinkState(params.token, secret);

  const footer = (
    <p className="mt-10 text-xs text-subtle">
      {T.questions} <Link href="/" className="underline">EduCraft</Link> · {hq.phone}
    </p>
  );

  if (link.state === "invalid" || link.state === "revoked" || !info) {
    const text = link.state === "revoked" ? T.revoked : T.invalid;
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
        <Notice title={text.title}>{text.body}</Notice>
        {footer}
      </div>
    );
  }

  let group: React.ReactNode;
  if (link.state === "unclaimed") {
    group = <AmbassadorGroupClaim token={params.token} />;
  } else if (link.state === "locked") {
    group = (
      <p className="flex items-start gap-2 rounded-xl bg-zone p-3 text-foreground">
        <LuLock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        {T.group.locked}
      </p>
    );
  } else {
    // Read at request time, so a new group URL in Settings moves every ambassador's page at once.
    const groupUrl = await getAmbassadorGroupUrl();
    group = (
      <a href={groupUrl} target="_blank" rel="noopener noreferrer" className={BUTTON}>
        <LuUsers className="size-4" aria-hidden />
        {T.group.button}
      </a>
    );
  }

  const slot = info.slotCode;
  const ambassadorLink = slot ? ambassadorLinkFor(siteUrl(), slot) : null;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 px-4 py-8 sm:py-12">
      <header>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {T.heading(info.fullName, info.preferredName)}
        </h1>
        <p className="mt-2 max-w-[60ch] text-sm text-muted-foreground">{T.intro}</p>
      </header>

      <Step icon={LuUsers} title={T.group.title}>
        <p>{T.group.body}</p>
        {group}
      </Step>

      <Step icon={LuLayoutDashboard} title={T.dashboard.title}>
        <ol className="list-decimal space-y-1.5 pl-5">
          {T.dashboard.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <p>{T.dashboard.whatsThere}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/ambassador" className={BUTTON}>
            <LuLayoutDashboard className="size-4" aria-hidden />
            {T.dashboard.button}
          </Link>
          <Link href="/login/set-password" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            {T.dashboard.forgot}
          </Link>
        </div>
      </Step>

      <Step icon={LuMegaphone} title={T.promo.title}>
        <p>{T.promo.schedule}</p>
        <p className="font-medium text-foreground">{T.promo.rule}</p>
        {slot && ambassadorLink ? (
          <>
            <dl className="space-y-3 rounded-xl bg-zone p-4">
              <div>
                <dt className="meta-label">{T.promo.yourId}</dt>
                <dd className="mt-0.5 font-mono text-base font-medium text-foreground">{ambassadorIdLabel(slot)}</dd>
              </div>
              <div>
                <dt className="meta-label">{T.promo.yourLink}</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-all font-mono text-sm text-foreground">{ambassadorLink}</span>
                  <CopyLinkButton path={`/EduCraftA/${slot}`} label={T.promo.copy} />
                </dd>
              </div>
            </dl>
            <p>{T.promo.example(slot)}</p>
          </>
        ) : null}
      </Step>

      {footer}
    </div>
  );
}
