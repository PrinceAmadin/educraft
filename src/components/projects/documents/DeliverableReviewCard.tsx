"use client";

import { isQaCorrection, QA_CORRECTION_TEXT } from "@/lib/operations/qa-correction";
import { rebuildReport } from "@/components/operations/QaCorrectionPanel";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { FileRow } from "@/components/documents/viewer/FileRow";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LuArchive,
  LuArchiveRestore,
  LuCircleAlert,
  LuCircleCheck,
  LuFileText,
  LuHammer,
  LuLoaderCircle,
  LuLock,
  LuMessageCircle,
  LuPencil,
  LuSettings2,
  LuUpload,
} from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PrivateFilePicker } from "@/components/files/PrivateFilePicker";
import type { DeliverableView, VersionView } from "@/lib/services/deliverables";
import { LOCK_TEXT } from "@/lib/files/policy";
import { humanSize, type UploadedRef } from "@/lib/files/upload-client";
import { ACCESS_LABELS, DELIVERABLE_ACCESS } from "@/lib/validations/deliverables";
import { documentReadyMessage, greetingName, waLink } from "@/lib/whatsapp";
import { CHAPTER_REVIEW_TEXT, type ChapterReviewState } from "@/lib/chapter-review";
import { isFinishedWork } from "@/lib/deliverables";
import { qaReleaseWait } from "@/lib/operations/qa-release";
import { ReadbackSummary } from "@/components/projects/documents/ReadbackSummary";
import { fixRunningText } from "@/lib/quality/upload-fix";
import { ChapterCheckResult } from "@/components/projects/documents/ChapterCheckResult";
import { OwnPagesSlots, type OwnPagesFileView, type OwnPagesSlotKey } from "@/components/projects/documents/OwnPagesSlots";
import { cn, formatDate } from "@/lib/utils";
import { PENDING_NOTICE, isPendingAnswer, pollUntil } from "@/lib/pending-work";

export interface ClientContact {
  waNumber: string | null;
  fullName: string;
  clientId: string;
  documentsUrl: string;
}

const STATUS: Record<DeliverableView["status"], { label: string; tone: string }> = {
  NOT_STARTED: { label: "Nothing uploaded", tone: "bg-zone text-muted-foreground" },
  IN_REVIEW: { label: "Needs review", tone: "bg-gold/10 text-gold" },
  CHANGES_REQUESTED: { label: "Returned to worker", tone: "bg-danger/10 text-danger" },
  RELEASED: { label: "Released", tone: "bg-success/10 text-success" },
};

function clientSees(d: DeliverableView): string {
  if (d.archived) return "Archived: the client doesn't see it";
  if (d.clientHidden) return "Not listed for the client (they get it as the complete document)";
  if (d.gate.state === "hidden") return "Client sees: not ready yet";
  if (d.gate.state === "open") return "Client can download it";
  return `Client sees it locked: ${LOCK_TEXT[d.gate.reason].toLowerCase()}`;
}

/** Chapter review states, as the COO's chip shows them. */
const REVIEW_TONE: Record<ChapterReviewState, string> = {
  WRITING: "bg-zone text-muted-foreground",
  DRAFT_READY: "bg-zone text-foreground",
  RETURNED: "bg-danger/10 text-danger",
  AWAITING_APPROVAL: "bg-gold/10 text-gold",
  APPROVED: "bg-success/10 text-success",
  CHANGES_REQUESTED: "bg-danger/10 text-danger",
  UPDATE_WAITING: "bg-gold/10 text-gold",
};

/**
 * One chapter or document on the admin Documents tab: review the waiting
 * upload (release it to the client or return it with a note), see what the
 * client can download, upload EduCraft's own copy, and set when the client
 * may download it.
 */
