"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuDownload, LuFileText, LuImage, LuLoaderCircle, LuMapPinOff, LuMic, LuNotebookPen, LuPlay, LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { clock, type CorrectionInputKind } from "@/lib/corrections/rules";
import type { CorrectionInputView } from "@/lib/services/corrections/intake";
import type { StaffItemView, StaffReadingView, StaffSubmissionView } from "@/lib/services/corrections/staff-view";
import { cn, formatDate } from "@/lib/utils";

/**
 * Staff view of the supervisor corrections a client sent (Correction Arm,
 * Phase 1): each submission with its voice notes (playable here), files and
 * notes, newest first. The worker owns corrections; the COO and CEO see the
 * same list on the project page. Since Phase 2 each submission also shows what
 * HQ read from each input and the separate corrections found in it; the founder
 * and the COO can have it read again (`readAgainUrl`). Proposed fixes: Phase 3.
 */
export function CorrectionsReceived({
  submissions,
  filesBase,
  readAgainUrl,
  heading = "Supervisor corrections from the client",
}: {
  submissions: StaffSubmissionView[];
  filesBase: string;
  /** POST { submissionId } to read a submission again (founder and COO only). */
  readAgainUrl?: string;
  heading?: string;
}) {
  const router = useRouter();
  const reading = submissions.some((s) => s.reading.active);
  // While HQ is reading, refresh every 15 seconds so the items appear without a reload.
  React.useEffect(() => {
    if (!reading) return;
    const t = window.setInterval(() => router.refresh(), 15_000);
    return () => window.clearInterval(t);
  }, [reading, router]);
  if (submissions.length === 0) return null;
  return (
    <section className="space-y-5" aria-labelledby="corrections-received">
      <div>
        <h2 id="corrections-received" className="text-base font-semibold text-foreground">{heading}</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Sent by the client from their dashboard. Listen to each voice note and open each file before you change the work.
        </p>
      </div>
      {submissions.map((s) => (
        <div key={s.id} className="space-y-1">
          <p className="meta-label">
            {s.sentAt ? formatDate(s.sentAt) : "Not sent"}
            {s.roundNumber ? ` · Round ${s.roundNumber}` : " · During writing"}
          </p>
          <ul className="divide-y divide-border/60">
            {s.inputs.map((i) => (
              <Row key={i.id} item={i} filesBase={filesBase} read={s.reading.inputs[i.id]} />
            ))}
          </ul>
          <ReadingResult submissionId={s.id} reading={s.reading} readAgainUrl={readAgainUrl} />
        </div>
      ))}
    </section>
  );
}

const ICON: Record<CorrectionInputKind, React.ComponentType<{ className?: string }>> = {
  VOICE: LuMic,
  DOCUMENT: LuFileText,
  PDF: LuFileText,
  IMAGE: LuImage,
  TEXT: LuNotebookPen,
};

