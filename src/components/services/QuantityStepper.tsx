"use client";

import { LuMinus, LuPlus } from "react-icons/lu";
import { cn } from "@/lib/utils";

/** A compact − n + control for the cart (copies of a service, or papers). 44px targets. */
export function QuantityStepper({
  value,
  min = 1,
  max,
  onChange,
  noun,
  className,
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (n: number) => void;
  /** Singular noun shown after the number, e.g. "copy", "paper". */
  noun: string;
  className?: string;
}) {
  const plural = noun === "copy" ? "copies" : `${noun}s`;
  return (
    <div className={cn("inline-flex items-center gap-1 rounded-xl bg-zone p-1", className)}>
      <button
        type="button"
        aria-label={`One fewer ${noun}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex size-11 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-card disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <LuMinus className="size-4" aria-hidden />
      </button>
      <span aria-live="polite" className="min-w-[4.5rem] text-center text-sm">
        <span className="font-mono font-semibold tabular-nums text-foreground">{value}</span>{" "}
        <span className="text-muted-foreground">{value === 1 ? noun : plural}</span>
      </span>
      <button
        type="button"
        aria-label={`One more ${noun}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className="flex size-11 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-card disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <LuPlus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
