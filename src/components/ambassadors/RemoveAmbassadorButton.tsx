"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuLoaderCircle, LuUserMinus } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { REMOVAL_TEXT as T, REMOVE_REASON_MAX, REMOVE_REASON_MIN, slotReopensAt } from "@/lib/ambassadors/removal";
import { formatDate } from "@/lib/utils";

/**
 * "Remove from the team": the one way an ambassador leaves for good. The
 * dialog says exactly what happens before anything is done.
 */
export function RemoveAmbassadorButton({
  ambassadorId,
  fullName,
  slotLabel,
  hasHistory,
  subCount,
}: {
  ambassadorId: string;
  fullName: string;
  /** "EduCraftA-047", or null when they hold no slot. */
  slotLabel: string | null;
  hasHistory: boolean;
  subCount: number;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const reopens = formatDate(slotReopensAt(new Date())!);

  async function remove() {
    if (reason.trim().length < REMOVE_REASON_MIN) {
      setError(T.reasonTooShort);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ambassadors/${ambassadorId}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { deleted?: boolean; error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Could not remove them.");
      setOpen(false);
      if (data?.deleted) router.push("/admin/ambassadors/list");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove them.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" className="text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <LuUserMinus className="size-4" aria-hidden />
        {T.remove}
      </Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{T.removeTitle(fullName)}</DialogTitle>
            <DialogDescription>{T.removeIntro}</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-foreground">
            <li>{hasHistory ? T.removeKeeps : T.removeNoHistory}</li>
            <li>{T.removeSignIn}</li>
            <li>{slotLabel ? T.removeSlot(slotLabel, reopens) : T.removeNoSlot}</li>
            {subCount > 0 ? <li>{T.removeSubs(subCount)}</li> : null}
          </ul>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-foreground">{T.reasonLabel}</span>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REMOVE_REASON_MAX}
              placeholder="e.g. Graduated and no longer recruiting"
            />
          </label>
          <p className="text-xs text-muted-foreground">{T.removePermanent}</p>
          {error ? (
            <p className="flex items-center gap-1.5 text-sm text-danger" role="alert">
              <LuCircleAlert className="size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={remove} disabled={busy}>
              {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuUserMinus className="size-4" aria-hidden />}
              {T.remove}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
