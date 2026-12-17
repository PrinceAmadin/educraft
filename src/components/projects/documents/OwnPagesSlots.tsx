"use client";

import * as React from "react";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { useRouter } from "next/navigation";
import { LuFileText, LuLoaderCircle, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { PrivateFilePicker } from "@/components/files/PrivateFilePicker";
import { humanSize, type UploadedRef } from "@/lib/files/upload-client";
import { cn, formatDate } from "@/lib/utils";

export type OwnPagesSlotKey = "front" | "back";

export interface OwnPagesFileView {
  fileId: string;
  fileName: string;
  size: number | null;
  uploadedAt: string;
}

/** Mirrors OWN_PAGES_LABELS in services/own-pages.ts (a server module). */
const SLOTS: { key: OwnPagesSlotKey; title: string; hint: string }[] = [
  { key: "front", title: "Our preliminary pages", hint: "Cover page to table of contents, in one Word file. Used in place of the pages HQ writes." },
  { key: "back", title: "Our supplementary pages", hint: "The appendices, in one Word file. Put after the references." },
];

/**
 * The founder's own preliminary and supplementary pages (own-pages.ts): one Word file each, put into the
 * complete document as they are at the next "Rebuild from approved chapters".
 */
export function OwnPagesSlots({
  projectCode,
  finalDeliverableId,
  pages,
}: {
  projectCode: string;
  finalDeliverableId: string;
  pages: Partial<Record<OwnPagesSlotKey, OwnPagesFileView>>;
}) {
  return (
    <div className="space-y-3 rounded-xl bg-zone p-4">
      <div>
        <p className="text-sm font-medium text-foreground">Our own pages</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Put into the complete document exactly as uploaded, at the next rebuild. The quality check does not judge them.</p>
      </div>
      <div className="space-y-4">
        {SLOTS.map((s) => (
          <Slot key={s.key} projectCode={projectCode} finalDeliverableId={finalDeliverableId} slot={s.key} title={s.title} hint={s.hint} file={pages[s.key] ?? null} />
        ))}
      </div>
    </div>
  );
}

function Slot({
  projectCode,
  finalDeliverableId,
  slot,
  title,
  hint,
  file,
}: {
  projectCode: string;
  finalDeliverableId: string;
  slot: OwnPagesSlotKey;
  title: string;
  hint: string;
  file: OwnPagesFileView | null;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const [picking, setPicking] = React.useState(false);
  const [upload, setUpload] = React.useState<UploadedRef | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [busy, setBusy] = React.useState<"save" | "remove" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function send(method: "POST" | "DELETE") {
    setBusy(method === "POST" ? "save" : "remove");
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${code}/report/own-pages${method === "DELETE" ? `?slot=${slot}` : ""}`, {
        method,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slot, upload }) } : {}),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      setUpload(null);
      setPicking(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {file ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <DownloadLink href={`/api/admin/projects/${code}/files/${encodeURIComponent(file.fileId)}`} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
            <LuFileText className="size-4 shrink-0" aria-hidden />
            <span className="break-all">{file.fileName}</span>
          </DownloadLink>
          <ViewLink href={`/api/admin/projects/${code}/files/${encodeURIComponent(file.fileId)}`} title={title} fileName={file.fileName} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline" />
          <span className="font-mono text-xs text-muted-foreground">
            {file.size != null ? `${humanSize(file.size)} · ` : ""}
            {formatDate(file.uploadedAt)}
          </span>
        </div>
      ) : null}
      {picking || !file ? (
        <div className="space-y-2">
          <PrivateFilePicker
            id={`own-pages-${slot}`}
            endpoint={`/api/admin/projects/${code}/upload`}
            purpose="deliverable"
            targetId={finalDeliverableId}
            value={upload}
            onChange={setUpload}
            onBusyChange={setUploading}
            accept=".docx"
            hint="Word (.docx), up to 50 MB"
            label={file ? "Choose the new file" : "Choose a file"}
          />
          {upload ? (
            <Button type="button" size="sm" className="min-h-10" disabled={uploading || busy !== null} onClick={() => void send("POST")}>
              {busy === "save" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
              {busy === "save" ? "Checking the file…" : file ? "Use this file instead" : "Use this file"}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={busy !== null} onClick={() => setPicking(true)}>
            Replace
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-10 text-danger hover:text-danger" disabled={busy !== null} onClick={() => void send("DELETE")}>
            {busy === "remove" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuTrash2 aria-hidden />}
            Remove
          </Button>
        </div>
      )}
      {error ? (
        <p className={cn("text-xs text-danger")} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
