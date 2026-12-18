"use client";

import { DownloadWithFormat } from "@/components/documents/DownloadWithFormat";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import * as React from "react";
import { LuCircleCheck, LuClipboardList, LuCopy, LuLoaderCircle, LuPaperclip, LuPencil } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { uploadPrivateFile, type UploadedRef } from "@/lib/files/upload-client";
import { CLIENT_TEXT } from "@/lib/questionnaire/copy";
import type { ClientQuestionnaireView } from "@/lib/services/questionnaire";
import { PreviewLink } from "@/components/questionnaire/PreviewLink";

/**
 * The client's questionnaire: download it for their supervisor, then tell us
 * whether the supervisor approved it or asked for changes (with the marked-up
 * copy if they have one). An online form shows its link to share. In the
 * admin's client preview nothing is actionable.
 */
export function ClientQuestionnaireCard({ projectCode, initial, preview = false }: { projectCode: string; initial: ClientQuestionnaireView; preview?: boolean }) {
  const [view, setView] = React.useState(initial);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [thanks, setThanks] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [copied, setCopied] = React.useState(false);
  const base = `/api/client/projects/${encodeURIComponent(projectCode)}`;
  const endpoint = `${base}/questionnaire`;

  async function answer(action: "approved" | "changes") {
    setBusy(action);
    setError(null);
    try {
      let ref: UploadedRef | null = null;
      if (action === "changes" && file && view.uploadTargetId) {
        ref = await uploadPrivateFile(file, { endpoint: `${base}/upload`, purpose: "data", targetId: view.uploadTargetId });
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() || undefined, file: ref ? { pathname: ref.pathname, ticket: ref.ticket, fileName: ref.fileName } : null }),
      });
      const data = (await res.json().catch(() => null)) as { questionnaire?: ClientQuestionnaireView | null; error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Something went wrong. Try again.");
      if (data?.questionnaire) setView(data.questionnaire);
      setThanks(action === "approved" ? CLIENT_TEXT.thanksApproved : CLIENT_TEXT.thanksChanges);
      setAsking(false);
      setNote("");
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const link = view.publicPath && typeof window !== "undefined" ? `${window.location.origin}${view.publicPath}` : view.publicPath;

  return (
    <section className="space-y-4 rounded-2xl bg-zone p-4 sm:p-6" aria-labelledby="client-questionnaire-heading">
      <div className="space-y-1.5">
        <p className="eyebrow flex items-center gap-2 text-primary">
          <LuClipboardList className="size-4" aria-hidden />
          {CLIENT_TEXT.title}
        </p>
        <p id="client-questionnaire-heading" className="text-sm text-foreground">
          {view.statusText}
        </p>
      </div>

      {thanks ? (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          {thanks}
        </p>
      ) : null}

      {view.canDownload && view.format === "PRINTED" ? (
        <div className="flex flex-wrap gap-2">
        <ViewLink href={`${endpoint}?docx=1`} title="Questionnaire" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-card px-4 text-sm font-semibold text-primary shadow-soft" />
        {/* What the client has was approved and sent by EduCraft: .docx or .pdf (format picker). */}
        <DownloadWithFormat href={`${endpoint}?docx=1`} fileName="questionnaire.docx" title="Questionnaire" variant="button" label={CLIENT_TEXT.download} buttonClassName="min-h-12 gap-2 bg-card px-4 font-semibold text-primary shadow-soft hover:bg-elevated" />
        </div>
      ) : null}
      {view.canDownload && view.format === "ONLINE" && view.status !== "COLLECTING" && view.status !== "CLOSED" ? (
        <div className="flex flex-wrap gap-2">
        <ViewLink href={`${endpoint}?docx=1`} title="Questionnaire" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-card px-4 text-sm font-semibold text-primary shadow-soft" />
        {/* What the client has was approved and sent by EduCraft: .docx or .pdf (format picker). */}
        <DownloadWithFormat href={`${endpoint}?docx=1`} fileName="questionnaire.docx" title="Questionnaire" variant="button" label={CLIENT_TEXT.download} buttonClassName="min-h-12 gap-2 bg-card px-4 font-semibold text-primary shadow-soft hover:bg-elevated" />
        </div>
      ) : null}

      {view.previewPath ? <PreviewLink path={view.previewPath} openLabel={CLIENT_TEXT.preview} copyLabel={CLIENT_TEXT.copyPreview} hint={CLIENT_TEXT.previewHint} /> : null}

      {link ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="break-all rounded-md bg-card px-2 py-1 text-xs">{link}</code>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await navigator.clipboard.writeText(link).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <LuCopy className="size-4" aria-hidden />
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      ) : null}

      {view.awaitingSupervisor && !preview ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="min-h-12" onClick={() => answer("approved")} disabled={busy !== null}>
              {busy === "approved" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuCircleCheck className="size-4" aria-hidden />}
              {CLIENT_TEXT.approved}
            </Button>
            <Button className="min-h-12" variant="outline" onClick={() => setAsking((a) => !a)} disabled={busy !== null}>
              <LuPencil className="size-4" aria-hidden />
              {CLIENT_TEXT.changes}
            </Button>
          </div>
          {asking ? (
            <div className="space-y-3">
              <label className="block space-y-1 text-sm">
                <span className="font-semibold text-foreground">{CLIENT_TEXT.changesNote}</span>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} rows={4} />
              </label>
              <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm text-primary">
                <LuPaperclip className="size-4" aria-hidden />
                <span>{file ? file.name : CLIENT_TEXT.changesFile}</span>
                <input type="file" className="sr-only" accept=".doc,.docx,.pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              <Button className="min-h-12" onClick={() => answer("changes")} disabled={busy !== null || (!note.trim() && !file)}>
                {busy === "changes" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                {CLIENT_TEXT.sendChanges}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}
