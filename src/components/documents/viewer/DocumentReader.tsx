"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { LuCircleAlert, LuDownload, LuLoaderCircle, LuMinus, LuPlus, LuSearch } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { noReaderText, viewerKind } from "@/lib/documents/viewer-kinds";
import { fetchFile, FileRefused, saveFile, type FetchedFile } from "@/lib/files/fetch-file";
import { cn } from "@/lib/utils";
import type { ReaderControls, ReaderProps } from "./types";

// Each reader is its own download, fetched only when a file of that kind is opened.
const WordReader = dynamic(() => import("./WordReader"), { ssr: false });
const SlidesReader = dynamic(() => import("./SlidesReader"), { ssr: false });
const PdfReader = dynamic(() => import("./PdfReader"), { ssr: false });
const SheetReader = dynamic(() => import("./SheetReader"), { ssr: false });

type State = { at: "loading" } | { at: "refused"; message: string } | { at: "failed"; file: FetchedFile } | { at: "open"; file: FetchedFile; bytes: Uint8Array };

/**
 * A document shown inside HQ, from the same address Download uses, so what a person may read is exactly what
 * they may download. Fills its parent, which must have a height.
 */
export function DocumentReader({ href, title, fileName, actions, className }: { href: string; title: string; /** Used when the address does not name its file. */ fileName?: string | null; actions?: React.ReactNode; className?: string }) {
  const [state, setState] = React.useState<State>({ at: "loading" });
  const [controls, setControls] = React.useState<ReaderControls>({});
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    const stop = new AbortController();
    setState({ at: "loading" });
    setControls({});
    setNotice(null);
    fetchFile(href, stop.signal, fileName)
      .then(async (file) => {
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        if (!stop.signal.aborted) setState({ at: "open", file, bytes });
      })
      .catch((error: unknown) => {
        if (!stop.signal.aborted) setState({ at: "refused", message: error instanceof FileRefused ? error.message : "The file could not be opened. Try again in a moment." });
      });
    return () => stop.abort();
  }, [href, fileName]);

  const onFail = React.useCallback(() => setState((s) => (s.at === "open" ? { at: "failed", file: s.file } : s)), []);
  const file = state.at === "open" || state.at === "failed" ? state.file : null;

  return (
    <div className={cn("flex min-h-0 flex-col bg-background", className)}>
      <div className="flex shrink-0 items-center gap-1 bg-card px-3 py-2 shadow-soft">
        <div className="min-w-0 flex-1 pr-2">
          <p className="truncate text-sm font-semibold text-foreground">{title}</p>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">{state.at === "loading" ? "Opening" : controls.place ?? " "}</p>
        </div>
        {controls.search ? (
          <Tool label="Search" onClick={controls.search}>
            <LuSearch className="size-4" aria-hidden />
          </Tool>
        ) : null}
        {controls.zoomOut && controls.zoomIn ? (
          <>
            <Tool label="Zoom out" onClick={controls.zoomOut}>
              <LuMinus className="size-4" aria-hidden />
            </Tool>
            <button type="button" onClick={controls.fitWidth} title="Fit to width" className="hidden h-11 min-w-12 rounded-lg font-mono text-xs tabular-nums text-muted-foreground hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:block">
              <span className="sr-only">Fit to width, now </span>
              {controls.zoom}%
            </button>
            <Tool label="Zoom in" onClick={controls.zoomIn}>
              <LuPlus className="size-4" aria-hidden />
            </Tool>
          </>
        ) : null}
        {file ? (
          <Tool label="Download" onClick={() => saveFile(file)}>
            <LuDownload className="size-4" aria-hidden />
          </Tool>
        ) : null}
        {actions}
      </div>
      {notice ? (
        <p className="flex shrink-0 items-start gap-2 bg-gold/10 px-3 py-2 text-[13px] text-foreground">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
          {notice}
        </p>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {state.at === "loading" ? <Opening /> : null}
        {state.at === "refused" ? <Message text={state.message} /> : null}
        {state.at === "failed" ? <Message text="HQ could not show this file. Download it to open it on your device." file={state.file} /> : null}
        {state.at === "open" ? (
          // A box with a fixed height, as the editor screen has: without it the Word reader grew to the whole
          // document's height inside this clipped area, so there was nothing to scroll (founder, 19 Dec).
          <div className="absolute inset-0">
            <ReaderBoundary onError={onFail}>
              <Body bytes={state.bytes} name={state.file.name} blob={state.file.blob} file={state.file} onControls={setControls} onNotice={setNotice} onFail={onFail} />
            </ReaderBoundary>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Tool({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}

function Body({ blob, file, ...props }: ReaderProps & { blob: Blob; file: FetchedFile }) {
  const kind = viewerKind(props.name);
  switch (kind) {
    case "word":
      return <WordReader {...props} />;
    case "slides":
      return <SlidesReader {...props} />;
    case "pdf":
      return <PdfReader {...props} />;
    case "sheet":
      return <SheetReader {...props} />;
    case "image":
    case "audio":
      return <Media kind={kind} blob={blob} name={props.name} onFail={props.onFail} />;
    case "text":
      return <pre className="h-full overflow-auto whitespace-pre-wrap break-words bg-card p-4 font-mono text-[13px] leading-relaxed text-foreground">{new TextDecoder().decode(props.bytes)}</pre>;
    default:
      return <Message text={noReaderText(props.name)} file={file} />;
  }
}

function Media({ kind, blob, name, onFail }: { kind: "image" | "audio"; blob: Blob; name: string; onFail: () => void }) {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  if (!url) return null;
  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-zone p-4">
      {kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private file held in memory; next/image can't fetch it
        <img src={url} alt={name} onError={onFail} className="max-h-full max-w-full object-contain" />
      ) : (
        <audio src={url} controls onError={onFail} aria-label={name} className="w-full max-w-lg" />
      )}
    </div>
  );
}

function Opening() {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
      <LuLoaderCircle className="size-5 animate-spin text-primary" aria-hidden />
      Opening the document
    </div>
  );
}

function Message({ text, file }: { text: string; file?: FetchedFile }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <LuCircleAlert className="size-8 text-gold" aria-hidden />
      <p className="max-w-sm text-sm text-foreground">{text}</p>
      {file ? (
        <Button type="button" className="h-11" onClick={() => saveFile(file)}>
          <LuDownload className="size-4" aria-hidden />
          Download
        </Button>
      ) : null}
    </div>
  );
}

/** A reader that throws must never leave a blank screen. */
class ReaderBoundary extends React.Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("[viewer]", error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
