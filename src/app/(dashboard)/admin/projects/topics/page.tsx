import type { Metadata } from "next";
import Link from "next/link";
import { LuCircleCheck, LuMessageCircle, LuRocket, LuSend, LuShoppingBag } from "react-icons/lu";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatsCard, STATS_GRID } from "@/components/dashboard/StatsCard";
import { listTopicClients, topicFunnel } from "@/lib/services/topic-view";
import { TOPIC_STAFF_TEXT, waMeLink } from "@/lib/topics/rules";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Topic clients" };
export const dynamic = "force-dynamic";

/**
 * Every student who bought a topic package, open ones first: where they are,
 * how long since they paid, how long their credit is held, and a WhatsApp
 * follow-up. The founder and the COO (the /admin/projects row).
 */
export default async function TopicClientsPage() {
  const [rows, funnel] = await Promise.all([listTopicClients(), topicFunnel()]);
  const rate = (n: number) => (funnel.paid > 0 ? `${Math.round((n / funnel.paid) * 100)}% of packages` : "No packages yet");

  return (
    <div className="space-y-10">
      <PageHeader
        back={{ href: "/admin/projects", label: "All projects" }}
        title="Topic clients"
        description="Students who paid for topics and an approval page. Their deposit comes off their project when they start it."
      />

      <div className={STATS_GRID}>
        <StatsCard icon={LuShoppingBag} label="Packages bought" value={String(funnel.paid)} detail={`${funnel.open} still open`} />
        <StatsCard icon={LuSend} label="Page sent" value={String(funnel.pageSent)} detail={rate(funnel.pageSent)} />
        <StatsCard icon={LuCircleCheck} label="Approved" value={String(funnel.approved)} detail={rate(funnel.approved)} />
        <StatsCard icon={LuRocket} label="Started a project" value={String(funnel.upgraded)} detail={rate(funnel.upgraded)} detailTone={funnel.upgraded > 0 ? "success" : "muted"} />
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No topic packages yet.</p>
      ) : (
        <ul className="divide-y divide-border/70">
          {rows.map((r) => {
            const closed = r.stage === "UPGRADED" || r.stage === "LAPSED";
            const ours = TOPIC_STAFF_TEXT.ourMove.includes(r.stage);
            const wa = closed ? null : waMeLink(r.phone, TOPIC_STAFF_TEXT.followUp(r.callName, r.stage));
            return (
              <li key={r.projectCode} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/admin/projects/${r.projectCode}?tab=topic`} className="font-mono text-sm text-primary hover:underline">
                      {r.projectCode}
                    </Link>
                    <span className="font-medium text-foreground">{r.clientName}</span>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        closed ? "bg-zone text-muted-foreground" : ours ? "bg-gold/15 text-gold" : "bg-primary/10 text-primary",
                      )}
                    >
                      {TOPIC_STAFF_TEXT.stage[r.stage]}
                    </span>
                  </div>
                  {r.title ? <p className="truncate text-sm text-foreground">{r.title}</p> : null}
                  <p className="text-xs text-muted-foreground">
                    Paid {r.daysSincePaid} day{r.daysSincePaid === 1 ? "" : "s"} ago
                    {closed ? "" : ` · ${r.holdDaysLeft} day${r.holdDaysLeft === 1 ? "" : "s"} of credit left`}
                    {r.lockedServiceName ? ` · plans ${r.lockedServiceName}` : ""}
                    {r.ambassadorName ? ` · referred by ${r.ambassadorName}` : ""}
                  </p>
                </div>
                {wa ? (
                  <a
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-zone px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-zone/80"
                  >
                    <LuMessageCircle className="size-4" aria-hidden />
                    WhatsApp
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