export function DeliverableReviewCard({
  projectCode,
  deliverable: d,
  projectStatus,
  isSuperAdmin,
  contact,
  chapterReview = false,
  ownPages,
  chapterSpan = null,
}: {
  projectCode: string;
  deliverable: DeliverableView;
  /** The finished work is released only after the QA review approved it. */
  projectStatus: string;
  isSuperAdmin: boolean;
  contact: ClientContact;
  /** The report is under chapter review: its complete document is built from the approved chapters. */
  chapterReview?: boolean;
  /** The complete document only: the founder's own preliminary and supplementary pages. */
  ownPages?: Partial<Record<OwnPagesSlotKey, OwnPagesFileView>>;
  /** The written chapters in one run: the complete report's "Edit chapters" opens them in the range editor. */
  chapterSpan?: { from: number; to: number } | null;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const pending = d.versions.find((v) => v.status === "SUBMITTED") ?? null;
  // HQ's editor: a complete report built from approved chapters is corrected through its chapters.
  const editable = !(d.kind === "FINAL" && d.versions.some((v) => v.builtFromApproved || v.staleChapters.length > 0));
  const editHref = (fileId: string) => `/admin/projects/${code}/edit/${fileId}`;
  const released = d.versions.filter((v) => v.releaseNo != null).sort((a, b) => (b.releaseNo ?? 0) - (a.releaseNo ?? 0));
  // Chapter gate: a chapter whose AI text is being checked (or written again after its check) says so first.
  const gateStage = d.review && d.aiText && d.aiText.stage !== "settled" && (d.review.state === "WRITING" || d.review.state === "DRAFT_READY" || d.review.state === "RETURNED") ? d.aiText.stage : null;
  const status = gateStage
    ? { label: gateStage === "checking" ? CHAPTER_REVIEW_TEXT.check.chip.RUNNING : "Being rewritten", tone: "bg-zone text-muted-foreground" }
    : d.review
      ? { label: CHAPTER_REVIEW_TEXT.state[d.review.state], tone: REVIEW_TONE[d.review.state] }
      : STATUS[d.status];
  // The finished work (the complete document, or a publication order's paper) is released only after QA.
  const isFinal = isFinishedWork(d);
  const stale = isFinal && pending ? pending.staleChapters : [];
  const qaWait = isFinal ? qaReleaseWait(projectStatus) : null;
  const releaseBlocked = qaWait != null || stale.length > 0;

  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [returning, setReturning] = React.useState(false);
  const [returnNote, setReturnNote] = React.useState("");
  const [waUrl, setWaUrl] = React.useState<string | null>(null);
  /** What happened to an upload that was not simply released, and what comes next. */
  const [told, setTold] = React.useState<string | null>(null);
  const [panel, setPanel] = React.useState<"none" | "upload" | "settings">("none");

  const readyText = contact.waNumber
    ? waLink(
        contact.waNumber,
        documentReadyMessage({
          fullName: contact.fullName,
          title: d.title,
          isFinal,
          projectCode,
          clientId: contact.clientId,
          documentsUrl: contact.documentsUrl,
        })
      )
    : null;

  async function call(label: string, url: string, init: RequestInit): Promise<Record<string, unknown> | null> {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      const data = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: string }) | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      router.refresh();
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function sendToQa() {
    const data = await call("qa", `/api/admin/projects/${code}/transition`, { method: "POST", body: JSON.stringify({ to: "SUBMITTED" }) });
    if (data) setTold("Sent to QA. Approve it there and it can go to the client.");
  }

  async function review(v: VersionView, decision: "release" | "return") {
    const data = await call(decision, `/api/admin/projects/${code}/deliverables/versions/${v.id}`, {
      method: "POST",
      body: JSON.stringify({ decision, note: decision === "return" ? returnNote : "" }),
    });
    if (!data) return;
    if (decision === "return") {
      setReturning(false);
      setReturnNote("");
    } else {
      setWaUrl(typeof data.whatsappUrl === "string" ? data.whatsappUrl : readyText);
    }
  }

  return (
    <article className={cn("space-y-4 py-6 first:pt-0", d.archived && "opacity-60")}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-[15px] font-semibold text-foreground">{d.title}</h3>
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", status.tone)}>{status.label}</span>
            {isFinal ? <span className="text-xs text-muted-foreground">Complete document</span> : null}
          </div>
          {d.review ? (
            <p className="mt-1 text-[13px] text-foreground">
              {gateStage === "checking"
                ? CHAPTER_REVIEW_TEXT.check.staffChecking(d.chapter ?? 0)
                : gateStage === "repairing"
                  ? CHAPTER_REVIEW_TEXT.check.beingRepaired(d.chapter ?? 0)
                  : gateStage === "rewriting"
                    ? CHAPTER_REVIEW_TEXT.check.beingRewritten(d.chapter ?? 0)
                    : CHAPTER_REVIEW_TEXT.staffLine[d.review.state]}
            </p>
          ) : null}
          <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
            {d.gate.state === "locked" ? <LuLock className="size-3.5" aria-hidden /> : null}
            {clientSees(d)} · {ACCESS_LABELS[d.access].toLowerCase()}
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Upload EduCraft's copy of ${d.title}`}
            aria-pressed={panel === "upload"}
            onClick={() => setPanel(panel === "upload" ? "none" : "upload")}
          >
            <LuUpload aria-hidden />
            Upload
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Settings for ${d.title}`}
            aria-pressed={panel === "settings"}
            onClick={() => setPanel(panel === "settings" ? "none" : "settings")}
          >
            <LuSettings2 aria-hidden />
            Settings
          </Button>
        </div>
      </header>

      {d.review ? (
        <ChapterReviewPanel projectCode={projectCode} deliverable={d} pending={pending} isSuperAdmin={isSuperAdmin} inQa={isQaCorrection(projectStatus)} onApproved={(url) => setWaUrl(url)} />
      ) : pending ? (
        <div className="space-y-3 rounded-2xl bg-zone p-4">
          <FileRow title={`${d.title}, upload ${pending.version}`} fileName={pending.fileName}
            href={`/api/admin/projects/${code}/files/${pending.fileId}`}
            className="flex items-center gap-3 text-sm text-foreground hover:underline"
           editHref={editable ? editHref(pending.fileId) : null}>
            <LuFileText className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{pending.fileName}</span>
              <span className="block text-xs text-muted-foreground">
                Upload {pending.version} by {pending.submittedByRole === "ADMIN" ? "EduCraft" : "the worker"} ·{" "}
                {formatDate(pending.createdAt)}
                {pending.fileSize ? ` · ${humanSize(pending.fileSize)}` : ""}
              </span>
            </span>
          </FileRow>
          {pending.workerNote ? (
            <p className="whitespace-pre-wrap text-sm text-foreground">
              <span className="meta-label mr-1.5">Note</span>
              {pending.workerNote}
            </p>
          ) : null}

          {returning ? (
            <div className="space-y-2">
              <label htmlFor={`ret-${d.id}`} className="meta-label">
                What should the worker change?
              </label>
              <Textarea
                id={`ret-${d.id}`}
                rows={3}
                value={returnNote}
                maxLength={2000}
                onChange={(e) => setReturnNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={!returnNote.trim() || busy !== null}
                  onClick={() => review(pending, "return")}
                >
                  {busy === "return" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
                  Send back to the worker
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setReturning(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy !== null || releaseBlocked}
                onClick={() => review(pending, "release")}
              >
                {busy === "release" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
                Release to the client
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => setReturning(true)}>
                Return with a note
              </Button>
              {stale.length ? (
                <span className="text-xs text-danger">{CHAPTER_REVIEW_TEXT.finalStale(stale)}</span>
              ) : null}
            </div>
          )}
          {qaWait && !returning ? (
            <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-gold">
              {qaWait.text}
              {qaWait.action ? (
                <Link href={`/admin/qa/${code}`} className="inline-flex min-h-9 items-center font-medium text-primary hover:underline">
                  {qaWait.action}
                </Link>
              ) : projectStatus === "IN_PROGRESS" || projectStatus === "REVISION_NEEDED" ? (
                <button type="button" disabled={busy !== null} onClick={() => void sendToQa()} className="inline-flex min-h-9 items-center font-medium text-primary hover:underline disabled:opacity-60">
                  {busy === "qa" ? "Sending" : "Send to QA"}
                </button>
              ) : null}
            </p>
          ) : null}
          {isFinal && pending.builtFromApproved && !stale.length ? <p className="text-xs text-success">{CHAPTER_REVIEW_TEXT.finalBuilt}</p> : null}
        </div>
      ) : null}

      {isFinal && chapterReview && !d.archived ? <RebuildFromChapters projectCode={projectCode} chapterSpan={chapterSpan} /> : null}
      {isFinal && chapterReview && !d.archived ? <OwnPagesSlots projectCode={projectCode} finalDeliverableId={d.id} pages={ownPages ?? {}} /> : null}

      {waUrl ? (
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-success/10 px-3 text-sm font-medium text-success transition-colors hover:bg-success/15"
        >
          <LuMessageCircle className="size-4" aria-hidden />
          Released. Tell {greetingName(contact.fullName)} on WhatsApp
        </a>
      ) : null}

      {told ? (
        <p className="flex items-start gap-2 text-sm text-foreground" role="status">
          <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          {told}
        </p>
      ) : null}

      {released.length > 0 ? (
        <div>
          <p className="meta-label">{d.review ? "Approved versions" : "Released to the client"}</p>
          <ul className="mt-1.5 space-y-0.5">
            {released.map((v) => (
              <li key={v.id}>
                <FileRow approved title={`${d.title}, version ${v.releaseNo}`} fileName={v.formattedFile ? `${d.title}.docx` : v.fileName}
                  href={`/api/admin/projects/${code}/files/${v.formattedFile?.id ?? v.fileId}`}
                  className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-elevated"
                 editHref={editable && !pending && v === released[0] ? editHref(v.formattedFile?.id ?? v.fileId) : null}
                 older={v !== released[0] || Boolean(pending)}>
                  <LuFileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    Version {v.releaseNo} · {v.formattedFile ? `${CHAPTER_REVIEW_TEXT.check.formattedCopy} · ` : ""}
                    {v.fileName}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatDate(v.releasedAt)}</span>
                </FileRow>
                {v.formattedFile ? (
                  <DownloadLink href={`/api/admin/projects/${code}/files/${v.fileId}`} className="ml-9 inline-flex min-h-8 items-center text-xs text-muted-foreground hover:underline">
                    {CHAPTER_REVIEW_TEXT.check.specialistFile}
                  </DownloadLink>
                ) : null}
              </li>
            ))}
          </ul>
          {!waUrl && readyText && !d.archived && !d.clientHidden && (!d.review || d.gate.state === "open") ? (
            <a
              href={readyText}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex min-h-9 items-center gap-1.5 px-2 text-[13px] font-medium text-primary hover:underline"
            >
              <LuMessageCircle className="size-4" aria-hidden />
              Send the WhatsApp message
            </a>
          ) : null}
        </div>
      ) : null}

      {!d.review && !pending && released.length === 0 && d.versions.length > 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Last upload {d.versions[0].status === "RETURNED" ? "was returned" : "was replaced"} ·{" "}
          {formatDate(d.versions[0].createdAt)}
          {d.versions[0].reviewNote ? `: ${d.versions[0].reviewNote}` : ""}
        </p>
      ) : null}

      {panel === "upload" ? (
        isFinal && chapterReview ? (
          <p className="rounded-2xl bg-zone p-4 text-sm text-muted-foreground">{CHAPTER_REVIEW_TEXT.finalByHandRefused}</p>
        ) : (
          <AdminUploadForm
            projectCode={projectCode}
            deliverableId={d.id}
            title={d.title}
            releaseBlocked={releaseBlocked}
            goesToQa={qaWait != null}
            reviewed={d.review != null}
            onReleased={(url) => setWaUrl(url ?? readyText)}
            onDone={(message) => {
              setTold(message ?? null);
              setPanel("none");
            }}
          />
        )
      ) : null}

      {panel === "settings" ? (
        <SettingsForm
          projectCode={projectCode}
          deliverable={d}
          isSuperAdmin={isSuperAdmin}
          onDone={() => setPanel("none")}
        />
      ) : null}

      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </article>
  );
}

function AdminUploadForm({
  projectCode,
  deliverableId,
  title,
  releaseBlocked,
  goesToQa,
  reviewed,
  onReleased,
  onDone,
}: {
  projectCode: string;
  deliverableId: string;
  title: string;
  releaseBlocked: boolean;
  /** Finished work QA has not approved yet: uploading it sends it to QA. */
  goesToQa: boolean;
  /** A chapter under review: a .docx, and "release" is the approval. */
  reviewed: boolean;
  onReleased: (whatsappUrl: string | null) => void;
  onDone: (message?: string | null) => void;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const [file, setFile] = React.useState<UploadedRef | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [release, setRelease] = React.useState(!releaseBlocked);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${code}/deliverables/${deliverableId}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upload: { pathname: file.pathname, ticket: file.ticket, fileName: file.fileName },
          note,
          release: release && !releaseBlocked,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; refusals?: string[]; released?: boolean; whatsappUrl?: string | null; message?: string | null } | null;
      if (!res.ok) {
        // The upload itself is kept when approving it was refused: the card shows what to fix.
        if (data?.refusals?.length) router.refresh();
        throw new Error(data?.refusals?.length ? data.refusals.join(" ") : (data?.error ?? "That didn't go through. Try again."));
      }
      if (data?.released) onReleased(data.whatsappUrl ?? null);
      router.refresh();
      onDone(data?.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl bg-zone p-4">
      <p className="text-sm font-medium text-foreground">
        Upload EduCraft&apos;s copy of {title}
        {reviewed ? <span className="ml-1 font-normal text-muted-foreground">(a Word file, .docx: it is read back into the report)</span> : null}
      </p>
      <PrivateFilePicker
        id={`admin-file-${deliverableId}`}
        endpoint={`/api/admin/projects/${code}/upload`}
        purpose="deliverable"
        targetId={deliverableId}
        value={file}
        onChange={setFile}
        onBusyChange={setUploading}
        {...(reviewed ? { accept: ".docx", hint: "Word (.docx), up to 50 MB" } : {})}
      />
      <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Note (optional, staff only)" aria-label="Note" />
      {goesToQa ? <p className="text-sm text-muted-foreground">It goes to QA next. Once QA approves it, it can go to the client.</p> : null}
      <label className={goesToQa ? "hidden" : "flex min-h-11 items-center gap-2.5 text-sm text-foreground"}>
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={release && !releaseBlocked}
          disabled={releaseBlocked}
          onChange={(e) => setRelease(e.target.checked)}
        />
        {reviewed ? "Approve it now (if it reads back cleanly)" : "Release it to the client now"}
        {releaseBlocked ? <span className="text-xs text-muted-foreground">(not yet)</span> : null}
      </label>
      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={submit} disabled={!file || uploading || busy}>
          {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
          {release && !releaseBlocked ? (reviewed ? "Upload and approve" : "Upload and release") : goesToQa ? "Upload and send to QA" : "Upload"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => onDone()} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Chapter review on the COO's card: the AI draft with its automated check (the specialist works from
 * it), the specialist's upload read back (approve it, or return it with correction notes), and
 * correction notes on an approved chapter (it stays in use until the correction is approved).
 */
function ChapterReviewPanel({
  projectCode,
  deliverable: d,
  pending,
  isSuperAdmin,
  inQa,
  onApproved,
}: {
  projectCode: string;
  deliverable: DeliverableView;
  pending: VersionView | null;
  isSuperAdmin: boolean;
  /** Phase 5: QA is reviewing the report; approving is a QA correction and the report is rebuilt. */
  inQa: boolean;
  onApproved: (whatsappUrl: string | null) => void;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const state = d.review!.state;
  const draft = d.versions.find((v) => v.aiDraft && v.status !== "SUPERSEDED") ?? d.versions.find((v) => v.aiDraft) ?? null;
  const upload = pending && !pending.aiDraft ? pending : null;
  const aiChecking = Boolean(d.aiText && d.aiText.stage !== "settled");
  // Founder, 6 Dec 2026: the AI draft itself is approved once its quality check passed; an upload is optional.
  const draftTarget =
    !upload && draft && draft.status === "SUBMITTED" && (state === "DRAFT_READY" || state === "UPDATE_WAITING") && !aiChecking ? draft : null;
  const target = upload ?? draftTarget;
  const [mode, setMode] = React.useState<"none" | "confirm" | "notes" | "override">("none");
  const [note, setNote] = React.useState("");
  const [overrideReason, setOverrideReason] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problems, setProblems] = React.useState<string[]>([]);
  const [qaNote, setQaNote] = React.useState<{ ok: boolean; text: string } | null>(null);

  const readback = target?.readback ?? null;
  const blocked = Boolean(readback && (readback.blocking.length || readback.summary?.placeholders.length));
  const canNote = state !== "WRITING" && state !== "RETURNED";
  const chapter = d.chapter ?? 0;
  // Chapter gate: an upload is approved once its check passed (the founder may approve a failed one, with a reason).
  const uploadCheck = upload ? upload.check ?? null : draftTarget ? d.aiText?.check ?? null : null;
  const uploadChecking = Boolean(target && readback && !readback.blocking.length && (!uploadCheck || uploadCheck.status === "RUNNING"));
  const checkPassed = uploadCheck?.status === "PASSED";
  const checkFailed = uploadCheck?.status === "FAILED";
  const checkUrl = `/api/admin/projects/${code}/chapters/${chapter}/check`;
  const figuresUrl = `/api/admin/projects/${code}/chapters/${chapter}/figures`;

  async function post(label: string, url: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(label);
    setProblems([]);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (Record<string, unknown> & { error?: string; refusals?: string[] }) | null;
      if (!res.ok) {
        setProblems(data?.refusals?.length ? data.refusals : [data?.error ?? "That didn't go through. Try again."]);
        return null;
      }
      router.refresh();
      return data;
    } catch {
      setProblems(["That didn't go through. Try again."]);
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function approve(override?: string) {
    if (!target) return;
    const data = await post("approve", `/api/admin/projects/${code}/deliverables/versions/${target.id}`, {
      decision: "approve",
      readbackHash: readback?.hash,
      ...(override ? { overrideReason: override } : {}),
      ...(inQa ? { qaCorrection: true } : {}),
    });
    if (!data) return;
    setMode("none");
    setOverrideReason("");
    onApproved(typeof data.whatsappUrl === "string" ? data.whatsappUrl : null);
    if (inQa) {
      // The approved chapter changes the report QA is reviewing: rebuild it at once.
      setQaNote({ ok: true, text: QA_CORRECTION_TEXT.rebuilding });
      setQaNote(await rebuildReport(code));
      router.refresh();
    }
  }

  async function sendNotes() {
    const data = await post("notes", `/api/admin/projects/${code}/deliverables/${d.id}/changes`, { note });
    if (!data) return;
    setMode("none");
    setNote("");
  }

  const notesLabel =
    state === "APPROVED" || state === "CHANGES_REQUESTED"
      ? "Request changes"
      : state === "DRAFT_READY"
        ? "Add correction notes for the specialist"
        : "Return with correction notes";

  return (
    <div className="space-y-3 rounded-2xl bg-zone p-4" data-chapter-review={state}>
      {inQa && (upload || state === "DRAFT_READY") ? <p className="rounded-xl bg-primary/5 p-3 text-[13px] text-foreground">{QA_CORRECTION_TEXT.approveInQa}</p> : null}
      {qaNote ? <p className={qaNote.ok ? "text-[13px] text-muted-foreground" : "text-[13px] text-danger"} aria-live="polite">{qaNote.text}</p> : null}
      {d.review!.changeNote ? (
        <div className="rounded-xl bg-danger/10 p-3">
          <p className="meta-label text-danger">Your requested changes{d.review!.changeNoteAt ? ` · ${formatDate(d.review!.changeNoteAt)}` : ""}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{d.review!.changeNote}</p>
        </div>
      ) : null}

      {upload ? (
        <div className="space-y-3">
          <FileRow title={`${d.title}, upload ${upload.version}`} fileName={upload.fileName} href={`/api/admin/projects/${code}/files/${upload.fileId}`} className="flex items-center gap-3 text-sm text-foreground hover:underline" editHref={`/admin/projects/${code}/edit/${upload.fileId}`}>
            <LuFileText className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{upload.fileName}</span>
              <span className="block text-xs text-muted-foreground">
                The specialist&apos;s version (upload {upload.version}) · {formatDate(upload.createdAt)}
                {upload.fileSize ? ` · ${humanSize(upload.fileSize)}` : ""}
              </span>
            </span>
          </FileRow>
          {upload.workerNote ? (
            <p className="whitespace-pre-wrap text-sm text-foreground">
              <span className="meta-label mr-1.5">Specialist&apos;s note</span>
              {upload.workerNote}
            </p>
          ) : null}
          <ReadbackSummary readback={readback} audience="staff" pending={d.fix?.live ? fixRunningText(d.fix) : null} />
          {readback && !readback.blocking.length ? (
            <ChapterCheckResult
              check={uploadCheck}
              checking={uploadChecking}
              label="Quality check of this version"
              audience="staff"
              checkUrl={checkUrl}
              checkBody={{ subject: "UPLOAD", versionId: upload.id }}
              fix={{ url: `/api/admin/projects/${code}/chapters/${chapter}/fix`, versionId: upload.id, view: d.fix, canApprove: true }}
            />
          ) : null}
          {upload.formattedFile ? (
            <FileRow title={`${d.title}, ${CHAPTER_REVIEW_TEXT.check.formattedCopy.toLowerCase()}`} fileName={`${d.title}.docx`} href={`/api/admin/projects/${code}/files/${upload.formattedFile.id}`} className="flex items-center gap-3 text-sm text-foreground hover:underline">
              <LuFileText className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{CHAPTER_REVIEW_TEXT.check.formattedCopy}</span>
                <span className="block text-xs text-muted-foreground">The checked Word file the client and the specialist get once you approve it</span>
              </span>
            </FileRow>
          ) : null}
        </div>
      ) : aiChecking && (!draft || state === "WRITING") ? (
        <ChapterCheckResult
          check={d.aiText?.check ?? null}
          checking={d.aiText?.stage === "checking"}
          label={d.aiText?.stage === "repairing" ? "Being fixed in place after its check" : d.aiText?.stage === "rewriting" ? "Being written again after its check" : "Quality check of the AI text"}
          audience="staff"
          checkUrl={d.aiText?.stage === "checking" && !d.aiText.check ? checkUrl : null}
          checkBody={{ subject: "AI_TEXT" }}
        />
      ) : draft && draft.status === "SUPERSEDED" && state === "WRITING" ? (
        <div className="space-y-1.5" data-chapter-replaced>
          <p className="text-sm text-foreground">{CHAPTER_REVIEW_TEXT.replacedDraft}</p>
          <FileRow title={`${d.title}, earlier draft`} fileName={draft.fileName} href={`/api/admin/projects/${code}/files/${draft.fileId}`} className="flex items-center gap-3 text-sm text-muted-foreground hover:underline" older>
            <LuFileText className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{draft.fileName}</span>
              <span className="block text-xs">Earlier draft · {formatDate(draft.createdAt)}{draft.reviewNote ? ` · ${draft.reviewNote}` : ""}</span>
            </span>
          </FileRow>
        </div>
      ) : draft && (state === "DRAFT_READY" || state === "RETURNED" || state === "WRITING" || (state === "UPDATE_WAITING" && draftTarget)) ? (
        <div className="space-y-2">
          <FileRow title={`${d.title}, AI draft`} fileName={draft.fileName} href={`/api/admin/projects/${code}/files/${draft.fileId}`} className="flex items-center gap-3 text-sm text-foreground hover:underline" editHref={`/admin/projects/${code}/edit/${draft.fileId}`}>
            <LuFileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{draft.fileName}</span>
              <span className="block text-xs text-muted-foreground">AI draft · {formatDate(draft.createdAt)} · approve it as it is, or let the specialist upload a corrected version</span>
            </span>
          </FileRow>
          {d.aiText?.check ? (
            <ChapterCheckResult
              check={d.aiText.check}
              checking={aiChecking && d.aiText.stage === "checking"}
              label={aiChecking ? "A new quality check of the AI text" : "Quality check of the AI draft"}
              audience="staff"
              checkUrl={checkUrl}
              checkBody={{ subject: "AI_TEXT" }}
              figuresUrl={figuresUrl}
              figuresToDraw={d.aiText.figuresToDraw}
              fix={draftTarget && !aiChecking ? { url: `/api/admin/projects/${code}/chapters/${chapter}/fix`, versionId: draftTarget.id, view: d.fix, canApprove: true } : null}
            />
          ) : aiChecking ? (
            <ChapterCheckResult check={null} checking label="This draft was made before the chapter check; a checked draft replaces it" audience="staff" />
          ) : draft.workerNote ? (
            <p className="whitespace-pre-wrap text-[13px] text-muted-foreground">{draft.workerNote}</p>
          ) : null}
          {draft.reviewNote ? (
            <p className="whitespace-pre-wrap text-sm text-foreground">
              <span className="meta-label mr-1.5">Your notes</span>
              {draft.reviewNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {mode === "override" && target ? (
        <div className="space-y-2 rounded-xl bg-card p-3 shadow-soft" role="group" aria-label={`Approve ${d.title} without a passed check`}>
          <label htmlFor={`override-${d.id}`} className="meta-label">
            {CHAPTER_REVIEW_TEXT.check.overrideHint}
          </label>
          <Textarea id={`override-${d.id}`} rows={3} value={overrideReason} maxLength={1000} onChange={(e) => setOverrideReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="destructive" disabled={overrideReason.trim().length < 10 || busy !== null} onClick={() => void approve(overrideReason.trim())}>
              {busy === "approve" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuCircleCheck aria-hidden />}
              Approve anyway
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode("none")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : mode === "confirm" && target ? (
        <div className="space-y-3 rounded-xl bg-card p-3 shadow-soft" role="group" aria-label={`Confirm approving ${d.title}`}>
          <p className="text-sm text-foreground">{CHAPTER_REVIEW_TEXT.approveConfirm(chapter, !d.clientHidden && (d.access === "DOWNPAYMENT" || d.access === "ALWAYS"))}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => void approve()} disabled={busy !== null}>
              {busy === "approve" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuCircleCheck aria-hidden />}
              Approve {d.title}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode("none")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : mode === "notes" ? (
        <div className="space-y-2">
          <label htmlFor={`notes-${d.id}`} className="meta-label">
            {notesLabel}
          </label>
          <Textarea id={`notes-${d.id}`} rows={4} value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} placeholder={CHAPTER_REVIEW_TEXT.returnHint} />
          {state === "APPROVED" || state === "CHANGES_REQUESTED" ? <p className="text-xs text-muted-foreground">{CHAPTER_REVIEW_TEXT.changesHint}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" size="sm" disabled={note.trim().length < 3 || busy !== null} onClick={() => void sendNotes()}>
              {busy === "notes" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
              Send to the specialist
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode("none")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {target ? (
            <Button type="button" size="sm" disabled={busy !== null || blocked || !checkPassed} onClick={() => setMode("confirm")} className="min-h-10">
              <LuCircleCheck aria-hidden />
              {upload ? "Approve" : "Approve the AI draft"}
            </Button>
          ) : null}
          {target && checkFailed && isSuperAdmin && !blocked ? (
            <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setMode("override")} className="min-h-10">
              Approve anyway
            </Button>
          ) : null}
          {canNote ? (
            <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => setMode("notes")} className="min-h-10">
              {notesLabel}
            </Button>
          ) : null}
          {target && blocked ? (
            <span className="text-xs text-muted-foreground">
              {readback?.summary?.placeholders.length
                ? `Blanks still to fill before it can be approved: ${readback.summary.placeholders.slice(0, 4).join(", ")}${readback.summary.placeholders.length > 4 ? "…" : ""}`
                : "Approve once the problems above are fixed."}
            </span>
          ) : null}
          {target && !blocked && uploadChecking ? <span className="text-xs text-muted-foreground">Approve once its quality check has passed.</span> : null}
          {target && !blocked && checkFailed ? <span className="text-xs text-muted-foreground">It did not pass its check: fix it with the points above, or send it to the specialist with notes.</span> : null}
        </div>
      )}

      {problems.length ? (
        <div className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {problems.length === 1 ? <span>{problems[0]}</span> : (
            <ul className="list-disc space-y-1 pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Chapter review: the complete document built again from the approved chapters (the quality check runs). */
function RebuildFromChapters({ projectCode, chapterSpan }: { projectCode: string; chapterSpan: { from: number; to: number } | null }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function rebuild() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectCode)}/report/rebuild`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { error?: string; passed?: boolean; qualityScore?: number; totalChecks?: number; autoSubmitError?: string | null } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      if (isPendingAnswer(res, data)) {
        // The check outlasted the request and carries on; its result lands on the Report tab.
        setMessage({ tone: "ok", text: PENDING_NOTICE });
        await pollUntil(async () => {
          router.refresh();
          return false;
        }, { everyMs: 15_000, forMs: 3 * 60_000 });
        return;
      }
      setMessage(
        data?.passed
          ? { tone: "ok", text: `Rebuilt from the approved chapters and checked (${data.qualityScore} of ${data.totalChecks}).${data.autoSubmitError ? ` It could not be recorded: ${data.autoSubmitError}` : ""}` }
          : { tone: "error", text: `Rebuilt and checked: ${data?.qualityScore ?? "—"} of ${data?.totalChecks ?? 89}, not passed. See the Report tab for what to fix.` },
      );
      router.refresh();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "That didn't go through. Try again." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      {chapterSpan ? (
        // Founder, 18 Dec 2026: the complete report is corrected through its chapters, never by hand.
        <Link
          href={`/admin/projects/${encodeURIComponent(projectCode)}/edit/chapters?from=${chapterSpan.from}&to=${chapterSpan.to}`}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-primary transition-colors hover:bg-elevated"
        >
          <LuPencil className="size-4" aria-hidden />
          Edit chapters
        </Link>
      ) : null}
      <Button type="button" variant="outline" size="sm" onClick={() => void rebuild()} disabled={busy} className="min-h-10">
        {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuHammer aria-hidden />}
        {busy ? "Rebuilding and checking…" : "Rebuild from approved chapters"}
      </Button>
      {message ? (
        <p className={cn("text-xs", message.tone === "ok" ? "text-success" : "text-danger")} role="status">
          {message.text}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Builds the complete document from the approved chapters and runs the quality check (about a minute).</p>
      )}
    </div>
  );
}

