"use client";

import { DownloadLink } from "@/components/shared/DownloadLink";
import Link from "next/link";
import { LuCircleCheck, LuCircleDot, LuDownload } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Chapter review: which chapters are approved, and whose download this is. */
export interface ReportReviewSummary {
  /** Chapters with no approved version yet (the report cannot be built from approvals alone). */
  notApproved: number[];
  /** The specialist's turn: an AI draft to correct, a returned file, or changes asked. */
  toFix?: number[];
  /** The COO's turn: an uploaded version waits for approval. */
  awaiting?: number[];
  audience: "staff" | "specialist";
}

const list = (ns: number[]) =>
  ns.length === 1
    ? `Chapter ${ns[0]}`
    : `Chapters ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;

/**
 * Phase D7: the assembled report as a Word file, built on request (nothing
 * stored), so the link always gives the current chapters. Chapter review: the
 * specialist's copy is built only from the COO-approved chapters and opens once
 * every chapter is approved; the founder's and the COO's is a working copy (the
 * AI text where a chapter is not approved yet) until then.
 */
export function ReportDownload({
  href,
  ready,
  total,
  review,
}: {
  href: string;
  ready: boolean;
  total: number;
  review?: ReportReviewSummary | null;
}) {
  const written = ready;
  const allApproved = !review || review.notApproved.length === 0;
  const live = written && (review?.audience !== "specialist" || allApproved);
  const workingCopy = Boolean(
    review && review.audience === "staff" && !allApproved,
  );
  const label = workingCopy
    ? "Download working copy (.docx)"
    : "Download report (.docx)";
  const note = !written
    ? `Available when all ${total} chapters are written.`
    : !live
      ? `Available once the COO has approved every chapter. Still to approve: ${list(review!.notApproved)}.`
      : workingCopy
        ? `${list(review!.notApproved)} ${review!.notApproved.length === 1 ? "is" : "are"} not approved yet, so this copy uses the AI text there. When Word asks whether to update fields, choose Yes.`
        : "When Word asks whether to update fields, choose Yes: that fills in the contents, the lists and their page numbers.";
  return (
    <div className="space-y-4">
      {written && review && !allApproved ? (
        <NextSteps review={review} total={total} />
      ) : null}
      <div
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4"
        data-report-download={
          live ? (workingCopy ? "working-copy" : "ready") : "waiting"
        }
      >
        {live ? (
          <DownloadLink
            href={href}
            className={cn(buttonVariants({ variant: workingCopy ? "outline" : "default" }), "h-12 w-full sm:h-11 sm:w-auto")}
          >
            <LuDownload aria-hidden />
            {label}
          </DownloadLink>
        ) : (
          <Button
            disabled
            className="h-12 w-full sm:h-11 sm:w-auto"
            aria-describedby="report-download-note"
          >
            <LuDownload aria-hidden />
            {label}
          </Button>
        )}
        <p
          id="report-download-note"
          className="text-xs leading-relaxed text-muted-foreground"
        >
          {note}
        </p>
      </div>
    </div>
  );
}

/**
 * Once every chapter is written, the three steps between the AI drafts and the complete report,
 * with where each chapter stands (2 Dec 2026, founder: the specialist finished EC-00033's chapters
 * and could not tell what to do next).
 */
function NextSteps({
  review,
  total,
}: {
  review: ReportReviewSummary;
  total: number;
}) {
  const toFix = review.toFix ?? [];
  const awaiting = review.awaiting ?? [];
  const approved = total - review.notApproved.length;
  const me = review.audience === "specialist";
  const steps = [
    {
      done: toFix.length === 0,
      title: me
        ? "Correct each chapter in Word"
        : "The specialist corrects each chapter",
      body: me
        ? "On the Documents tab, download each chapter's AI draft, fix it in Word (including its review points), and upload your version as a .docx."
        : "They download each AI draft from Documents, correct it in Word and upload their version.",
      status: toFix.length
        ? `${me ? "Your turn" : "With the specialist"}: ${list(toFix)}`
        : "Every chapter uploaded",
    },
    {
      done: toFix.length === 0 && awaiting.length === 0,
      title: me
        ? "The COO approves each chapter"
        : "Approve each uploaded chapter",
      body: me
        ? "The COO approves your version, or returns it with correction notes for you to fix and upload again."
        : "On the Documents tab, approve each upload or return it with correction notes.",
      status: awaiting.length
        ? `Waiting for approval: ${list(awaiting)}`
        : `${approved} of ${total} approved`,
    },
    {
      done: false,
      title: "The complete report is built",
      body: "Once every chapter is approved, the full report (preliminary pages, table of contents, every chapter and the references) is built from the approved chapters and downloads here.",
      status: `${approved} of ${total} chapters approved`,
    },
  ];
  return (
    <div className="rounded-xl bg-zone p-4 sm:p-5" data-next-steps>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">
          Every chapter is written. What happens next
        </h3>
        <Link
          href="?tab=documents"
          className="text-sm font-medium text-primary hover:underline"
        >
          Open Documents
        </Link>
      </div>
      <ol className="mt-3 space-y-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            {s.done ? (
              <LuCircleCheck
                aria-hidden
                className="mt-0.5 size-5 shrink-0 text-success"
              />
            ) : (
              <LuCircleDot
                aria-hidden
                className="mt-0.5 size-5 shrink-0 text-primary"
              />
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {i + 1}. {s.title}
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {s.body}
              </p>
              <p className="mt-0.5 text-xs font-medium text-foreground">
                {s.status}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
