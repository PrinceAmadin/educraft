"use client";

import * as React from "react";
import { LuLoaderCircle, LuMic, LuPause, LuSend, LuTrash2 } from "react-icons/lu";
import { VoiceNotePlayer } from "@/components/chat/media";
import { clock } from "@/lib/chat/rules";
import { MAX_VOICE_SECONDS, pickRecorderFormat } from "@/lib/corrections/rules";

export interface RecordedVoice {
  file: File;
  durationSec: number;
}

type State = "starting" | "recording" | "paused" | "sending";

const TEXT = {
  noRecorder: "This browser can't record voice notes. Type your message instead, or try Chrome.",
  noMic: "HQ needs your microphone. Allow it in your browser's settings, then try again.",
  tooLong: `Voice notes stop at ${MAX_VOICE_SECONDS / 60} minutes.`,
} as const;

/**
 * WhatsApp's voice note, by taps (founder, 10 Dec 2026: never press-and-hold): it starts recording at once;
 * pause and continue as often as you like (the time leaves out the pauses); while paused, listen to what
 * you have so far; the bin throws it away; send sends it. Stops on its own at the limit.
 */
export function VoiceNoteRecorder({ onSend, onCancel }: { onSend: (v: RecordedVoice) => Promise<void>; onCancel: () => void }) {
  const [state, setState] = React.useState<State>("starting");
  const [seconds, setSeconds] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<string | null>(null);
  const canPause = React.useRef(true);
  const rec = React.useRef<MediaRecorder | null>(null);
  const stream = React.useRef<MediaStream | null>(null);
  const chunks = React.useRef<Blob[]>([]);
  const format = React.useRef<{ mimeType: string; ext: string } | null>(null);
  const clockRef = React.useRef({ total: 0, since: 0 });
  const tick = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const levels = React.useRef<number[]>([]);
  const frame = React.useRef<number | null>(null);
  const audioCtx = React.useRef<AudioContext | null>(null);
  const finishing = React.useRef<((b: Blob) => void) | null>(null);

  const elapsed = () => clockRef.current.total + (clockRef.current.since ? (Date.now() - clockRef.current.since) / 1000 : 0);

  const release = React.useCallback(() => {
    if (tick.current) clearInterval(tick.current);
    if (frame.current) cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    void audioCtx.current?.close().catch(() => undefined);
    stream.current = null;
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const f = typeof window !== "undefined" && "MediaRecorder" in window ? pickRecorderFormat((m) => MediaRecorder.isTypeSupported(m)) : null;
      if (!f || !navigator.mediaDevices?.getUserMedia) return setError(TEXT.noRecorder);
      try {
        stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        return setError(TEXT.noMic);
      }
      if (cancelled) return release();
      format.current = f;
      const r = new MediaRecorder(stream.current, { mimeType: f.mimeType, audioBitsPerSecond: 32_000 });
      canPause.current = typeof r.pause === "function";
      r.ondataavailable = (e) => e.data.size > 0 && chunks.current.push(e.data);
      r.onstop = () => finishing.current?.(new Blob(chunks.current, { type: f.mimeType.split(";")[0] }));
      rec.current = r;
      r.start(500);
      clockRef.current = { total: 0, since: Date.now() };
      setState("recording");
      tick.current = setInterval(() => {
        const s = elapsed();
        setSeconds(s);
        if (s >= MAX_VOICE_SECONDS && rec.current?.state === "recording") {
          setError(TEXT.tooLong);
          pause();
        }
      }, 200);
      // The live level bars.
      try {
        audioCtx.current = new AudioContext();
        const analyser = audioCtx.current.createAnalyser();
        analyser.fftSize = 256;
        audioCtx.current.createMediaStreamSource(stream.current).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const draw = () => {
          frame.current = requestAnimationFrame(draw);
          const c = canvas.current;
          if (!c) return;
          if (rec.current?.state === "recording") {
            analyser.getByteTimeDomainData(data);
            let peak = 0;
            for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
            levels.current = [...levels.current.slice(-59), Math.min(1, peak / 64)];
          }
          const ctx = c.getContext("2d");
          if (!ctx) return;
          const w = c.width;
          const h = c.height;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = getComputedStyle(c).color;
          const bars = levels.current;
          const step = w / 60;
          bars.forEach((l, i) => {
            const bh = Math.max(2, l * h);
            ctx.fillRect(w - (bars.length - i) * step, (h - bh) / 2, Math.max(1.5, step - 1.5), bh);
          });
        };
        draw();
      } catch {
        /* no level bars: recording still works */
      }
    })();
    return () => {
      cancelled = true;
      if (rec.current && rec.current.state !== "inactive") {
        finishing.current = null;
        rec.current.stop();
      }
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- starts once when the recorder opens
  }, []);

  React.useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function pause() {
    const r = rec.current;
    if (!r || r.state !== "recording") return;
    clockRef.current = { total: elapsed(), since: 0 };
    r.requestData();
    r.pause();
    setState("paused");
    // What has been recorded so far, to listen to before going on.
    setTimeout(() => setPreview(URL.createObjectURL(new Blob(chunks.current, { type: format.current?.mimeType.split(";")[0] }))), 150);
  }

  function resume() {
    const r = rec.current;
    if (!r || r.state !== "paused" || elapsed() >= MAX_VOICE_SECONDS) return;
    setPreview(null);
    clockRef.current.since = Date.now();
    r.resume();
    setState("recording");
  }

  async function send() {
    const r = rec.current;
    if (!r || !format.current) return;
    const duration = Math.max(1, Math.round(elapsed()));
    clockRef.current = { total: duration, since: 0 };
    setState("sending");
    const blob = await new Promise<Blob>((resolve) => {
      finishing.current = resolve;
      if (r.state !== "inactive") r.stop();
      else resolve(new Blob(chunks.current, { type: format.current!.mimeType.split(";")[0] }));
    });
    release();
    const type = format.current.mimeType.split(";")[0];
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    try {
      await onSend({ file: new File([blob], `Voice note ${stamp}.${format.current.ext}`, { type }), durationSec: duration });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The voice note did not send. Try again.");
      setState("paused");
    }
  }

  function discard() {
    finishing.current = null;
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
    release();
    onCancel();
  }

  if (error && state === "starting") {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-card p-2 shadow-soft">
        <p role="alert" className="flex-1 px-2 text-sm text-danger">{error}</p>
        <button type="button" onClick={onCancel} className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-primary">OK</button>
      </div>
    );
  }

  const recording = state === "recording";
  return (
    <div className="space-y-2 rounded-2xl bg-card p-2 shadow-soft" aria-live="polite">
      {state === "paused" && preview ? <VoiceNotePlayer src={preview} durationSec={seconds} mine={false} /> : null}
      <div className="flex items-center gap-2">
        <button type="button" onClick={discard} disabled={state === "sending"} aria-label="Delete the voice note" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger">
          <LuTrash2 className="size-5" aria-hidden />
        </button>
        <span className={recording ? "size-2.5 shrink-0 animate-pulse rounded-full bg-danger" : "size-2.5 shrink-0 rounded-full bg-muted-foreground/40"} aria-hidden />
        <span className="w-12 shrink-0 font-mono text-sm tabular-nums text-foreground">{clock(seconds)}</span>
        <canvas ref={canvas} width={240} height={32} className="h-8 min-w-0 flex-1 text-primary" aria-hidden />
        {canPause.current ? (
          <button
            type="button"
            onClick={recording ? pause : resume}
            disabled={state === "starting" || state === "sending"}
            aria-label={recording ? "Pause recording" : "Continue recording"}
            className="inline-flex size-12 shrink-0 items-center justify-center rounded-full text-danger transition-colors hover:bg-danger/10"
          >
            {recording ? <LuPause className="size-5" aria-hidden /> : <LuMic className="size-5" aria-hidden />}
          </button>
        ) : null}
        <button type="button" onClick={send} disabled={state === "starting" || state === "sending"} aria-label="Send the voice note" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50">
          {state === "sending" ? <LuLoaderCircle className="size-5 animate-spin" aria-hidden /> : <LuSend className="size-5" aria-hidden />}
        </button>
      </div>
      {error ? <p role="alert" className="px-2 text-xs text-danger">{error}</p> : <p className="px-2 text-xs text-muted-foreground">{recording ? "Recording. Pause to listen back, or send." : state === "paused" ? "Paused. Listen back, continue, or send." : ""}</p>}
    </div>
  );
}