function SettingsForm({
  projectCode,
  deliverable: d,
  isSuperAdmin,
  onDone,
}: {
  projectCode: string;
  deliverable: DeliverableView;
  isSuperAdmin: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const [title, setTitle] = React.useState(d.title);
  const [access, setAccess] = React.useState(d.access);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/projects/${code}/deliverables/${d.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "That didn't save. Try again.");
      }
      router.refresh();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const changed: Record<string, unknown> = {};
  if (title.trim() !== d.title) changed.title = title.trim();
  if (access !== d.access) changed.access = access;

  return (
    <div className="space-y-3 rounded-2xl bg-zone p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`title-${d.id}`} className="meta-label">
            Name the client sees
          </label>
          <Input id={`title-${d.id}`} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`access-${d.id}`} className="meta-label">
            Client can download it
          </label>
          <Select id={`access-${d.id}`} value={access} onChange={(e) => setAccess(e.target.value as typeof access)}>
            {DELIVERABLE_ACCESS.map((a) => (
              <option
                key={a}
                value={a}
                disabled={
                  (a === "ALWAYS" && !isSuperAdmin && d.access !== "ALWAYS") ||
                  // Chapter 3 onwards only in the complete project: the founder's rule to lift.
                  (d.access === "WITH_COMPLETE" && !isSuperAdmin && a !== "WITH_COMPLETE" && a !== "WITHHELD")
                }
              >
                {ACCESS_LABELS[a]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || Object.keys(changed).length === 0} onClick={() => patch(changed)}>
          {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
          Save
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => patch({ archived: !d.archived })}>
          {d.archived ? <LuArchiveRestore aria-hidden /> : <LuArchive aria-hidden />}
          {d.archived ? "Restore" : "Archive"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
