"use client";

import { FileRow } from "@/components/documents/viewer/FileRow";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuCircleCheck, LuFileText, LuFileCheck, LuLoaderCircle, LuTriangleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PrivateFilePicker } from "@/components/files/PrivateFilePicker";
import { ReadbackSummary, WorkingStatus } from "@/components/projects/documents/ReadbackSummary";
import { ChapterCheckResult } from "@/components/projects/documents/ChapterCheckResult";
import type { AiTextView, CheckView } from "@/lib/quality/chapter-gate";
import { fixRunningText, type UploadFixView } from "@/lib/quality/upload-fix";
import type { UploadedRef } from "@/lib/files/upload-client";
import { humanSize } from "@/lib/files/upload-client";
import { CHAPTER_REVIEW_TEXT, type ChapterReviewState } from "@/lib/chapter-review";
import type { StoredReadback } from "@/lib/services/chapter-readback";
import { reviewedRuns } from "@/lib/chapter-merge-staff";
import { MergeChaptersControl } from "@/components/documents/MergeChaptersControl";
import { cn, formatDate } from "@/lib/utils";

export interface WorkerVersion {
  id: string;
  version: number;
  releaseNo: number | null;
  status: "SUBMITTED" | "RELEASED" | "RETURNED" | "SUPERSEDED";
  submittedByRole: string;
  /** Chapter review: the AI draft the specialist works from. */
  aiDraft: boolean;
  workerNote: string | null;
  reviewNote: string | null;
  createdAt: string;
  fileId: string;
  fileName: string;
  fileSize: number | null;
  readback: StoredReadback | null;
  /** Chapter gate: the check of this upload's text. */
  check: CheckView | null;
  /** Chapter gate: the checked Word file (what is downloaded once approved). */
  formattedFile: { id: string; fileName: string } | null;
}

export interface WorkerDeliverable {
  id: string;
  title: string;
  kind: "CHAPTER" | "FINAL" | "OTHER";
  status: "NOT_STARTED" | "IN_REVIEW" | "CHANGES_REQUESTED" | "RELEASED";
  versions: WorkerVersion[];
  canSubmit: boolean;
  closedReason: string | null;
  /** Submitting this one sends the project to the QA review. */
  goesToQa: boolean;
  /** Chapter review: where the chapter stands, and the COO's notes on an approved chapter. */
  review: { state: ChapterReviewState; changeNote: string | null; changeNoteAt: string | null } | null;
  chapter: number | null;
  /** Chapter gate: the chapter's AI text is being checked or written again before its draft comes. */
  aiText: AiTextView | null;
  /** "Fix these points": the chapter's fix of a failed upload (running, or how it ended). */
  fix: UploadFixView | null;
}

const REVIEW_TONE: Record<ChapterReviewState, string> = {
  WRITING: "bg-zone text-muted-foreground",
  DRAFT_READY: "bg-gold/10 text-gold",
  RETURNED: "bg-danger/10 text-danger",
  AWAITING_APPROVAL: "bg-zone text-foreground",
  APPROVED: "bg-success/10 text-success",
  CHANGES_REQUESTED: "bg-danger/10 text-danger",
  UPDATE_WAITING: "bg-zone text-foreground",
};

const STATUS: Record<WorkerDeliverable["status"], { label: string; tone: string }> = {
  NOT_STARTED: { label: "Not uploaded", tone: "bg-zone text-muted-foreground" },
  IN_REVIEW: { label: "Waiting for review", tone: "bg-gold/10 text-gold" },
  CHANGES_REQUESTED: { label: "Changes requested", tone: "bg-danger/10 text-danger" },
  RELEASED: { label: "Released to client", tone: "bg-success/10 text-success" },
};

function versionLabel(v: WorkerVersion, reviewed: boolean): string {
  if (v.aiDraft) return v.status === "RETURNED" ? "AI draft · the COO added notes" : v.status === "SUPERSEDED" ? "AI draft · replaced" : "AI draft";
  if (v.status === "RELEASED") {
    if (reviewed) return v.releaseNo && v.releaseNo > 1 ? `Approved (version ${v.releaseNo})` : "Approved";
    return v.releaseNo && v.releaseNo > 1 ? `Released as version ${v.releaseNo}` : "Released";
  }
  if (v.status === "RETURNED") return "Returned";
  if (v.status === "SUPERSEDED") return "Replaced by a newer upload";
  return reviewed ? "Waiting for approval" : "Waiting for review";
}

/**
 * The worker's chapters and documents: upload each one, see whether it was
 * released or returned (with the admin's note), and download what's there.
 * Workers never see payment state or anything client-side.
 */
