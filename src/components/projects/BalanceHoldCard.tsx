"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuHourglass, LuLoaderCircle, LuCircleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BALANCE_HOLD_TEXT } from "@/lib/balance-hold";
import { PAPERS_ORDER_TEXT } from "@/lib/publication/papers-order-rules";

export interface BalanceHoldCardProps {
  code: string;
  label: string;
  since: string | null;
  remindersSent: number;
  nextReminderDay: number | null;
  /** The balance owed, formatted. */
  owed: string;
  /** Paid once, when it is ready: the whole price is owed, not a balance. */
  payOnce?: boolean;
  /** The client marked it paid and finance has not verified it yet. */
  paidUnverified: boolean;
  /** CEO or COO: may deliver before the balance is paid. */
  canDeliver: boolean;
}

/**
 * The balance hold on a project's page (src/lib/balance-hold.ts): why it is
 * parked, what the client has been told, and the CEO/COO's way to deliver
 * before the balance is paid.
 */
export function BalanceHoldCard(props: BalanceHoldCardProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${encodeURIComponent(props.code)}/deliver-without-balance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "That could not be delivered.");
      }
      setOpen(false);
      setReason("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be delivered.");
    } finally {
      setPending(false);
    }
  };

  const reminders =
    props.nextReminderDay == null
      ? props.remindersSent > 0
        ? `${props.remindersSent} reminder${props.remindersSent === 1 ? "" : "s"} sent`
        : null
      : `${props.remindersSent} reminder${props.remindersSent === 1 ? "" : "s"} sent · next on day ${props.nextReminderDay}`;

  return (
    <section aria-label={BALANCE_HOLD_TEXT.title} className="space-y-3 rounded-2xl bg-zone p-4 sm:px-5">
      <div className="flex items-start gap-3">
        <LuHourglass className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold text-foreground">{props.label}</p>
          <p className="text-[13px] text-muted-foreground">{BALANCE_HOLD_TEXT.staffDetail}</p>
          <p className="text-[13px] text-muted-foreground">
            {props.payOnce ? PAPERS_ORDER_TEXT.holdOwed : "Balance owed"} <span className="font-mono tabular-nums text-foreground">{props.owed}</span>
            {props.since ? ` · since ${new Date(props.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : null}
            {reminders ? ` · ${reminders}` : null}
          </p>
          {props.paidUnverified ? <p className="text-[13px] font-medium text-gold">{BALANCE_HOLD_TEXT.paidUnverified}</p> : null}
        </div>
      </div>

      {props.canDeliver && !open ? (
        <Button type="button" size="sm" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => (setOpen(true), setError(null))}>
          {BALANCE_HOLD_TEXT.deliverButton}
        </Button>
      ) : null}

      {props.canDeliver && open ? (
        <form className="space-y-2.5" onSubmit={submit}>
          <label htmlFor="deliver-reason" className="text-[13px] font-medium text-foreground">
            {BALANCE_HOLD_TEXT.deliverPrompt}
          </label>
          <Textarea id="deliver-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="text-[13px] text-muted-foreground">{BALANCE_HOLD_TEXT.deliverWarning}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" size="sm" className="min-h-11" disabled={pending || reason.trim().length < 3}>
              {pending ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
              {BALANCE_HOLD_TEXT.deliverButton}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-[13px] text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </section>
  );
}
