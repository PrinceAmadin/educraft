"use client";

import { DownloadLink } from "@/components/shared/DownloadLink";
import { DownloadWithFormat } from "@/components/documents/DownloadWithFormat";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { useMemo, useState } from "react";
import Link from "next/link";
import { LuDownload, LuPencil } from "react-icons/lu";
import { Select } from "@/components/ui/select";
import { MERGE_TEXT } from "@/lib/chapter-merge";
import { cn } from "@/lib/utils";

/**
 * "Download chapters together": pick From and To inside one run of consecutive
 * chapters and download them as one Word file (cover + title page + the chapters).
 * The route re-checks everything; this only offers ranges that should work.
 * `href` is the merged route without a query (…/documents/merged).
 */
export function MergeChaptersControl({
  runs: allRuns,
  approvedRuns,
  href,
  variant = "client",
  editBase,
}: {
  /** Consecutive chapters that can be merged, each run at least two long (mergeRuns). */
  runs: number[][];
  /** Staff only: the runs of chapters that have an approved version ("Approved only" offers just these). */
  approvedRuns?: number[][];
  href: string;
  variant?: "client" | "admin" | "specialist";
  /**
   * Staff only (founder, 18 Dec 2026): the range editor's page, e.g. /admin/projects/EC-00032/edit/chapters.
   * The range opens as each chapter's newest file and every changed chapter is saved as its new version.
   * Never passed on a client screen: clients view a range, they never edit it.
   */
  editBase?: string;
}) {
  const [workingCopy, setWorkingCopy] = useState(false);
  const runs = variant === "admin" && !workingCopy && approvedRuns ? approvedRuns : allRuns;
  const runOf = useMemo(() => {
    const m = new Map<number, number[]>();
    for (const r of runs) for (const n of r) m.set(n, r);
    return m;
  }, [runs]);
  const firstRun = runs[0] ?? [];
  const [fromPick, setFrom] = useState<number>(firstRun[0] ?? 1);
  const [toPick, setTo] = useState<number | null>(null); // null = the last chapter on offer

  if (allRuns.length === 0 && !approvedRuns?.length) return null;

  // The choices change with the Approved only / Working copy switch: keep a pick only while it is offered.
  const from = runOf.has(fromPick) && (runOf.get(fromPick) ?? []).some((n) => n > fromPick) ? fromPick : (firstRun[0] ?? 1);
  const to = toPick;
  const fromChoices = runs.flatMap((r) => r.slice(0, -1));
  const toChoices = (runOf.get(from) ?? []).filter((n) => n > from);
  const validTo = to != null && toChoices.includes(to) ? to : toChoices[toChoices.length - 1];
  const query = new URLSearchParams({ from: String(from), to: String(validTo) });
  if (variant === "admin" && workingCopy) query.set("source", "latest");
  // The client only ever joins chapters it can open; staff "Approved chapters only". The specialist's join is a working copy.
  const approvedOnly = variant === "client" || (variant === "admin" && !workingCopy);

  return (
    <div className="space-y-3 rounded-2xl bg-zone p-4">
      <div>
        <p className="text-sm font-semibold text-foreground">{MERGE_TEXT.heading}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{variant === "client" ? MERGE_TEXT.intro : variant === "specialist" ? MERGE_TEXT.specialistIntro : MERGE_TEXT.adminIntro}</p>
      </div>
      {runs.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {workingCopy
            ? "No two chapters in a row can be joined yet. Switch to Approved chapters only."
            : "No two approved chapters in a row yet. Switch to Working copy to include the chapters not approved yet."}
        </p>
      ) : (
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[8.5rem] flex-1 space-y-1 sm:flex-none">
          <span className="meta-label">{MERGE_TEXT.from}</span>
          <Select
            value={from}
            onChange={(e) => {
              const f = Number(e.target.value);
              setFrom(f);
              const run = runOf.get(f) ?? [];
              if (!(to != null && run.includes(to) && to > f)) setTo(run[run.length - 1]);
            }}
          >
            {fromChoices.map((n) => (
              <option key={n} value={n}>
                {MERGE_TEXT.chapter(n)}
              </option>
            ))}
          </Select>
        </label>
        <label className="min-w-[8.5rem] flex-1 space-y-1 sm:flex-none">
          <span className="meta-label">{MERGE_TEXT.to}</span>
          <Select value={validTo} onChange={(e) => setTo(Number(e.target.value))}>
            {toChoices.map((n) => (
              <option key={n} value={n}>
                {MERGE_TEXT.chapter(n)}
              </option>
            ))}
          </Select>
        </label>
        <ViewLink href={`${href}?${query.toString()}`} title={MERGE_TEXT.button(from, validTo)} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium text-primary transition-colors hover:bg-elevated sm:w-auto" />
        {editBase && variant !== "client" ? (
          <Link
            href={`${editBase}?from=${from}&to=${validTo}`}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium text-primary transition-colors hover:bg-elevated sm:w-auto"
          >
            <LuPencil className="size-4" aria-hidden />
            {MERGE_TEXT.editButton(from, validTo)}
          </Link>
        ) : null}
        {approvedOnly ? (
          // Approved chapters only: the joined file is approved, so it offers .docx / .pdf (format picker).
          <DownloadWithFormat
            href={`${href}?${query.toString()}`}
            fileName="chapters.docx"
            title={MERGE_TEXT.button(from, validTo)}
            variant="button"
            label={MERGE_TEXT.button(from, validTo)}
            className="w-full sm:w-auto"
            buttonClassName="min-h-11 flex-1 justify-center gap-2 px-4"
          />
        ) : (
          <DownloadLink
            href={`${href}?${query.toString()}`}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover sm:w-auto"
          >
            <LuDownload className="size-4" aria-hidden />
            {MERGE_TEXT.button(from, validTo)}
          </DownloadLink>
        )}
      </div>
      )}
      {variant === "specialist" ? <p className="text-xs text-muted-foreground">{MERGE_TEXT.specialistHint}</p> : null}
      {variant === "admin" ? (
        <div className="space-y-1">
          <div className="inline-flex rounded-lg bg-card p-1 shadow-soft" role="group">
            {[false, true].map((wc) => (
              <button
                key={String(wc)}
                type="button"
                aria-pressed={workingCopy === wc}
                onClick={() => setWorkingCopy(wc)}
                className={cn(
                  "min-h-10 rounded-md px-3 text-[13px] font-medium transition-colors",
                  workingCopy === wc ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {wc ? MERGE_TEXT.workingCopy : MERGE_TEXT.approvedOnly}
              </button>
            ))}
          </div>
          {workingCopy ? <p className="text-xs text-muted-foreground">{MERGE_TEXT.workingCopyHint}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
