"use client";

import { LuClock, LuZap } from "react-icons/lu";
import { QuantityStepper } from "@/components/services/QuantityStepper";
import { DAY_MS, expressQuote, expressRange, parseSchedule } from "@/lib/express";
import { cn, formatNaira } from "@/lib/utils";

/**
 * Delivery speed (founder, 8 Dec 2026): standard, or express where the client
 * picks the exact number of days and sees the fee for that day. The figure is
 * only shown here; the server prices it again from the CEO's schedule.
 * Renders nothing when the service offers no express.
 */
export function ExpressPicker({
  schedule,
  standardDays,
  base,
  value,
  onChange,
  audience = "client",
}: {
  schedule: unknown;
  standardDays: number;
  /** Base price + option (+ chapters/papers), before any coupon. */
  base: number;
  /** Days picked, or null for standard delivery. */
  value: number | null;
  onChange: (days: number | null) => void;
  /** "staff" words it for an admin creating the order. */
  audience?: "client" | "staff";
}) {
  const parsed = parseSchedule(schedule);
  const range = expressRange(parsed, standardDays);
  // A service priced on request has no base to take a percentage of: no express on the form.
  if (!range || !(base > 0)) return null;

  const days = value != null ? Math.min(Math.max(value, range.min), range.max) : null;
  const quote = days != null ? expressQuote({ schedule: parsed, standardDays, base, days }) : null;
  const readyBy = days != null ? new Date(Date.now() + days * DAY_MS) : null;
  const choose = (express: boolean) => onChange(express ? (days ?? range.max) : null);

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-foreground">Delivery speed</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup">
        <Choice selected={days == null} onSelect={() => choose(false)} icon={<LuClock className="size-4" aria-hidden />} title="Standard">
          About {standardDays} days, no extra charge
        </Choice>
        <Choice selected={days != null} onSelect={() => choose(true)} icon={<LuZap className="size-4 text-gold" aria-hidden />} title="Express">
          Pick the days, from {range.min} to {range.max}
        </Choice>
      </div>

      {days != null ? (
        <div className="space-y-2 rounded-2xl bg-zone p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-foreground">Delivered in</span>
            <QuantityStepper value={days} min={range.min} max={range.max} noun="day" onChange={(n) => onChange(n)} className="bg-card" />
          </div>
          {quote?.ok ? (
            <p className="text-sm text-foreground">
              <span className="font-mono font-semibold tabular-nums">+{formatNaira(quote.surcharge)}</span>{" "}
              <span className="text-muted-foreground">
                {audience === "staff"
                  ? `(${quote.percent}% of the base price). The ${days}-day clock starts when the downpayment is confirmed.`
                  : `for ${days} days. Ready by ${readyBy ? readyBy.toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" }) : ""} if you pay today: the days count from your downpayment.`}
              </span>
            </p>
          ) : null}
          {audience === "client" ? (
            <p className="text-xs text-muted-foreground">Fewer days cost more. Days you spend getting us something we asked for are added back.</p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

function Choice({
  selected,
  onSelect,
  icon,
  title,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex min-h-12 items-start gap-3 rounded-xl p-3.5 text-left transition-colors",
        selected ? "bg-primary/10 ring-2 ring-primary" : "bg-zone hover:bg-muted",
      )}
    >
      <span className="mt-0.5">{icon}</span>
      <span className="text-sm">
        <span className="font-medium text-foreground">{title}</span>
        <span className="block text-xs text-muted-foreground">{children}</span>
      </span>
    </button>
  );
}
