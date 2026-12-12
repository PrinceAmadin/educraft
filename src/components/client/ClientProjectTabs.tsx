import Link from "next/link";
import { LuActivity, LuBookOpen, LuFilePen, LuFileText, LuMessageCircle, LuUserRound, LuWallet } from "react-icons/lu";
import type { IconType } from "react-icons";
import { cn } from "@/lib/utils";

/**
 * The tabs of a client's project page. Links (?tab=), so the server renders
 * only the open tab. Six tabs never fit one row with labels beside their
 * icons (786px against the page's 672px column), so phones get two rows of
 * three (icon beside the label, whole on a 320px screen) and from `sm` up six
 * equal columns with the icon over the label. No sideways scrolling anywhere.
 */
export const CLIENT_TABS = [
  { key: "progress", label: "Progress", icon: LuActivity },
  { key: "documents", label: "Documents", icon: LuFileText },
  { key: "supervisor", label: "Supervisor", icon: LuUserRound },
  { key: "corrections", label: "Corrections", icon: LuFilePen },
  { key: "payments", label: "Payments", icon: LuWallet },
  { key: "messages", label: "Messages", icon: LuMessageCircle },
] as const satisfies readonly { key: string; label: string; icon: IconType }[];

/** A registration waiting for its topic (11 Dec 2026): only the tabs it can use. */
export const REGISTRATION_TABS = [
  { key: "progress", label: "Progress", icon: LuActivity },
  { key: "topic", label: "Topic", icon: LuBookOpen },
  { key: "payments", label: "Payments", icon: LuWallet },
  { key: "messages", label: "Messages", icon: LuMessageCircle },
] as const satisfies readonly { key: string; label: string; icon: IconType }[];

export type ClientTabKey = (typeof CLIENT_TABS)[number]["key"] | "topic";

export function parseClientTab(v: string | undefined): ClientTabKey {
  if (v === "topic") return "topic";
  return (CLIENT_TABS.find((t) => t.key === v)?.key ?? "progress") as ClientTabKey;
}

export function ClientProjectTabs({
  basePath,
  active,
  registration = false,
  badges = {},
}: {
  /** The page the tabs live on (the client's project page, or the admin preview). */
  basePath: string;
  active: ClientTabKey;
  /** A registered project still waiting for its topic: the shorter set, with Topic. */
  registration?: boolean;
  /** A number shows a gold count; "dot" shows a small marker (e.g. balance due). */
  badges?: Partial<Record<ClientTabKey, number | "dot">>;
}) {
  const base = basePath;
  const tabs = registration ? REGISTRATION_TABS : CLIENT_TABS;
  return (
    <nav
      aria-label="Project sections"
      className="sticky top-16 z-20 -mx-4 bg-background/85 px-4 py-2 backdrop-blur-md sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none"
    >
      <div
        className={cn("grid gap-1 rounded-xl bg-zone p-1", registration ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3 sm:grid-cols-6")}
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const badge = badges[t.key];
          const isActive = t.key === active;
          return (
            <Link
              key={t.key}
              href={t.key === "progress" ? base : `${base}?tab=${t.key}`}
              scroll={false}
              replace
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs font-medium transition-colors sm:min-h-14 sm:flex-col sm:gap-1 sm:text-[13px]",
                isActive ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span className="relative">
                <Icon className="size-4 shrink-0" aria-hidden />
                {badge === "dot" ? (
                  <span className="absolute -right-1 -top-0.5 size-2 rounded-full bg-gold" aria-hidden />
                ) : null}
              </span>
              <span>{t.label}</span>
              {typeof badge === "number" && badge > 0 ? (
                <span className="absolute right-1 top-1 min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-semibold leading-5 text-gold-foreground">
                  {badge > 9 ? "9+" : badge}
                  <span className="sr-only"> new</span>
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