export function WorkerDeliverablesPanel({
  projectCode,
  deliverables,
  intro,
}: {
  projectCode: string;
  deliverables: WorkerDeliverable[];
  /** Replaces the chapter wording, e.g. for a publication order's papers. */
  intro?: string;
}) {
  const reviewed = deliverables.some((d) => d.review);
  // Every chapter written so far can be downloaded together, each in its newest version.
  const runs = reviewedRuns(deliverables).latest;
  // The range editor, while the specialist may send chapters (each changed chapter goes in as their upload).
  const mayEditChapters = deliverables.some((d) => d.kind === "CHAPTER" && d.canSubmit);
  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        {intro
          ? intro
          : reviewed
          ? "Each chapter arrives here as an AI draft. Download it, review and correct it in Word, and upload your version (.docx). The COO approves it or returns it with correction notes. The complete report is built from the approved chapters."
          : "Upload each chapter as it is ready. EduCraft reviews it and releases it to the client, or sends it back with a note. The complete document goes to the QA review."}
      </p>
      {runs.length > 0 ? (
        <MergeChaptersControl runs={runs} href={`/api/worker/projects/${encodeURIComponent(projectCode)}/documents/merged`} variant="specialist" editBase={mayEditChapters ? `/worker/projects/${encodeURIComponent(projectCode)}/edit/chapters` : undefined} />
      ) : null}
      <ul className="divide-y divide-border/80">
        {deliverables.map((d) => (
          <li key={d.id} className="py-5 first:pt-0">
            <DeliverableRow projectCode={projectCode} deliverable={d} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function DeliverableRow({ projectCode, deliverable: d }: { projectCode: string; deliverable: WorkerDeliverable }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [file, setFile] = React.useState<UploadedRef | null>(null);
  const [note, setNote] = React.useState("");
  const [uploading, setUploading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const latest = d.versions[0];
  const returned = latest?.status === "RETURNED" ? latest : null;
  const review = d.review;
  const t = CHAPTER_REVIEW_TEXT.check;
  const gateStage = review && d.aiText && d.aiText.stage !== "settled" && (review.state === "WRITING" || review.state === "DRAFT_READY" || review.state === "RETURNED") ? d.aiText.stage : null;
  const status = gateStage
    ? { label: gateStage === "checking" ? t.chip.RUNNING : "Being rewritten", tone: "bg-zone text-muted-foreground" }
    : review
      ? { label: CHAPTER_REVIEW_TEXT.state[review.state], tone: REVIEW_TONE[review.state] }
      : STATUS[d.status];
  const code = encodeURIComponent(projectCode);
  // Chapter review: the AI draft to work from, the COO's notes, and the specialist's own latest upload.
  const draft = review ? (d.versions.find((v) => v.aiDraft && v.status !== "SUPERSEDED") ?? d.versions.find((v) => v.aiDraft) ?? null) : null;
  const mine = review ? (d.versions.find((v) => !v.aiDraft) ?? null) : null;
  const cooNote = review?.changeNote ? { text: review.changeNote, at: review.changeNoteAt } : returned?.reviewNote ? { text: returned.reviewNote, at: null } : null;

  async function submit() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/worker/projects/${code}/deliverables/${d.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upload: { pathname: file.pathname, ticket: file.ticket, fileName: file.fileName }, note }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; movedToQa?: boolean } | null;
      if (!res.ok) throw new Error(data?.error ?? "That didn't go through. Try again.");
      setDone(data?.movedToQa ? "Submitted. The project is now in the QA review." : review ? "Sent for the COO's approval. It has been read back: see below." : "Submitted for review.");
      setOpen(false);
      setFile(null);
      setNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="text-[15px] font-semibold text-foreground">{d.title}</h3>
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", status.tone)}>{status.label}</span>
        {d.goesToQa ? <span className="text-xs text-muted-foreground">Goes to the QA review</span> : null}
      </div>
      {review ? (
        <p className="text-[13px] text-muted-foreground">
          {gateStage === "checking"
            ? t.beingChecked(d.chapter ?? 0)
            : gateStage === "repairing"
              ? t.beingRepaired(d.chapter ?? 0)
              : gateStage === "rewriting"
                ? t.beingRewritten(d.chapter ?? 0)
                : CHAPTER_REVIEW_TEXT.specialistLine[review.state]}
        </p>
      ) : null}

      {cooNote ? (
        <div className="rounded-xl bg-danger/10 p-3.5">
          <p className="flex items-center gap-2 text-sm font-semibold text-danger">
            <LuTriangleAlert className="size-4" aria-hidden />
            {review ? "The COO's correction notes" : "What to change"}
            {cooNote.at ? <span className="font-normal text-muted-foreground">· {formatDate(cooNote.at)}</span> : null}
          </p>
          <p className="mt-1.5 whitespace-pre-wrap text-sm text-foreground">{cooNote.text}</p>
        </div>
      ) : null}

      {draft && !mine ? (
        <div className="space-y-2 rounded-2xl bg-zone p-3.5">
          <FileRow title={`${d.title}, AI draft`} fileName={draft.fileName}
            href={`/api/worker/projects/${code}/files/${draft.fileId}`}
            className="flex items-center gap-3 text-sm font-medium text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
           editHref={d.canSubmit ? `/worker/projects/${code}/edit/${draft.fileId}` : null}>
            <LuFileCheck className="size-4 shrink-0 text-primary" aria-hidden />
            Open the AI draft of {d.title}
          </FileRow>
          {gateStage ? (
            <ChapterCheckResult check={null} checking label="This draft was made before the chapter check; a checked draft replaces it" audience="specialist" />
          ) : d.aiText?.check ? (
            <ChapterCheckResult check={d.aiText.check} checking={false} label="Quality check of the AI draft" audience="specialist" />
          ) : draft.workerNote ? (
            <p className="whitespace-pre-wrap text-[13px] text-muted-foreground">{draft.workerNote}</p>
          ) : null}
        </div>
      ) : null}

      {mine && (mine.status === "SUBMITTED" || mine.status === "RETURNED") ? <ReadbackSummary readback={mine.readback} audience="specialist" pending={d.fix?.live ? fixRunningText(d.fix) : null} /> : null}
      {mine && mine.status === "SUBMITTED" && mine.readback && !mine.readback.blocking.length ? (
        <div className="space-y-1.5">
          {mine.check?.status === "FAILED" ? <p className="text-sm font-medium text-danger">{t.uploadFailed}</p> : null}
          {mine.check?.status === "PASSED" ? <p className="text-sm text-success">{t.uploadPassed(mine.check.passedCount ?? 0, mine.check.applicable ?? 0)}</p> : null}
          {!mine.check || mine.check.status === "RUNNING" ? (
            <WorkingStatus label={d.fix?.live ? fixRunningText(d.fix) : t.uploadChecking} slow="The check is taking longer than usual. Refresh the page to check again." />
          ) : null}
          <ChapterCheckResult
            check={mine.check}
            checking={!mine.check || mine.check.status === "RUNNING"}
            label="Quality check of your version"
            audience="specialist"
            fix={d.chapter ? { url: `/api/worker/projects/${code}/chapters/${d.chapter}/fix`, versionId: mine.id, view: d.fix, canApprove: false } : null}
          />
        </div>
      ) : null}

      {d.versions.length > 0 ? (
        <ul className="space-y-1">
          {d.versions.slice(0, 4).map((v) => (
            <li key={v.id}>
              <FileRow approved={v.status === "RELEASED"} title={`${d.title}, ${v.aiDraft ? "AI draft" : `upload ${v.version}`}`} fileName={v.fileName}
                href={`/api/worker/projects/${code}/files/${v.status === "RELEASED" && v.formattedFile ? v.formattedFile.id : v.fileId}`}
                className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none"
               editHref={d.canSubmit && v === d.versions[0] && !(v.aiDraft && draft) ? `/worker/projects/${code}/edit/${v.fileId}` : null}
               older={v !== d.versions[0]}>
                <LuFileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-foreground">
                    {v.status === "RELEASED" && v.formattedFile ? `${t.formattedCopy} · ` : ""}
                    {v.fileName}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {v.aiDraft ? "AI draft" : `Upload ${v.version}`}
                    {v.submittedByRole === "ADMIN" ? " (by EduCraft)" : ""} · {formatDate(v.createdAt)}
                    {v.fileSize ? ` · ${humanSize(v.fileSize)}` : ""} · {versionLabel(v, Boolean(review))}
                  </span>
                </span>
              </FileRow>
            </li>
          ))}
        </ul>
      ) : null}

      {done ? (
        <p className="flex items-center gap-2 text-sm text-success" role="status">
          <LuCircleCheck className="size-4" aria-hidden />
          {done}
        </p>
      ) : null}

      {!d.canSubmit ? (
        d.closedReason ? <p className="text-xs text-muted-foreground">{d.closedReason}</p> : null
      ) : open ? (
        <div className="space-y-3 rounded-2xl bg-zone p-4">
          <PrivateFilePicker
            id={`file-${d.id}`}
            endpoint={`/api/worker/projects/${code}/upload`}
            purpose="deliverable"
            targetId={d.id}
            value={file}
            onChange={setFile}
            onBusyChange={setUploading}
            label={review ? `Choose your reviewed ${d.title} (.docx)` : `Choose the ${d.title} file`}
            {...(review ? { accept: ".docx", hint: "Word (.docx), up to 50 MB: it is read back into the report" } : {})}
          />
          <div>
            <label htmlFor={`note-${d.id}`} className="meta-label">
              Note for EduCraft (optional)
            </label>
            <Textarea
              id={`note-${d.id}`}
              rows={2}
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              className="mt-1.5 min-h-[72px]"
              placeholder="Anything the reviewer should know"
            />
          </div>
          {error ? (
            <p className="flex items-start gap-2 text-sm text-danger" role="alert">
              <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={submit} disabled={!file || uploading || busy}>
              {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
              {d.goesToQa ? "Submit for the QA review" : review ? "Send for approval" : "Submit for review"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant={
            review
              ? review.state === "DRAFT_READY" || review.state === "RETURNED" || review.state === "CHANGES_REQUESTED"
                ? "default"
                : "outline"
              : d.status === "CHANGES_REQUESTED" || d.status === "NOT_STARTED"
                ? "default"
                : "outline"
          }
          size="sm"
          onClick={() => {
            setOpen(true);
            setDone(null);
          }}
        >
          {review ? (mine ? "Upload a corrected version" : "Upload your reviewed version") : d.versions.length === 0 ? `Upload ${d.title}` : "Upload a new version"}
        </Button>
      )}
    </div>
  );
}
