"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuLoaderCircle, LuNewspaper } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/forms/Field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MAX_PAPERS, paperCountLabel } from "@/lib/publication-pricing";
import { PAPERS_ORDER_TEXT as T, papersOrderPrice, type PapersPayment } from "@/lib/publication/papers-order-rules";
import { TRUST_REASON_MIN } from "@/lib/trust";
import { formatNaira } from "@/lib/utils";
import type { PapersOffer } from "@/lib/services/publication/papers-order";

/** On a report: a linked order for papers drawn from it, paid for separately. */
export function AddPapers({ projectCode, offer, canPayWhenReady }: { projectCode: string; offer: PapersOffer; canPayWhenReady: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [papers, setPapers] = React.useState(1);
  const [payment, setPayment] = React.useState<PapersPayment>("standard");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const price = offer.firstPaperPrice == null ? null : papersOrderPrice(papers, offer.firstPaperPrice);
  const needsReason = payment === "when_ready" && reason.trim().length < TRUST_REASON_MIN;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectCode)}/papers-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ papers, payment, reason: payment === "when_ready" ? reason : null }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; order?: { projectId: string } } | null;
      if (!res.ok || !data?.order) throw new Error(data?.error ?? "That did not work. Try again.");
      router.push(`/admin/projects/${encodeURIComponent(data.order.projectId)}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
      setBusy(false);
    }
  }

  const choices: { value: PapersPayment; label: string; help: string }[] = [
    { value: "standard", label: T.standard(offer.downpaymentPercentage), help: T.standardHelp },
    ...(canPayWhenReady ? [{ value: "when_ready" as const, label: T.whenReady, help: T.whenReadyHelp }] : []),
  ];

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <LuNewspaper className="size-4" aria-hidden />
        {T.button}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{T.heading}</DialogTitle>
            <DialogDescription>{T.explain}</DialogDescription>
          </DialogHeader>
          {offer.unavailable ? (
            <p className="rounded-xl bg-gold/10 p-3 text-sm text-foreground">{offer.unavailable}</p>
          ) : (
            <form className="space-y-4" onSubmit={submit}>
              <Field label={T.countLabel} htmlFor="papers-count">
                <Select id="papers-count" value={papers} onChange={(e) => setPapers(Number(e.target.value))}>
                  {Array.from({ length: MAX_PAPERS }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {paperCountLabel(n)}
                    </option>
                  ))}
                </Select>
              </Field>
              {price != null ? (
                <p className="flex items-baseline justify-between text-sm text-muted-foreground">
                  Price <span className="font-mono text-lg tabular-nums text-foreground">{formatNaira(price)}</span>
                </p>
              ) : null}
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-foreground">{T.paymentLabel}</legend>
                {choices.map((c) => (
                  <label key={c.value} className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl bg-zone p-3">
                    <input
                      type="radio"
                      name="papers-payment"
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      checked={payment === c.value}
                      onChange={() => setPayment(c.value)}
                    />
                    <span className="text-sm">
                      <span className="font-medium text-foreground">{c.label}</span>
                      <span className="block text-xs text-muted-foreground">{c.help}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {payment === "when_ready" ? (
                <Field label={T.reasonLabel} htmlFor="papers-reason" required>
                  <Input id="papers-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                </Field>
              ) : null}
              {offer.reportReady ? null : <p className="text-sm text-muted-foreground">{T.writingWaits}</p>}
              {error ? (
                <p role="alert" className="flex items-start gap-2 text-sm text-danger">
                  <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {error}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || needsReason}>
                  {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                  {T.confirm(papers)}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
