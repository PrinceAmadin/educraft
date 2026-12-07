"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuHandshake, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/Field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TRUST_REASON_MIN, TRUST_TEXT } from "@/lib/trust";

/** The CEO only: start an unpaid order before its downpayment, for someone he trusts to pay. */
export function StartOnTrust({ projectCode }: { projectCode: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectCode)}/trust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "That did not work. Try again.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <LuHandshake className="size-4" aria-hidden />
        {TRUST_TEXT.button}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{TRUST_TEXT.heading}</DialogTitle>
            <DialogDescription>{TRUST_TEXT.explain}</DialogDescription>
          </DialogHeader>
          <p className="rounded-xl bg-gold/10 p-3 text-sm text-foreground">{TRUST_TEXT.risk}</p>
          <Field label={TRUST_TEXT.reasonLabel} htmlFor="trust-reason" required>
            <Input id="trust-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={TRUST_TEXT.reasonPlaceholder} maxLength={300} />
          </Field>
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
            <Button type="button" onClick={() => void submit()} disabled={busy || reason.trim().length < TRUST_REASON_MIN}>
              {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
              {TRUST_TEXT.confirm}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
