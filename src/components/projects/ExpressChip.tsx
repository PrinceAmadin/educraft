import { LuZap } from "react-icons/lu";
import { cn, formatDate } from "@/lib/utils";

/**
 * Express (8 Dec 2026): a quiet marker on an express job for staff, with the
 * express date once the downpayment has started the clock. Never shown to clients.
 */
export function ExpressChip({
  isExpress,
  days,
  dueAt,
  onTime,
  className,
}: {
  isExpress: boolean;
  days?: number | null;
  dueAt?: Date | string | null;
  onTime?: boolean | null;
  className?: string;
}) {
  if (!isExpress) return null;
  const late = onTime === false;
  const label = dueAt ? `Express · due ${formatDate(dueAt)}` : days ? `Express · ${days} days` : "Express";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
        late ? "bg-danger/10 text-danger" : "bg-gold/15 text-gold",
        className,
      )}
      title={late ? "Handed in after the express date" : onTime ? "Handed in by the express date" : undefined}
    >
      <LuZap className="size-3" aria-hidden />
      {late ? "Express · late" : onTime ? "Express · on time" : label}
    </span>
  );
}
