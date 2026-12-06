import { cn } from "@/lib/utils";

/**
 * The "needs attention" count pill for a sidebar item. Hidden at zero.
 * `inline` sits at the end of an expanded row; `overlay` rides the top-right of
 * an icon (collapsed sidebar, mobile slots).
 */
export function AttentionBadge({ count, variant = "inline" }: { count: number; variant?: "inline" | "overlay" }) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  if (variant === "overlay") {
    return (
      <span
        aria-hidden
        className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 font-mono text-[10px] font-semibold leading-none text-white"
      >
        {label}
      </span>
    );
  }
  return (
    <span className="ml-auto rounded-full bg-gold/15 px-1.5 font-mono text-[11px] font-semibold tabular-nums text-gold">{label}</span>
  );
}
