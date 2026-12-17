import { LuCheck, LuMinus } from "react-icons/lu";
import type { GroupState } from "@/lib/operations/tick-groups";
import { cn } from "@/lib/utils";

/** The square itself: empty, part-ticked (a dash) or ticked. */
export function TickMark({ state }: { state: GroupState }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded border",
        state === "none" ? "border-border" : "border-primary bg-primary text-primary-foreground"
      )}
      aria-hidden
    >
      {state === "all" ? <LuCheck className="size-3" /> : state === "some" ? <LuMinus className="size-3" /> : null}
    </span>
  );
}

const ARIA: Record<GroupState, boolean | "mixed"> = { none: false, some: "mixed", all: true };

/** One line of a checklist. */
export function TickRow({
  checked,
  onToggle,
  disabled,
  code,
  children,
}: {
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  code?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      disabled={disabled}
      className={cn(
        "flex min-h-11 w-full items-center gap-2.5 rounded-lg p-2 text-left text-sm transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none",
        disabled && "cursor-default opacity-70 hover:bg-transparent"
      )}
    >
      <TickMark state={checked ? "all" : "none"} />
      {code ? <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">{code}</span> : null}
      <span className={cn(checked ? "text-muted-foreground line-through" : "text-foreground")}>{children}</span>
    </button>
  );
}

/** The box over a section, or over everything. */
export function TickGroup({
  state,
  onToggle,
  disabled,
  done,
  total,
  strong = false,
  children,
}: {
  state: GroupState;
  onToggle: () => void;
  disabled?: boolean;
  done: number;
  total: number;
  /** The one box over both lists. */
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={ARIA[state]}
      onClick={onToggle}
      disabled={disabled}
      className={cn(
        "flex min-h-11 w-full items-center gap-2.5 rounded-lg p-2 text-left transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none",
        strong ? "text-[15px]" : "text-sm",
        disabled && "cursor-default opacity-70 hover:bg-transparent"
      )}
    >
      <TickMark state={state} />
      <span className="min-w-0 flex-1 font-semibold text-foreground">{children}</span>
      <span className={cn("shrink-0 font-mono text-xs tabular-nums", state === "all" ? "text-success" : "text-muted-foreground")}>
        {done}/{total}
      </span>
    </button>
  );
}
