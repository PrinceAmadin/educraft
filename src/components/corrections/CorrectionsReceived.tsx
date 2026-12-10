"use client";

import * as React from "react";
import { LuDownload, LuFileText, LuImage, LuLoaderCircle, LuMic, LuNotebookPen, LuPlay } from "react-icons/lu";
import { clock, type CorrectionInputKind } from "@/lib/corrections/rules";
import type { CorrectionInputView, CorrectionSubmissionView } from "@/lib/services/corrections/intake";
import { formatDate } from "@/lib/utils";

/**
 * Staff view of the supervisor corrections a client sent (Correction Arm,
 * Phase 1): each submission with its voice notes (playable here), files and
 * notes, newest first. The worker owns corrections; the COO and CEO see the
 * same list on the project page. Reading and proposing fixes come in Phase 2-3.
 */
export function CorrectionsReceived({ submissions, filesBase, heading = "Supervisor corrections from the client" }: { submissions: CorrectionSubmissionView[]; filesBase: string; heading?: string }) {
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
              <Row key={i.id} item={i} filesBase={filesBase} />
            ))}
          </ul>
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

function Row({ item, filesBase }: { item: CorrectionInputView; filesBase: string }) {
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
          <p className="text-xs text-muted-foreground">{where}</p>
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
