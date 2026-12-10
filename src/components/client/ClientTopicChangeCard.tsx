"use client";

import * as React from "react";
import Link from "next/link";
import { LuLoaderCircle, LuReplace } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import type { ClientTopicChange } from "@/lib/services/topic-change";
import { formatNaira } from "@/lib/utils";

/** Client wording, in one place. */
export const CLIENT_TOPIC_CHANGE_TEXT = {
  newTitle: "New title",
  addsFee: (fee: number, total: number) => `This change adds ${formatNaira(fee)} to your order, which becomes ${formatNaira(total)}.`,
  free: "This change is free.",
  days: (n: number) => `Your expected delivery moves by ${n} day${n === 1 ? "" : "s"}.`,
  accept: "Accept and continue",
  confirm: (fee: number) => ({
    title: `Accept the ${formatNaira(fee)} change?`,
    description: "It is added to the balance on your order. Your specialist starts on the change once you accept.",
    confirmLabel: "Accept",
  }),
  topUp: (n: number) => `Your new topic starts once you pay ${formatNaira(n)} more.`,
  pay: "Go to payments",
  waiting: "Accepted. Your specialist is updating your work.",
  question: "Questions? Send us a message on the Messages tab.",
};

export function ClientTopicChangeCard({ projectCode, change, preview = false }: { projectCode: string; change: ClientTopicChange; preview?: boolean }) {
  const confirm = useConfirm();
  const [current, setCurrent] = React.useState(change);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function accept() {
    if (!(await confirm(CLIENT_TOPIC_CHANGE_TEXT.confirm(current.fee)))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/client/projects/${encodeURIComponent(projectCode)}/topic-changes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept", changeId: current.id }),
      });
      const data = (await res.json().catch(() => null)) as { changes?: ClientTopicChange[]; error?: string } | null;
      if (!res.ok || !data?.changes) throw new Error(data?.error ?? "That did not work. Try again.");
      const next = data.changes.find((c) => c.id === current.id);
      if (next) setCurrent(next);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-gold/10 p-5">
      <p className="flex items-start gap-2 text-[15px] font-medium leading-snug text-foreground">
        <LuReplace className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
        {current.label}
      </p>
      <div>
        <p className="meta-label">{CLIENT_TOPIC_CHANGE_TEXT.newTitle}</p>
        <p className="mt-1 text-sm font-medium text-foreground">{current.newTitle}</p>
      </div>
      <p className="text-sm text-foreground">{current.fee > 0 ? CLIENT_TOPIC_CHANGE_TEXT.addsFee(current.fee, current.priceAfter) : CLIENT_TOPIC_CHANGE_TEXT.free}</p>
      {current.extraDays > 0 ? <p className="text-sm text-muted-foreground">{CLIENT_TOPIC_CHANGE_TEXT.days(current.extraDays)}</p> : null}
      {current.status === "ACCEPTED" && current.topUpDue > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{CLIENT_TOPIC_CHANGE_TEXT.topUp(current.topUpDue)}</p>
          <Link href={`/client/projects/${encodeURIComponent(projectCode)}?tab=payments`} className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
            {CLIENT_TOPIC_CHANGE_TEXT.pay}
          </Link>
        </div>
      ) : current.status === "ACCEPTED" ? (
        <p className="text-sm text-muted-foreground">{CLIENT_TOPIC_CHANGE_TEXT.waiting}</p>
      ) : null}
      {current.canAccept && !preview ? (
        <Button type="button" onClick={accept} disabled={busy}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {CLIENT_TOPIC_CHANGE_TEXT.accept}
        </Button>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <p className="text-xs text-muted-foreground">{CLIENT_TOPIC_CHANGE_TEXT.question}</p>
    </section>
  );
}
