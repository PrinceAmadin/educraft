"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuCircleCheck, LuLoaderCircle, LuRefreshCw, LuTriangleAlert, LuWandSparkles, LuWorkflow } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { CHAPTER_REVIEW_TEXT } from "@/lib/chapter-review";
import type { CheckView } from "@/lib/quality/chapter-gate";
import { anyFixable, FIX_VIEW_TEXT, fixRunningText, type UploadFixView } from "@/lib/quality/upload-fix";
import { cn } from "@/lib/utils";
import { PENDING_NOTICE, isPendingAnswer, pollUntil } from "@/lib/pending-work";

/**
 * Chapter gate: one chapter check's result (the AI text's, or an upload's), for the COO's card and the
 * specialist's panel. While a check runs the page refreshes itself every 10 seconds. Staff may press
 * Check now / Check again; the specialist only reads.
 */
export function ChapterCheckResult({
  check,
  checking,
  label,
  audience,
  checkUrl,
  checkBody,
  figuresUrl,
  figuresToDraw,
  fix,
}: {
  check: CheckView | null;
  /** A check is running (or about to): the result is not in yet. */
  checking: boolean;
  /** "Quality check of the AI draft", "Quality check of this version". */
  label: string;
  audience: "staff" | "specialist";
  /** Staff: where Check now / Check again posts (null = no button). */
  checkUrl?: string | null;
  checkBody?: Record<string, unknown>;
  /** Staff: where "Draw the figures" posts, and how many diagrams HQ can still draw. */
  figuresUrl?: string | null;
  figuresToDraw?: number;
  /**
   * "Fix these points" on a failed upload: where it posts, which version it fixes, the chapter's fix
   * (running, or how it ended) and whether "Approve it when it passes" is offered (staff only).
   */
  fix?: { url: string; versionId: string; view: UploadFixView | null; canApprove: boolean } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [drawing, setDrawing] = React.useState(false);
  const [drawNote, setDrawNote] = React.useState<string | null>(null);

  async function drawFigures() {
    if (!figuresUrl) return;
    setDrawing(true);
    setError(null);
    setDrawNote(null);
    try {
      const res = await fetch(figuresUrl, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { error?: string; drawn?: number; failed?: { description: string }[] } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      if (isPendingAnswer(res, data)) {
        // Still drawing after the request ran out: the figures are saved as they land; refresh until then.
        setDrawNote(PENDING_NOTICE);
        await pollUntil(async () => {
          router.refresh();
          return false;
        }, { everyMs: 15_000, forMs: 3 * 60_000 });
        return;
      }
      const failed = data?.failed?.length ?? 0;
      setDrawNote(
        `${data?.drawn ?? 0} figure${data?.drawn === 1 ? "" : "s"} drawn${failed ? `; ${failed} could not be drawn and stay${failed === 1 ? "s" : ""} for the specialist` : ""}. The chapter is being checked again.`,
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    } finally {
      setDrawing(false);
    }
  }
  const [error, setError] = React.useState<string | null>(null);
  const [showWarnings, setShowWarnings] = React.useState(false);
  const [fixing, setFixing] = React.useState(false);
  const [approveWhenPassed, setApproveWhenPassed] = React.useState(true);
  const t = CHAPTER_REVIEW_TEXT.check;
  const fixLive = Boolean(fix?.view?.live) || fixing;
  // The last fix belongs on this card when it started from, or ended on, this version. A fix that did
  // not get its version through is stale once the version itself has since passed its check (EC-00034
  // Chapter One, 11 Dec 2026: the failure was the check's own, corrected; the old "still has the points
  // below" box under a passed check read as if nothing had been fixed).
  const staleFix = !checking && check?.status === "PASSED" && (fix?.view?.outcome === "failed" || fix?.view?.outcome === "error");
  const lastFix = fix?.view && !fix.view.live && !staleFix && (fix.view.latestVersionId === fix.versionId || fix.view.sourceVersionId === fix.versionId) ? fix.view : null;

  React.useEffect(() => {
    if (!checking && !fixLive) return;
    const id = window.setInterval(() => router.refresh(), fixLive ? 8_000 : 10_000);
    return () => window.clearInterval(id);
  }, [checking, fixLive, router]);

  React.useEffect(() => {
    if (fixing && fix?.view?.live) setFixing(false);
  }, [fixing, fix?.view?.live]);

  async function startFix() {
    if (!fix) return;
    setFixing(true);
    setError(null);
    try {
      const res = await fetch(fix.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: fix.versionId, ...(fix.canApprove ? { approveIfPassed: approveWhenPassed } : {}) }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      router.refresh();
    } catch (err) {
      setFixing(false);
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    }
  }

  async function run(force: boolean) {
    if (!checkUrl) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(checkUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...checkBody, force }) });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const status = checking ? "RUNNING" : (check?.status ?? "NONE");
  const tone =
    status === "PASSED" ? "text-success" : status === "FAILED" ? "text-danger" : status === "ERROR" ? "text-gold" : "text-muted-foreground";
  const Icon = status === "PASSED" ? LuCircleCheck : status === "FAILED" ? LuTriangleAlert : status === "ERROR" ? LuCircleAlert : LuLoaderCircle;

  return (
    <div className="space-y-2" data-chapter-check={status}>
      <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium", tone)}>
        <Icon className={cn("size-4 shrink-0", status === "RUNNING" && "animate-spin")} aria-hidden />
        <span>
          {label}: {t.chip[status as keyof typeof t.chip]}
          {check && status !== "RUNNING" && check.applicable != null ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              · <span className="font-mono">{check.passedCount ?? 0}</span> of <span className="font-mono">{check.applicable}</span> checks
            </span>
          ) : null}
          {audience === "staff" && check?.costNaira != null && status !== "RUNNING" ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              · <span className="font-mono">₦{check.costNaira.toFixed(2)}</span>
            </span>
          ) : null}
        </span>
      </p>

      {status === "ERROR" && check?.error ? <p className="text-[13px] text-muted-foreground">{check.error.slice(0, 240)}</p> : null}

      {status === "FAILED" && check?.failures.length ? (
        <ul className="space-y-1.5 text-[13px] text-foreground">
          {check.failures.map((f, i) => (
            <li key={`${f.id}-${i}`} className="flex gap-2">
              <span className="font-mono text-xs text-danger">{f.id}</span>
              <span className="min-w-0">
                {f.message}
                {f.quote ? <span className="text-muted-foreground"> (&ldquo;{f.quote.slice(0, 140)}&rdquo;)</span> : null}
                {f.fix ? <span className="block text-muted-foreground">{f.fix}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {check && check.warnings.length && status !== "RUNNING" ? (
        <div>
          <button type="button" className="text-[13px] font-medium text-muted-foreground underline-offset-2 hover:underline" aria-expanded={showWarnings} onClick={() => setShowWarnings((v) => !v)}>
            {showWarnings ? "Hide" : "Show"} {check.warnings.length} point{check.warnings.length === 1 ? "" : "s"} to look at
          </button>
          {showWarnings ? (
            <ul className="mt-1.5 space-y-1 text-[13px] text-muted-foreground">
              {check.warnings.map((w, i) => (
                <li key={`${w.id}-${i}`}>
                  <span className="font-mono text-xs">{w.id}</span> {w.message}
                  {w.fix ? ` ${w.fix}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {fixLive ? (
        <p className="flex items-center gap-2 text-sm font-medium text-primary" role="status" data-upload-fix="running">
          <LuLoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
          {fixRunningText(fix?.view)}
        </p>
      ) : null}

      {lastFix && lastFix.outcome ? (
        <div className="space-y-1.5 rounded-xl bg-card p-3 shadow-soft" data-upload-fix={lastFix.outcome}>
          <p className={cn("flex items-center gap-2 text-sm font-medium", lastFix.outcome === "passed" || lastFix.outcome === "approved" ? "text-success" : lastFix.outcome === "failed" ? "text-gold" : "text-danger")}>
            {lastFix.outcome === "passed" || lastFix.outcome === "approved" ? <LuCircleCheck className="size-4 shrink-0" aria-hidden /> : <LuCircleAlert className="size-4 shrink-0" aria-hidden />}
            {FIX_VIEW_TEXT.outcome[lastFix.outcome]}
            {audience === "staff" && lastFix.costNaira != null ? <span className="font-normal text-muted-foreground"> · <span className="font-mono">₦{lastFix.costNaira.toFixed(2)}</span></span> : null}
          </p>
          {lastFix.fixed.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-foreground">
              {lastFix.fixed.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          ) : null}
          {lastFix.error ? <p className="text-[13px] text-muted-foreground">{lastFix.error}</p> : null}
        </div>
      ) : null}

      {fix && status === "FAILED" && !fixLive && check && anyFixable(check.failures.map((f) => ({ id: f.id, layer: "structural" as const }))) ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="button" size="sm" className="min-h-10" onClick={() => void startFix()}>
              <LuWandSparkles aria-hidden />
              {FIX_VIEW_TEXT.button}
            </Button>
            {fix.canApprove ? (
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-foreground">
                <input type="checkbox" className="size-4 accent-primary" checked={approveWhenPassed} onChange={(e) => setApproveWhenPassed(e.target.checked)} />
                {FIX_VIEW_TEXT.approveToggle}
              </label>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">{audience === "staff" ? FIX_VIEW_TEXT.hint : FIX_VIEW_TEXT.hint.replace(/ About ₦.*$/, "")}</p>
        </div>
      ) : null}

      {audience === "staff" && checkUrl && !checking && !fixLive ? (
        <div className="flex flex-wrap items-center gap-2">
          {status === "NONE" || status === "ERROR" || status === "FAILED" ? (
            <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={busy} onClick={() => void run(status !== "NONE")}>
              {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuRefreshCw aria-hidden />}
              {status === "NONE" ? "Check now" : "Check again"}
            </Button>
          ) : null}
          {status === "FAILED" ? <span className="text-xs text-muted-foreground">Check again runs the AI reviews afresh (about ₦50).</span> : null}
        </div>
      ) : null}
      {audience === "staff" && figuresUrl && figuresToDraw ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={drawing} onClick={() => void drawFigures()}>
            {drawing ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuWorkflow aria-hidden />}
            {drawing ? "Drawing the figures…" : `Draw ${figuresToDraw === 1 ? "the figure" : `the ${figuresToDraw} figures`}`}
          </Button>
          <span className="text-xs text-muted-foreground">
            HQ draws the {figuresToDraw === 1 ? "diagram" : "diagrams"} still marked as placeholders (about ₦30 each); the chapter is then checked again.
          </span>
        </div>
      ) : null}
      {drawNote ? <p className="text-[13px] text-muted-foreground">{drawNote}</p> : null}
      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}
