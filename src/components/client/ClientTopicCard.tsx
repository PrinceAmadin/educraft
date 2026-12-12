"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  LuBookOpen as BookOpen,
  LuCircleCheck as CircleCheck,
  LuDownload as Download,
  LuLoaderCircle as Loader2,
  LuPencil as Pencil,
  LuCircleX as CircleX,
} from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { topicTextFor } from "@/lib/topics/rules";
import type { TopicView } from "@/lib/services/topic-view";
import { cn } from "@/lib/utils";

/**
 * The client's topic package: their three topics to pick from, then the page
 * for their supervisor and what the supervisor said, then "Start my project".
 * In the admin's client preview nothing is actionable.
 */
export function ClientTopicCard({ projectCode, initial, preview = false }: { projectCode: string; initial: TopicView; preview?: boolean }) {
  const router = useRouter();
  const [view, setView] = React.useState(initial);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const [answering, setAnswering] = React.useState<"changes" | "rejected" | null>(null);
  const [note, setNote] = React.useState("");
  const base = `/api/client/projects/${encodeURIComponent(projectCode)}/topic`;

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (TopicView & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? "Something went wrong. Try again.");
      setView(data);
      setConfirmId(null);
      setAnswering(null);
      setNote("");
      // On a registration an approved answer moves the whole page on to "we are checking your topic".
      if (body.action === "upgrade" || body.answer === "approved") router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const text = topicTextFor(view.mode);
  const stage = view.stage;
  const until = view.holdUntil ? new Date(view.holdUntil) : null;
  const waitingOnSupervisor = stage === "AWAITING_SUPERVISOR" || stage === "CHANGES_ASKED";
  const freeRoundLeft = view.roundsReleased < view.freeRounds;

  return (
    <section className="space-y-6">
      <div className={cn("rounded-2xl p-5", stage === "APPROVED" ? "bg-success/10" : "bg-zone")}>
        <p className="flex items-start gap-2 text-[15px] font-medium leading-snug text-foreground">
          {stage === "APPROVED" ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : null}
          {text.stageHeadline[stage]}
        </p>
        {stage === "LAPSED" || view.expired ? (
          <p className="mt-2 text-sm text-muted-foreground">{text.expiredLine}</p>
        ) : until && stage !== "UPGRADED" ? (
          <p className="mt-2 text-sm text-muted-foreground">{text.heldLine(view.credit, view.lockedPrice, until)}</p>
        ) : null}
      </div>

      {stage === "TOPICS_READY" ? (
        <ol className="space-y-4">
          {view.options.map((o) => (
            <li key={o.id} className="rounded-2xl bg-card p-5 shadow-soft">
              <p className="flex items-start gap-2 font-semibold leading-snug text-foreground">
                <BookOpen className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {o.title}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">{o.rationale}</p>
              {o.literatureNote ? <p className="mt-1 text-xs text-muted-foreground">{o.literatureNote}</p> : null}
              {preview ? null : confirmId === o.id ? (
                <div className="mt-4 space-y-3">
                  <p className="text-sm text-foreground">{text.chooseConfirm(o.title)}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => void post({ action: "choose", optionId: o.id }, o.id)} disabled={busy !== null}>
                      {busy === o.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                      Yes, this one
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setConfirmId(null)} disabled={busy !== null}>
                      Not yet
                    </Button>
                  </div>
                </div>
              ) : (
                <Button type="button" variant="outline" className="mt-4" onClick={() => setConfirmId(o.id)} disabled={busy !== null}>
                  {text.chooseButton}
                </Button>
              )}
            </li>
          ))}
        </ol>
      ) : null}

      {view.page && (waitingOnSupervisor || stage === "APPROVED") ? (
        <div className="space-y-3">
          <p className="meta-label">{view.page.business ? "Your business idea" : "Your topic"}</p>
          <p className="font-semibold text-foreground">{view.page.title}</p>
          {view.page.business?.sells ? <p className="text-sm text-muted-foreground">{view.page.business.sells}</p> : null}
          {preview ? null : (
            <a
              href={`${base}/page`}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <Download className="size-4" aria-hidden />
              {text.downloadPage}
            </a>
          )}
        </div>
      ) : null}

      {waitingOnSupervisor && !view.expired && !preview ? (
        <div className="space-y-3">
          <p className="text-base font-semibold text-foreground">{text.askedWhat}</p>
          {stage === "CHANGES_ASKED" ? (
            <p className="text-sm text-muted-foreground">{text.stageHeadline.CHANGES_ASKED}</p>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-3">
            <Button type="button" onClick={() => void post({ action: "answer", answer: "approved" }, "approved")} disabled={busy !== null}>
              {busy === "approved" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CircleCheck className="size-4" aria-hidden />}
              {text.approvedButton}
            </Button>
            {stage === "AWAITING_SUPERVISOR" ? (
              <Button type="button" variant="outline" onClick={() => setAnswering("changes")} disabled={busy !== null}>
                <Pencil className="size-4" aria-hidden />
                {text.changesButton}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setAnswering("rejected")} disabled={busy !== null}>
              <CircleX className="size-4" aria-hidden />
              {text.rejectedButton}
            </Button>
          </div>
          {answering ? (
            <div className="space-y-3 rounded-2xl bg-zone p-4">
              {answering === "rejected" ? (
                <p className="text-sm text-foreground">{freeRoundLeft ? text.rejectedFree : text.rejectedPaid(view.credit)}</p>
              ) : null}
              <Textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={answering === "changes" ? text.changesPlaceholder : text.rejectedPlaceholder}
                aria-label={answering === "changes" ? text.changesPlaceholder : text.rejectedPlaceholder}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void post({ action: "answer", answer: answering, note }, answering)} disabled={busy !== null}>
                  {busy === answering ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  Send
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAnswering(null)} disabled={busy !== null}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {stage === "APPROVED" && view.quote && !view.expired ? (
        <div className="space-y-3">
          <p className="text-sm text-foreground">
            {text.startLine(view.quote.serviceName, view.quote.price, view.quote.credit, view.quote.toPay)}
          </p>
          {preview ? null : (
            <Button type="button" size="lg" onClick={() => void post({ action: "upgrade" }, "upgrade")} disabled={busy !== null}>
              {busy === "upgrade" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {text.startButton}
            </Button>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
