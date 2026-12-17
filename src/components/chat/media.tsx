"use client";

import * as React from "react";
import { LuDownload, LuFileText, LuLoaderCircle, LuPause, LuPlay } from "react-icons/lu";
import { DocumentViewer } from "@/components/documents/viewer/ViewLink";
import { viewerKind } from "@/lib/documents/viewer-kinds";
import { clock } from "@/lib/chat/rules";
import { humanSize } from "@/lib/files/upload-client";
import { cn } from "@/lib/utils";

/**
 * A private file as a page-local address. The download routes force a download and forbid running
 * anything, so pictures and voice notes are fetched once and played from memory.
 */
export function useBlobUrl(href: string | null): { url: string | null; failed: boolean } {
  const [state, setState] = React.useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  React.useEffect(() => {
    if (!href) return;
    let url: string | null = null;
    let stopped = false;
    fetch(href, { cache: "no-store" })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        if (stopped) return;
        url = URL.createObjectURL(b);
        setState({ url, failed: false });
      })
      .catch(() => !stopped && setState({ url: null, failed: true }));
    return () => {
      stopped = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [href]);
  return state;
}

const SPEEDS = [1, 1.5, 2] as const;

/**
 * A voice note: play or pause, a bar to move through it, the time, and 1x / 1.5x / 2x. `durationSec` comes
 * from the recorder, because a browser's WebM recording often carries no length of its own.
 */
export function VoiceNotePlayer({ href, src, durationSec, mine }: { href?: string; src?: string; durationSec: number; mine: boolean }) {
  const [load, setLoad] = React.useState(Boolean(src));
  const fetched = useBlobUrl(load && !src ? href ?? null : null);
  const url = src ?? fetched.url;
  const audio = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const [speed, setSpeed] = React.useState<(typeof SPEEDS)[number]>(1);
  const wantPlay = React.useRef(false);
  const total = Math.max(1, durationSec);

  React.useEffect(() => {
    const a = audio.current;
    if (a && url && wantPlay.current) {
      wantPlay.current = false;
      a.playbackRate = speed;
      void a.play().catch(() => setPlaying(false));
    }
  }, [url, speed]);

  function toggle() {
    const a = audio.current;
    if (!url) {
      wantPlay.current = true;
      setLoad(true);
      return;
    }
    if (!a) return;
    if (a.paused) {
      a.playbackRate = speed;
      void a.play().catch(() => setPlaying(false));
    } else a.pause();
  }

  function nextSpeed() {
    const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(s);
    if (audio.current) audio.current.playbackRate = s;
  }

  const busy = load && !url && !fetched.failed;
  return (
    <div className="flex min-w-[15rem] max-w-full items-center gap-2 py-1">
      <button
        type="button"
        onClick={toggle}
        disabled={fetched.failed}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
        className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors", mine ? "bg-primary text-primary-foreground" : "bg-primary/15 text-primary")}
      >
        {busy ? <LuLoaderCircle className="size-5 animate-spin" aria-hidden /> : playing ? <LuPause className="size-5" aria-hidden /> : <LuPlay className="ml-0.5 size-5" aria-hidden />}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={total}
          step={0.1}
          value={Math.min(at, total)}
          aria-label="Position in the voice note"
          disabled={!url}
          onChange={(e) => {
            const v = Number(e.target.value);
            setAt(v);
            if (audio.current) audio.current.currentTime = v;
          }}
          className="h-6 w-full cursor-pointer accent-primary"
        />
        <p className="font-mono text-[11px] tabular-nums text-muted-foreground">{fetched.failed ? "Could not load" : playing || at > 0 ? clock(at) : clock(durationSec)}</p>
      </div>
      <button type="button" onClick={nextSpeed} aria-label={`Playback speed ${speed}x`} className="inline-flex h-8 min-w-11 shrink-0 items-center justify-center rounded-full bg-foreground/10 px-2 font-mono text-xs font-semibold text-foreground">
        {speed}x
      </button>
      {url ? (
        <audio
          ref={audio}
          src={url}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setAt(0);
          }}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          className="hidden"
        />
      ) : null}
    </div>
  );
}

/** A photo shows in the chat; tapping it opens HQ's viewer. */
export function ChatPhoto({ href, fileName }: { href: string; fileName: string }) {
  const { url, failed } = useBlobUrl(href);
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="block overflow-hidden rounded-lg bg-foreground/5" aria-label={`Open ${fileName}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- a private file held in memory, not a page image
          <img src={url} alt={fileName} className="max-h-72 w-full max-w-[18rem] object-cover" />
        ) : (
          <span className="flex h-40 w-56 items-center justify-center text-xs text-muted-foreground">{failed ? "Could not load the photo" : <LuLoaderCircle className="size-5 animate-spin" aria-hidden />}</span>
        )}
      </button>
      {open ? <DocumentViewer href={href} title={fileName} fileName={fileName} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A document: opens in HQ's viewer when HQ can read it, and downloads either way. */
export function ChatFile({ href, fileName, fileSize, mine }: { href: string; fileName: string; fileSize: number | null; mine: boolean }) {
  const [open, setOpen] = React.useState(false);
  const readable = Boolean(viewerKind(fileName));
  return (
    <div className={cn("flex min-h-12 items-center gap-2 rounded-lg px-2.5 py-2", mine ? "bg-primary/10" : "bg-foreground/5")}>
      <LuFileText className="size-6 shrink-0 text-primary" aria-hidden />
      <button type="button" onClick={() => (readable ? setOpen(true) : window.location.assign(href))} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium text-foreground">{fileName}</span>
        <span className="block text-[11px] text-muted-foreground">{fileSize ? humanSize(fileSize) : ""}{readable ? " · Tap to open" : ""}</span>
      </button>
      <a href={href} className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground" aria-label={`Download ${fileName}`} title="Download">
        <LuDownload className="size-4" aria-hidden />
      </a>
      {open ? <DocumentViewer href={href} title={fileName} fileName={fileName} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
