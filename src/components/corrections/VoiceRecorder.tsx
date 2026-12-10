"use client";

import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { LuMic, LuRotateCcw, LuSquare } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { CORRECTION_TEXT, MAX_VOICE_SECONDS, clock, pickRecorderFormat } from "@/lib/corrections/rules";

export interface RecordedNote {
  file: File;
  durationSec: number;
}

/**
 * Tap once to start, tap again to stop (founder, 10 Dec 2026: never press-and-hold).
 * After stopping, the client listens back and either adds the note or records again.
 * Stops on its own at MAX_VOICE_SECONDS. Chrome/Android record WebM, iPhone records
 * MP4 (.m4a), Firefox Ogg (rules.ts pickRecorderFormat).
 */
export function VoiceRecorder({ onKeep, disabled }: { onKeep: (note: RecordedNote) => Promise<void> | void; disabled?: boolean }) {
  const reduce = useReducedMotion();
  const [state, setState] = React.useState<"idle" | "recording" | "recorded" | "saving">("idle");
  const [seconds, setSeconds] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<RecordedNote | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const recorder = React.useRef<MediaRecorder | null>(null);
  const stream = React.useRef<MediaStream | null>(null);
  const chunks = React.useRef<Blob[]>([]);
  const started = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTracks = React.useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  React.useEffect(() => () => {
    stopTracks();
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, [stopTracks]);
  React.useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function start() {
    setError(null);
    const format =
      typeof window !== "undefined" && "MediaRecorder" in window
        ? pickRecorderFormat((m) => MediaRecorder.isTypeSupported(m))
        : null;
    if (!format || !navigator.mediaDevices?.getUserMedia) {
      setError(CORRECTION_TEXT.cannotRecord);
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError(CORRECTION_TEXT.noMic);
      return;
    }
    chunks.current = [];
    const rec = new MediaRecorder(stream.current, { mimeType: format.mimeType, audioBitsPerSecond: 32_000 });
    recorder.current = rec;
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      const duration = Math.round((Date.now() - started.current) / 1000);
      stopTracks();
      const type = format.mimeType.split(";")[0];
      const blob = new Blob(chunks.current, { type });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      const file = new File([blob], `Voice note ${stamp}.${format.ext}`, { type });
      setNote({ file, durationSec: duration });
      setPreviewUrl(URL.createObjectURL(blob));
      setState("recorded");
    };
    started.current = Date.now();
    setSeconds(0);
    rec.start(1000);
    setState("recording");
    timer.current = setInterval(() => {
      const s = (Date.now() - started.current) / 1000;
      setSeconds(s);
      if (s >= MAX_VOICE_SECONDS) stop();
    }, 250);
  }

  function stop() {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }

  function discard() {
    setNote(null);
    setPreviewUrl(null);
    setSeconds(0);
    setState("idle");
  }

  async function keep() {
    if (!note) return;
    setState("saving");
    try {
      await onKeep(note);
      discard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setState("recorded");
    }
  }

  const recording = state === "recording";

  return (
    <div className="space-y-3">
      {state === "idle" || recording ? (
        <div className="flex items-center gap-4">
          <motion.button
            type="button"
            onClick={recording ? stop : start}
            disabled={disabled}
            aria-pressed={recording}
            aria-label={recording ? "Stop recording" : CORRECTION_TEXT.record}
            whileTap={reduce ? undefined : { scale: 0.94 }}
            animate={recording && !reduce ? { scale: [1, 1.06, 1] } : { scale: 1 }}
            transition={recording ? { duration: 1.2, repeat: Infinity, ease: "easeInOut" } : { type: "spring", stiffness: 400, damping: 25 }}
            className={
              "flex size-16 shrink-0 items-center justify-center rounded-full text-white shadow-soft transition-colors disabled:opacity-50 " +
              (recording ? "bg-danger" : "bg-primary hover:bg-primary/90")
            }
          >
            {recording ? <LuSquare className="size-6" aria-hidden /> : <LuMic className="size-7" aria-hidden />}
          </motion.button>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{recording ? CORRECTION_TEXT.recording : CORRECTION_TEXT.record}</p>
            {recording ? (
              <p className="font-mono text-lg tabular-nums text-foreground" aria-live="off">
                {clock(seconds)} <span className="text-sm text-muted-foreground">/ {clock(MAX_VOICE_SECONDS)}</span>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{CORRECTION_TEXT.recordHint}</p>
            )}
          </div>
        </div>
      ) : null}

      {(state === "recorded" || state === "saving") && note && previewUrl ? (
        <div className="space-y-3">
          <audio controls src={previewUrl} className="w-full" preload="metadata" />
          <p className="font-mono text-xs text-muted-foreground">{clock(note.durationSec)}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" className="min-h-12" onClick={keep} disabled={state === "saving"}>
              {state === "saving" ? "Adding…" : CORRECTION_TEXT.keep}
            </Button>
            <Button type="button" variant="outline" className="min-h-12" onClick={discard} disabled={state === "saving"}>
              <LuRotateCcw className="size-4" aria-hidden />
              {CORRECTION_TEXT.again}
            </Button>
          </div>
        </div>
      ) : null}

      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
