"use client";

import * as React from "react";
import Link from "next/link";
import { LuMessageCircle } from "react-icons/lu";
import type { RegistrationRow } from "@/lib/services/registration-view";
import { OPEN_REGISTRATION_STAGES, REGISTRATION_STAFF_TEXT, daysRegistered } from "@/lib/registration/rules";
import { TOPIC_STAFF_TEXT, waMeLink } from "@/lib/topics/rules";
import { cn } from "@/lib/utils";

type TabId = (typeof OPEN_REGISTRATION_STAGES)[number] | "CLOSED";

/** The registrations, split by what each student still needs. */
export function RegistrationList({ rows }: { rows: RegistrationRow[] }) {
  const count = (id: TabId) => rows.filter((r) => r.stage === id).length;
  const tabs: { id: TabId; label: string }[] = [
    ...OPEN_REGISTRATION_STAGES.map((id) => ({ id, label: REGISTRATION_STAFF_TEXT.subTabs[id] })),
    ...(count("CLOSED") > 0 ? [{ id: "CLOSED" as const, label: REGISTRATION_STAFF_TEXT.closedTab }] : []),
  ];
  // Open on what needs us first, else on the first group that has anyone.
  const [tab, setTab] = React.useState<TabId>(() =>
    count("TOPIC_SUBMITTED") > 0 ? "TOPIC_SUBMITTED" : (tabs.find((t) => count(t.id) > 0)?.id ?? "AWAITING_TOPIC"),
  );
  const shown = rows.filter((r) => r.stage === tab);

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Registrations" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition-colors",
              t.id === tab ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-zone hover:text-foreground",
            )}
          >
            {t.label}
            <span className="font-mono text-xs tabular-nums">{count(t.id)}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{REGISTRATION_STAFF_TEXT.empty[tab]}</p>
      ) : (
        <ul className="divide-y divide-border/70">
          {shown.map((r) => {
            const days = daysRegistered(new Date(r.registeredAt), new Date());
            const wa = r.stage === "CLOSED" ? null : waMeLink(r.phone, REGISTRATION_STAFF_TEXT.followUp(r.callName));
            return (
              <li key={r.projectCode} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={`/admin/projects/${r.projectCode}?tab=registration`} className="font-mono text-sm text-primary hover:underline">
                      {r.projectCode}
                    </Link>
                    <span className="font-medium text-foreground">{r.clientName}</span>
                  </div>
                  <p className="text-sm text-foreground">{r.services.join(", ")}</p>
                  {r.approvedTopic ? <p className="text-sm text-muted-foreground">{r.approvedTopic}</p> : null}
                  <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                    Registered {days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"} ago`}
                    {r.topicsHeld > 0 ? ` · ${r.topicsHeld} topics given` : ""}
                    {r.topicStage && r.stage === "AWAITING_TOPIC" ? ` · topics bought: ${TOPIC_STAFF_TEXT.stage[r.topicStage]}` : ""}
                    {r.ambassadorName ? ` · referred by ${r.ambassadorName}` : ""}
                  </p>
                </div>
                {wa ? (
                  <a
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-xl bg-zone px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-zone/80 sm:self-auto"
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
