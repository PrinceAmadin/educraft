"use client";

import * as React from "react";
import Link from "next/link";
import { LuZap } from "react-icons/lu";
import { cn, formatNaira } from "@/lib/utils";

interface Balance {
  configured: boolean;
  remainingUsd?: number;
  remainingNaira?: number;
  level?: "ok" | "low" | "critical";
}

const USD_COMPACT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

const USD_WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 0 });

/**
 * Claude credit left, on every admin page (founder and CFO) and, since 12 Dec 2026, on the worker dashboard.
 * Amber under 20%, red and pulsing under 10%. `audience="worker"` reads the worker's own endpoint and links
 * nowhere (the AI usage tab is the founder's and the CFO's).
 */
export function AiBalanceIndicator({ audience = "admin" }: { audience?: "admin" | "worker" }) {
  const [balance, setBalance] = React.useState<Balance | null>(null);
  const endpoint = audience === "worker" ? "/api/worker/ai-balance" : "/api/admin/ai-usage/balance";

  React.useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await fetch(endpoint, { cache: "no-store" });
        if (res.ok && alive) setBalance(await res.json());
      } catch {
        /* offline — keep the last value */
      }
    }
    void load();
    const t = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [endpoint]);

  const level = balance?.level ?? "ok";
  const known = balance?.configured && balance.remainingUsd != null;
  const title =
    known && balance.remainingNaira != null
      ? `Claude credit left — ${USD_COMPACT.format(balance.remainingUsd!)} (≈ ${formatNaira(balance.remainingNaira, { compact: true })})`
      : "Claude API usage";
  const className = cn(
    "flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium",
    level === "critical" ? "animate-pulse text-danger motion-reduce:animate-none" : level === "low" ? "text-gold" : "text-muted-foreground"
  );
  const content = (
    <>
      <LuZap className="size-[18px]" aria-hidden />
      {known ? (
        <>
          {/* A worker sees the figure on a phone too, in whole dollars so the topbar still fits at 360px. */}
          {audience === "worker" ? <span className="font-mono tabular-nums sm:hidden">{USD_WHOLE.format(Math.floor(balance.remainingUsd!))}</span> : null}
          <span className="hidden font-mono tabular-nums sm:inline">{USD_COMPACT.format(balance.remainingUsd!)}</span>
        </>
      ) : null}
    </>
  );

  if (audience === "worker") {
    // Nothing until the balance is known: an icon with no figure tells a worker nothing.
    if (!known) return null;
    return (
      <span className={cn(className, "gap-1 px-1 sm:gap-1.5 sm:px-2")} title={title} aria-label={title} role="img" data-ai-balance>
        {content}
      </span>
    );
  }
  return (
    <Link
      href="/admin/finance/ai-usage"
      aria-label="Claude API usage"
      title={title}
      className={cn(className, "transition-colors hover:bg-zone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {content}
    </Link>
  );
}
