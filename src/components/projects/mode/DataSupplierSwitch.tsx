"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert } from "react-icons/lu";
import { useConfirm } from "@/components/ui/confirm";
import type { SupplierSwitchState } from "@/lib/generation/pause-points";
import { cn } from "@/lib/utils";

/** Every sentence the switch shows (founder, 10 Dec 2026). */
export const DATA_SUPPLIER_SWITCH_TEXT = {
  label: "Implementation handled by EduCraft",
  on: "On: we build the implementation, so the client is never asked for the build or data files. Your specialist adds them on this tab, and the client's delivery date does not wait.",
  off: "Off: the client supplies the implementation files. When the report pauses for them, the client is asked on their dashboard and their delivery date waits.",
  isDefault: "Not set on this project yet: the client is assumed until you switch it on.",
  confirmOnTitle: "Handle the implementation ourselves?",
  confirmOn:
    "The client stops being asked for these files. A request waiting on them leaves their dashboard, and their delivery date stops waiting (the wait was ours). Add the files on this tab and verify as usual.",
  confirmOnLabel: "Yes, we handle it",
  confirmOffTitle: "Hand the implementation back to the client?",
  confirmOff:
    "The client supplies these files from now on. A request we have not yet sent for checking goes to them now: they are notified, it shows on their dashboard, and their delivery date waits from today.",
  confirmOffLabel: "Yes, the client does it",
} as const;

/**
 * Founder/COO, Report tab: who does the implementation a data pause asks for. The client is
 * assumed by default, in every mode; turning it on stops the client being asked,
 * and turning it off again hands an open request back to them.
 */
export function DataSupplierSwitch({ initial, endpoint }: { initial: SupplierSwitchState; endpoint: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const t = DATA_SUPPLIER_SWITCH_TEXT;
  const [state, setState] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function toggle() {
    const next = !state.byEduCraft;
    const ok = await confirm({
      title: next ? t.confirmOnTitle : t.confirmOffTitle,
      description: next ? t.confirmOn : t.confirmOff,
      confirmLabel: next ? t.confirmOnLabel : t.confirmOffLabel,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_supplier", byEduCraft: next }) });
      const data = (await res.json().catch(() => null)) as { error?: string; supplier?: SupplierSwitchState } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't save. Try again.");
      setState(data?.supplier ?? { ...state, byEduCraft: next, isDefault: false });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id="data-supplier-label" className="text-sm font-medium text-foreground">
            {t.label}
          </p>
          <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted-foreground">
            {state.byEduCraft ? t.on : t.off}
            {state.isDefault ? ` ${t.isDefault}` : ""}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={state.byEduCraft}
          aria-labelledby="data-supplier-label"
          disabled={busy}
          onClick={toggle}
          className={cn(
            "relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60",
            state.byEduCraft ? "bg-primary" : "bg-border",
          )}
        >
          <span className={cn("inline-block size-5 rounded-full bg-white shadow transition-transform", state.byEduCraft ? "translate-x-6" : "translate-x-1")} />
          <span className="sr-only">{state.byEduCraft ? "On" : "Off"}</span>
        </button>
      </div>
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-danger">
          <LuCircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}
