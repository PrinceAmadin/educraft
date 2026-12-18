"use client";

import * as React from "react";
import { LuCircleAlert, LuCircleCheck, LuLoaderCircle, LuWrench } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { REPAIR_TEXT, type RepairLog } from "@/lib/repair/engine";

/**
 * "Fix these failures" and how the last fix went, for any report service on the shared repair engine.
 * While a fix runs, `onPoll` is called every few seconds so the card refreshes itself.
 */
export function RepairStatus({ log, fixable, canFix, onFix, onPoll, showCost }: { log: RepairLog | null; fixable: boolean; canFix: boolean; onFix: () => Promise<void>; onPoll: () => void; showCost: boolean }) {
  const [busy, setBusy] = React.useState(false);
  const running = log?.status === "running";
  React.useEffect(() => {
    if (!running) return;
    const t = window.setInterval(onPoll, 5000);
    return () => window.clearInterval(t);
  }, [running, onPoll]);
  if (!log && !fixable) return null;
  const cost = (log?.rounds.reduce((a, r) => a + r.costNaira, 0) ?? 0) + (log?.review?.costNaira ?? 0);
  return (
    <div className="space-y-2 rounded-2xl bg-zone p-4" data-repair={log?.status ?? "none"}>
      {running ? (
        <p className="flex items-center gap-2 text-sm text-foreground" role="status">
          <LuLoaderCircle className="size-4 animate-spin text-primary" aria-hidden />
          {REPAIR_TEXT.running} {log.rounds.length ? `Round ${log.rounds.length + 1}.` : ""}
        </p>
      ) : log?.status === "passed" ? (
        <p className="flex items-start gap-2 text-sm text-success">
          <LuCircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          {REPAIR_TEXT.passed(log.rounds.length)}
        </p>
      ) : log?.status === "stalled" ? (
        <div className="space-y-1">
          <p className="flex items-start gap-2 text-sm text-foreground">
            <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
            {log.rounds.length ? REPAIR_TEXT.stalled(log.left.length) : REPAIR_TEXT.nothing}
          </p>
          {log.left.length ? (
            <ul className="list-disc space-y-0.5 pl-9 text-[13px] text-muted-foreground">
              {log.left.slice(0, 10).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : log?.status === "error" ? (
        <p className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {REPAIR_TEXT.error}
        </p>
      ) : null}
      {log?.review ? (
        <div className="space-y-1 text-[13px]">
          <p className="text-foreground">
            The reviewer&apos;s pass: {log.review.points.length} point{log.review.points.length === 1 ? "" : "s"} raised, {log.review.applied} fixed in place{log.review.refused.length ? `, ${log.review.refused.length} edit(s) refused to protect the content` : ""}.
          </p>
          {log.review.unfixable.length ? (
            <>
              <p className="font-medium text-foreground">For the person approving the paper:</p>
              <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                {log.review.unfixable.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </>
          ) : null}
          {log.review.points.length ? (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Every point the reviewer raised</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {log.review.points.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {log && log.rounds.length ? (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-muted-foreground">What was changed{showCost && cost ? ` · ₦${cost.toLocaleString("en-NG", { maximumFractionDigits: 0 })}` : ""}</summary>
          <ul className="mt-1.5 space-y-1 text-muted-foreground">
            {log.rounds.map((r) => (
              <li key={r.round}>
                Round {r.round}: {r.before} failing → {r.after}. {[...r.codeChanges, r.applied ? `${r.applied} sentence edit(s)` : ""].filter(Boolean).join("; ")}
                {r.refused.length ? ` · ${r.refused.length} edit(s) refused to protect the content` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {canFix && fixable && !running ? (
        <Button
          type="button"
          className="h-11"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onFix();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuWrench className="size-4" aria-hidden />}
          {REPAIR_TEXT.button}
        </Button>
      ) : null}
    </div>
  );
}
