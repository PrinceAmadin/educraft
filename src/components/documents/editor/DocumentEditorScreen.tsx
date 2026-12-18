"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuArrowLeft, LuCircleAlert, LuCircleCheck, LuCloudUpload, LuInfo, LuLoaderCircle, LuRedo2, LuSave, LuSend, LuSmartphone, LuUndo2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm";
import { EDIT_TEXT } from "@/lib/documents/edit-rules";
import { RANGE_EDIT_TEXT } from "@/lib/documents/range-edit";
import { viewerKind } from "@/lib/documents/viewer-kinds";
import { clearLocalCopy, localCopyKey, readLocalCopy, writeLocalCopy, type LocalCopy } from "@/lib/documents/local-copy";
import { fetchFile, FileRefused } from "@/lib/files/fetch-file";
import { uploadPrivateFile } from "@/lib/files/upload-client";
import { formatDateTime } from "@/lib/utils";
import type { EditorHandle } from "./types";

const WordEditorPane = dynamic(() => import("./WordEditorPane"), { ssr: false });
const SlidesEditorPane = dynamic(() => import("./SlidesEditorPane"), { ssr: false });

/**
 * What is being edited (founder, 18 Dec 2026):
 *   document: one version of a chapter or document (server drafts as well as the copy on this device);
 *   hq:       HQ's own draft (paper, ENT report, deck), built on demand; saving files it as the next version;
 *   range:    Chapters from..to as one Word file; saving stores each changed chapter as its new version.
 * HQ drafts and ranges have no server draft: "Save draft" keeps the copy on this device.
 */
export type EditorMode =
  | { kind: "document" }
  | { kind: "hq"; openHref: string }
  | { kind: "range"; openHref: string; saveHref: string; from: number; to: number; bases: Record<string, string | null> };

export interface DocumentEditorScreenProps {
  mode?: EditorMode;
  side: "ADMIN" | "WORKER";
  userId: string;
  /** The caller's project API, e.g. /api/worker/projects/EC-00008. */
  api: string;
  backHref: string;
  fileId: string;
  fileName: string;
  title: string;
  deliverableId: string;
  latest: { id: string; version: number } | null;
  draft: { fileName: string; updatedAt: string; baseVersionId: string; stale: boolean } | null;
  refusal: string | null;
}

type Source = { bytes: Uint8Array; from: "version" | "draft" | "local"; baseVersionId: string };
type Status = { tone: "info" | "ok" | "error"; text: string } | null;

const AUTOSAVE_MS = 15_000;

