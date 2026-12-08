"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuLoaderCircle, LuUndo2, LuZap } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatDateTime, formatNaira } from "@/lib/utils";

export interface ExpressPanelData {
  projectCode: string;
  days: number;
  percent: number | null;
  fee: number;
  workerShare: number | null;
  dueAt: string | null;
  onTime: boolean | null;
  refundedAt: string | null;
  /** The date passed with the work not handed in (decided on the server). */
  overdue: boolean;
}

/**
 * Staff view of an express order (8 Dec 2026): the days the client paid for,
 * the fee and the worker's share, the express date, whether it was kept, and,
 * when it was missed, the action that gives the client the fee back (finance
 * only; never automatic).
 */
export function ExpressPanel({ data, canRefund }: { data: ExpressPanelData; canRefund: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const missed = data.onTime === false || (data.onTime == null && data.overdue);

  async function refund() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/finance/projects/${encodeURIComponent(data.projectCode)}/express-refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not give the fee back. Try again.");
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not give the fee back. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const state = data.refundedAt
    ? { text: `Date missed: fee given back on ${formatDateTime(data.refundedAt)}`, tone: "text-muted-foreground" }
    : data.onTime === true
      ? { text: "Handed in by the express date: the worker earns the bonus", tone: "text-success" }
      : missed
        ? { text: "Express date missed: no worker bonus", tone: "text-danger" }
        : data.dueAt
          ? { text: `Due ${formatDateTime(data.dueAt)}`, tone: "text-foreground" }
          : { text: "The clock starts when the downpayment is confirmed", tone: "text-muted-foreground" };

  return (
    <section aria-labelledby="fin-express" className="space-y-3">
      <h3 id="fin-express" className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
        <LuZap className="size-4 text-gold" aria-hidden />
        Express delivery
      </h3>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <Item label="Days paid for" value={`${data.days} days`} />
        <Item label="Express fee" value={`${formatNaira(data.fee)}${data.percent != null ? ` (${data.percent}%)` : ""}`} mono />
        <Item label="Worker's bonus" value={data.workerShare != null ? formatNaira(data.workerShare) : "—"} mono />
        <Item label="EduCraft keeps" value={formatNaira(data.fee - (data.onTime === false ? 0 : (data.workerShare ?? 0)))} mono />
      </dl>
      <p className={cn("text-sm", state.tone)}>{state.text}</p>

      {missed && !data.refundedAt ? (
        <div className="space-y-3 rounded-2xl bg-danger/10 p-4">
          <p className="flex items-start gap-2 text-sm text-foreground">
            <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            Offer the client the {formatNaira(data.fee)} express fee back. It comes off any unpaid balance first; what they already paid is
            recorded as a refund you send.
          </p>
          {canRefund ? (
            open ? (
              <div className="space-y-2">
                <Textarea rows={2} placeholder="Why, in a line (the client sees a short note)" value={note} onChange={(e) => setNote(e.target.value)} />
                {error ? (
                  <p className="text-sm text-danger" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={refund} disabled={busy || note.trim().length < 3}>
                    {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuUndo2 className="size-4" aria-hidden />}
                    Give {formatNaira(data.fee)} back
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                    Not now
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                <LuUndo2 className="size-4" aria-hidden />
                Give the express fee back
              </Button>
            )
          ) : (
            <p className="text-[13px] text-muted-foreground">Finance (the CEO or the CFO) gives the fee back if the client asks for it.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function Item({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="meta-label">{label}</dt>
      <dd className={cn("mt-0.5 text-foreground", mono && "font-mono tabular-nums")}>{value}</dd>
    </div>
  );
}