function Row({ item, filesBase, read }: { item: CorrectionInputView; filesBase: string; read?: { code: string; summary: string | null } }) {
  const Icon = ICON[item.kind];
  const href = item.fileId ? `${filesBase}/${item.fileId}` : null;
  const where = item.chapterHint ? `Chapter ${item.chapterHint}` : "Whole work / not sure";
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          {item.kind === "TEXT" ? (
            <p className="whitespace-pre-line break-words text-sm text-foreground">{item.text}</p>
          ) : (
            <p className="truncate text-sm text-foreground">
              {item.kind === "VOICE" ? `Voice note${item.durationSec ? ` · ${clock(item.durationSec)}` : ""}${item.recorded ? " · recorded on the page" : ""}` : item.fileName}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {read?.code ? <span className="font-mono">{read.code} · </span> : null}
            {where}
            {read?.summary ? ` · ${read.summary}` : ""}
          </p>
          {item.kind === "VOICE" && href ? <VoicePlayer href={href} /> : null}
        </div>
      </div>
      {href ? (
        <a href={href} className="inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-lg px-3 text-sm font-medium text-primary hover:bg-zone">
          <LuDownload className="size-4" aria-hidden />
          Download
        </a>
      ) : null}
    </li>
  );
}

/**
 * Loads the voice note only when asked, as a blob: iPhone Safari will not play
 * audio from a response that cannot answer range requests, but plays a blob URL.
 */
function VoicePlayer({ href }: { href: string }) {
  const [url, setUrl] = React.useState<string | null>(null);
  const [state, setState] = React.useState<"idle" | "loading" | "error">("idle");
  React.useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  async function load() {
    setState("loading");
    try {
      const res = await fetch(href);
      if (!res.ok) throw new Error();
      setUrl(URL.createObjectURL(await res.blob()));
      setState("idle");
    } catch {
      setState("error");
    }
  }

  if (url) return <audio controls autoPlay src={url} className="mt-2 w-full max-w-md" />;
  return (
    <button
      type="button"
      onClick={load}
      disabled={state === "loading"}
      className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-lg pr-3 text-sm font-medium text-primary hover:underline disabled:opacity-60"
    >
      {state === "loading" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuPlay className="size-4" aria-hidden />}
      {state === "error" ? "Could not load it. Try again" : "Play"}
    </button>
  );
}

// ─── Phase 2: what HQ read, and the separate corrections ─────────────────────

function ReadingResult({ submissionId, reading, readAgainUrl }: { submissionId: string; reading: StaffReadingView; readAgainUrl?: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function readAgain() {
    if (!readAgainUrl) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(readAgainUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submissionId }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not start it. Try again.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const againButton =
    readAgainUrl && !reading.active ? (
      <Button type="button" variant="ghost" onClick={readAgain} disabled={busy} className="text-primary">
        {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuRefreshCw className="size-4" aria-hidden />}
        Read again
      </Button>
    ) : null;

  let status: React.ReactNode;
  if (reading.active) {
    status = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LuLoaderCircle className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
        Reading what the client sent. The corrections will be listed here.
      </p>
    );
  } else if (reading.status === "FAILED") {
    status = (
      <p className="flex items-start gap-2 text-sm text-danger">
        <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>Could not finish reading{reading.error ? `: ${reading.error}` : "."}</span>
      </p>
    );
  } else if (reading.status === "DONE") {
    const n = reading.items.length;
    status = <p className="text-sm font-medium text-foreground">{n === 0 ? "No separate corrections were found." : `${n} correction${n === 1 ? "" : "s"} found`}</p>;
  } else {
    status = <p className="text-sm text-muted-foreground">Not read yet.</p>;
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-zone p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {status}
        {againButton}
      </div>
      {reading.note ? <p className="text-sm text-gold">{reading.note}</p> : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {reading.items.length ? (
        <ol className="divide-y divide-border/60">
          {reading.items.map((it, k) => (
            <ItemRow key={it.id} item={it} number={k + 1} />
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function ItemRow({ item, number }: { item: StaffItemView; number: number }) {
  const needsPlace = item.route === "PATCH" && !item.anchorFound;
  return (
    <li className="space-y-1.5 py-3 first:pt-1 last:pb-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-mono text-muted-foreground">{number}.</span>
        <span className="font-medium text-foreground">{item.chapter ? `Chapter ${item.chapter}` : "Whole work"}</span>
        <Chip>{item.kindLabel}</Chip>
        {item.route !== "PATCH" ? <Chip tone="primary">{item.routeLabel}</Chip> : null}
        {item.flagForCoo ? <Chip tone="danger">COO looks first</Chip> : null}
        {item.confidence === "low" ? <Chip tone="gold">Low confidence</Chip> : null}
      </div>
      <p className="text-sm text-foreground">{item.interpretation}</p>
      <p className="whitespace-pre-line break-words text-sm italic text-muted-foreground">Supervisor: &ldquo;{item.supervisorSaid}&rdquo;</p>
      {item.anchor && item.anchorFound ? (
        <p className="break-words text-xs text-muted-foreground">
          In our text: <span className="text-foreground">&ldquo;{item.anchor}&rdquo;</span>
        </p>
      ) : null}
      {needsPlace && item.locationNote ? (
        <p className="flex items-start gap-1.5 text-xs text-gold">
          <LuMapPinOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>Location needed. {item.locationNote}</span>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">From: {item.sources.map((s) => s.words).join("; ")}</p>
    </li>
  );
}

function Chip({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "primary" | "gold" | "danger" }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 font-medium",
        tone === "muted" && "bg-card text-muted-foreground",
        tone === "primary" && "bg-primary/10 text-primary",
        tone === "gold" && "bg-gold/15 text-gold",
        tone === "danger" && "bg-danger/10 text-danger"
      )}
    >
      {children}
    </span>
  );
}