/** Editing a chapter or document inside HQ. Nothing reaches anyone until "Save as new version" / "Send". */
export function DocumentEditorScreen(p: DocumentEditorScreenProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const mode: EditorMode = p.mode ?? { kind: "document" };
  const kind = viewerKind(p.fileName);
  const key = localCopyKey(p.userId, mode.kind === "range" ? `range:${p.api}:${mode.from}-${mode.to}` : mode.kind === "hq" ? `hq:${p.deliverableId}` : p.deliverableId);
  const deviceOnly = mode.kind !== "document";
  const pane = React.useRef<EditorHandle | null>(null);
  const [local, setLocal] = React.useState<LocalCopy | null | undefined>(undefined);
  const [source, setSource] = React.useState<Source | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [readOnly, setReadOnly] = React.useState<string | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState<"draft" | "version" | null>(null);
  const [status, setStatus] = React.useState<Status>(null);
  const [asking, setAsking] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [done, setDone] = React.useState<string | null>(null);
  const [narrow, setNarrow] = React.useState(false);
  const [history, setHistory] = React.useState({ canUndo: false, canRedo: false });
  const dirtyRef = React.useRef(false);
  dirtyRef.current = dirty;
  const latestId = p.latest?.id ?? "";

  React.useEffect(() => setNarrow(window.innerWidth < 768), []);
  React.useEffect(() => void readLocalCopy(key).then(setLocal), [key]);

  const open = React.useCallback(
    async (from: Source["from"]) => {
      setLoading(true);
      setFailed(null);
      try {
        if (from === "local" && local) return setSource({ bytes: local.bytes, from, baseVersionId: local.baseVersionId });
        const href = mode.kind !== "document" ? mode.openHref : from === "draft" ? `${p.api}/files/${p.fileId}/draft?file=1` : `${p.api}/files/${p.fileId}`;
        const file = await fetchFile(href, undefined, p.fileName);
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        setSource({ bytes, from, baseVersionId: from === "draft" && p.draft ? p.draft.baseVersionId : latestId });
      } catch (error) {
        setFailed(error instanceof FileRefused ? error.message : "The document could not be opened. Try again.");
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [local, p.api, p.fileId, p.fileName, p.draft, latestId, mode.kind === "document" ? "" : mode.openHref],
  );

  // Nothing to choose between: open the current version at once.
  const newerLocal = local && (!p.draft || local.savedAt > Date.parse(p.draft.updatedAt)) ? local : null;
  const choosing = !source && !p.refusal && local !== undefined && (Boolean(p.draft) || Boolean(newerLocal));
  React.useEffect(() => {
    if (!source && !p.refusal && local !== undefined && !p.draft && !newerLocal && !loading && !failed) void open("version");
  }, [source, p.refusal, local, p.draft, newerLocal, loading, failed, open]);

  // The safety copy in this browser, every few seconds while there are changes.
  React.useEffect(() => {
    if (!source || readOnly) return;
    const timer = window.setInterval(async () => {
      if (!dirtyRef.current) return;
      const bytes = await pane.current?.save().catch(() => null);
      if (bytes) await writeLocalCopy(key, { bytes, savedAt: Date.now(), baseVersionId: source.baseVersionId });
    }, AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [source, readOnly, key]);

  React.useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Undo and Redo on HQ's own bar, the same for Word and PowerPoint (the slides editor has no buttons of its own).
  React.useEffect(() => {
    if (!source) return;
    const timer = window.setInterval(() => {
      const h = pane.current?.history();
      if (h) setHistory((old) => (old.canUndo === h.canUndo && old.canRedo === h.canRedo ? old : h));
    }, 300);
    return () => window.clearInterval(timer);
  }, [source]);
  const undo = React.useCallback(() => pane.current?.undo(), []);
  const redo = React.useCallback(() => pane.current?.redo(), []);

  async function upload(): Promise<{ pathname: string; ticket: string; fileName: string }> {
    const bytes = await pane.current?.save();
    if (!bytes) throw new Error("The document could not be saved from the editor. Download it from the menu and upload it instead.");
    const file = new File([bytes.slice()], p.fileName, { type: "application/octet-stream" });
    return uploadPrivateFile(file, { endpoint: `${p.api}/upload`, purpose: "deliverable", targetId: p.deliverableId });
  }

  async function keepOnDevice(quiet = false): Promise<boolean> {
    if (!source) return false;
    const bytes = await pane.current?.save().catch(() => null);
    if (!bytes) {
      setStatus({ tone: "error", text: "The document could not be saved from the editor. Try again." });
      return false;
    }
    await writeLocalCopy(key, { bytes, savedAt: Date.now(), baseVersionId: source.baseVersionId });
    setDirty(false);
    if (!quiet) setStatus({ tone: "ok", text: `Kept on this device ${formatDateTime(new Date())}. Open it again here to carry on.` });
    return true;
  }

  async function saveDraft(quiet = false): Promise<boolean> {
    if (!source) return false;
    if (deviceOnly) return keepOnDevice(quiet);
    setBusy("draft");
    if (!quiet) setStatus({ tone: "info", text: "Saving your draft" });
    try {
      const ref = await upload();
      const res = await fetch(`${p.api}/files/${p.fileId}/draft`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ upload: ref, baseVersionId: source.baseVersionId }) });
      const data = (await res.json().catch(() => null)) as { error?: string; updatedAt?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "The draft was not saved. Try again.");
      setDirty(false);
      await clearLocalCopy(key);
      if (!quiet) setStatus({ tone: "ok", text: `Draft saved ${data?.updatedAt ? formatDateTime(data.updatedAt) : ""}. Only you can see it.` });
      return true;
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "The draft was not saved. Try again." });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveVersion() {
    if (!source) return;
    setAsking(false);
    setBusy("version");
    setStatus({ tone: "info", text: p.side === "ADMIN" ? "Saving the new version" : "Sending your version" });
    try {
      const ref = await upload();
      const url = mode.kind === "range" ? mode.saveHref : p.side === "ADMIN" ? `${p.api}/deliverables/${p.deliverableId}/upload` : `${p.api}/deliverables/${p.deliverableId}/submit`;
      const body =
        mode.kind === "range"
          ? { from: mode.from, to: mode.to, upload: ref, bases: mode.bases, note: note.trim() || null }
          : { upload: ref, note: note.trim() || "Edited in HQ", ...(source.baseVersionId ? { basedOnVersionId: source.baseVersionId } : {}), ...(p.side === "ADMIN" ? { release: false } : {}) };
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as { error?: string; code?: string; message?: string; movedToQa?: boolean } | null;
      if (!res.ok) {
        // Someone saved a newer version: nothing of this person's is lost, it becomes their draft.
        if (data?.code === "NEWER_VERSION") await saveDraft(true);
        else if (deviceOnly) await keepOnDevice(true);
        throw new Error(data?.error ?? "The version was not saved. Try again.");
      }
      setDirty(false);
      await clearLocalCopy(key);
      setDone(
        (mode.kind === "range" ? `${data?.message ?? ""} ${p.side === "ADMIN" ? "Each is checked as any upload is, and nothing reaches the client until it is released." : "Each is checked and reviewed as any upload is."}`.trim() : null) ??
        data?.message ??
          (data?.movedToQa
            ? "Saved as a new version and sent to the QA review."
            : p.side === "ADMIN"
              ? "Saved as a new version. It is on the project's Documents tab, where it is checked and released as any upload is."
              : "Sent as your new version. The office has been told, and it is checked as any upload is."),
      );
      router.refresh();
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "The version was not saved. Try again." });
    } finally {
      setBusy(null);
    }
  }

  const onDirty = React.useCallback(() => setDirty(true), []);
  const onReadOnly = React.useCallback((reason: string) => setReadOnly(reason), []);
  const onFail = React.useCallback(() => setFailed("HQ could not open this file for editing. Download it and edit it in Word."), []);

  const Pane = kind === "slides" ? SlidesEditorPane : WordEditorPane;
  const versionLabel =
    mode.kind === "range" ? (p.side === "ADMIN" ? "Save changed chapters" : "Send changed chapters") : p.side === "ADMIN" ? "Save as new version" : "Send for review";

  return (
    <div className="fixed inset-0 z-modal flex flex-col bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <header className="flex shrink-0 flex-wrap items-center gap-2 bg-card px-3 py-2 shadow-soft">
        <Link
          href={p.backHref}
          onClick={async (e) => {
            if (!dirty) return;
            e.preventDefault();
            const leave = await confirm({ title: "Leave without saving?", description: "Your changes since the last save will be lost. A copy stays on this device until you open this document again.", confirmLabel: "Leave", cancelLabel: "Keep editing", tone: "danger" });
            if (leave) router.push(p.backHref);
          }}
          aria-label="Back to the project"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LuArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">Editing {p.title}</p>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {done ? "Saved" : status?.text ?? (dirty ? "Changes not saved yet. A copy is kept on this device." : source ? (source.from === "draft" ? "Your draft" : source.from === "local" ? "Recovered from this device" : mode.kind === "range" ? "Each chapter's newest file" : mode.kind === "hq" ? "HQ's draft" : `From version ${p.latest?.version ?? 1}`) : "\u00a0")}
          </p>
        </div>
        {source && !readOnly && !done ? (
          <div className="flex shrink-0 gap-1" role="group" aria-label="Undo and redo">
            <button type="button" onClick={undo} disabled={!history.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)" className="inline-flex size-11 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40">
              <LuUndo2 className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={redo} disabled={!history.canRedo} aria-label="Redo" title="Redo (Ctrl+Y)" className="inline-flex size-11 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40">
              <LuRedo2 className="size-5" aria-hidden />
            </button>
          </div>
        ) : null}
        {source && !readOnly && !done ? (
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" className="h-11" disabled={busy !== null} onClick={() => void saveDraft()}>
              {busy === "draft" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSave className="size-4" aria-hidden />}
              <span className="hidden sm:inline">{deviceOnly ? "Keep on this device" : "Save draft"}</span>
              <span className="sm:hidden">{deviceOnly ? "Keep" : "Draft"}</span>
            </Button>
            <Button type="button" className="h-11" disabled={busy !== null} onClick={() => setAsking(true)}>
              {busy === "version" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : p.side === "ADMIN" ? <LuCloudUpload className="size-4" aria-hidden /> : <LuSend className="size-4" aria-hidden />}
              <span className="hidden sm:inline">{versionLabel}</span>
              <span className="sm:hidden">{p.side === "ADMIN" ? "Save" : "Send"}</span>
            </Button>
          </div>
        ) : null}
      </header>

      {status?.tone === "error" ? <Notice tone="error">{status.text}</Notice> : null}
      {narrow && source && !readOnly && !done ? <Notice tone="info" icon={<LuSmartphone className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />}>{EDIT_TEXT.phone}</Notice> : null}
      {readOnly ? <Notice tone="warn">{readOnly}</Notice> : null}
      {mode.kind === "range" && source && !done ? <Notice tone="info" icon={<LuInfo className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />}>{RANGE_EDIT_TEXT.frontNotKept}</Notice> : null}
      {p.draft?.stale && source?.from === "draft" ? <Notice tone="warn">A newer version was saved after this draft was started. You can keep it as a draft, but it can&apos;t be saved as a new version.</Notice> : null}

      <div className="relative min-h-0 flex-1 overflow-hidden" data-editor-body>
        {p.refusal ? (
          <Centre>
            <LuCircleAlert className="size-8 text-gold" aria-hidden />
            <p className="max-w-md text-sm text-foreground">{p.refusal}</p>
            <Link href={p.backHref} className="text-sm font-medium text-primary hover:underline">Back to the project</Link>
          </Centre>
        ) : done ? (
          <Centre>
            <LuCircleCheck className="size-8 text-success" aria-hidden />
            <p className="max-w-md text-sm text-foreground">{done}</p>
            <Link href={p.backHref} className="text-sm font-medium text-primary hover:underline">Back to the project</Link>
          </Centre>
        ) : failed ? (
          <Centre>
            <LuCircleAlert className="size-8 text-gold" aria-hidden />
            <p className="max-w-md text-sm text-foreground">{failed}</p>
            <Link href={p.backHref} className="text-sm font-medium text-primary hover:underline">Back to the project</Link>
          </Centre>
        ) : choosing ? (
          <Centre>
            <p className="max-w-md text-base font-semibold text-foreground">Where do you want to start?</p>
            <div className="flex w-full max-w-sm flex-col gap-2">
              {newerLocal ? (
                <Button type="button" className="h-12" onClick={() => void open("local")}>
                  Recover the changes kept on this device ({formatDateTime(new Date(newerLocal.savedAt))})
                </Button>
              ) : null}
              {p.draft ? (
                <Button type="button" variant={newerLocal ? "outline" : "default"} className="h-12" onClick={() => void open("draft")}>
                  Continue your draft ({formatDateTime(p.draft.updatedAt)})
                </Button>
              ) : null}
              <Button type="button" variant="outline" className="h-12" onClick={() => void open("version")}>
                {mode.kind === "range" ? "Start from each chapter's newest file" : mode.kind === "hq" ? "Start from HQ's draft" : `Start from version ${p.latest?.version ?? 1}`}
              </Button>
            </div>
            <p className="max-w-sm text-xs text-muted-foreground">{deviceOnly ? "Starting again replaces the copy on this device when you next keep or save." : "Starting from the version leaves your draft as it is until you save again."}</p>
          </Centre>
        ) : loading || !source ? (
          <Centre>
            <LuLoaderCircle className="size-6 animate-spin text-primary" aria-hidden />
            <p className="text-sm text-muted-foreground">Opening the document</p>
          </Centre>
        ) : (
          <div className="absolute inset-0">
            <Pane handle={pane} title={p.fileName} onSaveRequest={() => void saveDraft()} bytes={source.bytes} readOnly={Boolean(readOnly)} onDirty={onDirty} onReadOnly={onReadOnly} onFail={onFail} />
          </div>
        )}
      </div>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{versionLabel}</DialogTitle>
            <DialogDescription className="leading-relaxed">
              {mode.kind === "range"
                ? `Each chapter you changed becomes its new version, ${p.side === "ADMIN" ? "checked as any upload is, and nothing reaches the client until it is released" : "checked and reviewed as any upload is"}. Chapters you did not change stay as they are. Earlier versions stay.`
                : p.side === "ADMIN"
                ? `This becomes version ${(p.latest?.version ?? 0) + 1} of ${p.title}. It is checked as any upload is, and nothing reaches the client until it is released. Earlier versions stay.`
                : `This becomes your new version of ${p.title}, checked and reviewed as any upload is. Earlier versions stay.`}
            </DialogDescription>
          </DialogHeader>
          <label className="space-y-1.5">
            <span className="meta-label">What you changed (optional)</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} placeholder="For example: corrected the table numbers in 4.2" />
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="h-11" onClick={() => setAsking(false)}>
              Keep editing
            </Button>
            <Button type="button" className="h-11" onClick={() => void saveVersion()}>
              {versionLabel}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Centre({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">{children}</div>;
}

function Notice({ tone, icon, children }: { tone: "info" | "warn" | "error"; icon?: React.ReactNode; children: React.ReactNode }) {
  const style = tone === "error" ? "bg-danger/10" : tone === "warn" ? "bg-gold/10" : "bg-primary/5";
  return (
    <p className={`flex shrink-0 items-start gap-2 px-3 py-2 text-[13px] text-foreground ${style}`} role={tone === "error" ? "alert" : undefined}>
      {icon ?? <LuCircleAlert className={`mt-0.5 size-4 shrink-0 ${tone === "error" ? "text-danger" : "text-gold"}`} aria-hidden />}
      {children}
    </p>
  );
}
