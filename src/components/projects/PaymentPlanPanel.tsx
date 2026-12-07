"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuCircleCheck, LuHourglass, LuLoaderCircle } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { INSTALMENT_TEXT, type InstalmentRow } from "@/lib/finance/instalment-rules";
import { formatNaira } from "@/lib/utils";

/**
 * The instalment plan on a project's Financials tab: where each part stands,
 * and (founder + COO) putting the order on a plan or back on the standard terms.
 */
export function PaymentPlanPanel({
  projectCode,
  rows,
  shares,
  canChange,
  locked,
}: {
  projectCode: string;
  /** The plan's parts, or null for a standard order. */
  rows: InstalmentRow[] | null;
  shares: number[] | null;
  canChange: boolean;
  /** Why the plan can no longer change (part of the balance paid, fully paid…). */
  locked: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState<number[]>(shares ?? [35, 35, 30]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save(next: number[] | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectCode)}/payment-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shares: next }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "That did not work.");
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-semibold text-foreground">Payment plan</h3>
      {rows ? (
        <>
          <p className="text-sm text-muted-foreground">{INSTALMENT_TEXT.summary(rows.map((r) => r.percent))}.</p>
          <ul className="divide-y divide-border/80">
            {rows.map((r) => (
              <li key={r.number} className="flex items-center justify-between gap-4 py-2.5">
                <span className="flex items-center gap-2 text-sm text-foreground">
                  {r.paid ? (
                    <LuCircleCheck className="size-4 text-success" aria-label="Paid" />
                  ) : (
                    <LuHourglass className="size-4 text-muted-foreground" aria-label="Not paid" />
                  )}
                  Instalment {r.number} · {r.percent}%
                  <span className="text-xs text-muted-foreground">({INSTALMENT_TEXT.dueLabel[r.due]})</span>
                </span>
                <span className="font-mono text-sm tabular-nums text-foreground">{formatNaira(r.amount)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Standard terms: downpayment, then the balance.</p>
      )}

      {canChange && !locked ? (
        editing ? (
          <div className="space-y-3 rounded-2xl bg-zone p-4">
            <div className="flex flex-wrap items-end gap-3">
              {draft.map((s, i) => (
                <label key={i} className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Part {i + 1} (%)
                  <Input
                    type="number"
                    inputMode="numeric"
                    className="w-24"
                    value={String(s)}
                    onChange={(e) => {
                      const n = Math.round(Number(e.target.value));
                      setDraft((d) => d.map((x, j) => (j === i ? (Number.isFinite(n) ? n : 0) : x)));
                    }}
                  />
                </label>
              ))}
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(draft.length === 3 ? [50, 50] : [35, 35, 30])}>
                {draft.length === 3 ? "Use 2 parts" : "Use 3 parts"}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={busy} onClick={() => save(draft)}>
                {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                Save plan
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
              {rows ? "Change the plan" : "Switch to instalments"}
            </Button>
            {rows ? (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => save(null)}>
                Back to standard terms
              </Button>
            ) : null}
          </div>
        )
      ) : locked && canChange ? (
        <p className="text-xs text-muted-foreground">{locked}</p>
      ) : null}

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </section>
  );
}
