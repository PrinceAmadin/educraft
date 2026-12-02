"use client";

import * as React from "react";
import { LuCircleCheck, LuFileSearch, LuLoaderCircle, LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { FormSection } from "@/components/forms/FormSection";
import { KIND_LABEL, REWORK_SUGGEST_RATE, applyUseChoices, clientChapterFiles, combineFacts, type DossierView, type MaterialFile } from "@/lib/client-material/rules";
import { cn, formatDateTime } from "@/lib/utils";

export type MaterialAction = "read_material" | "confirm_material" | "rework";

const chapterWord = (list: number[]) => (list.length === 1 ? `Chapter ${list[0]}` : `Chapters ${list.join(", ")}`);

/**
 * The client's own material on the COO's card (2 Dec 2026): what the client
 * sent with the order, read before anything is drafted. Each file says what it
 * is and whether it belongs to this order; the founder or the COO keeps or
 * sets aside each one and confirms. Only then does the client's aim, objectives
 * and chapter plan reach the draft (word for word) and the Mode 1 titles.
 */
export function ClientMaterialSection({
  material,
  locked,
  busy,
  onRead,
  onConfirm,
  imported = [],
  onRework,
}: {
  material: DossierView;
  locked: boolean;
  busy: string | null;
  onRead: () => void;
  onConfirm: (use: Record<string, boolean>) => void;
  /** Chapters already imported from the client's files, with their voice rate. */
  imported?: { chapter: number; voiceRate: number | null }[];
  /** The COO's Rework of an imported chapter (rewritten from the client's text, never replaced). */
  onRework?: (chapter: number) => void;
}) {
  const [use, setUse] = React.useState<Record<string, boolean>>(() => Object.fromEntries(material.files.map((f) => [f.fileId, f.use])));
  // A new reading replaces the ticks with its own.
  const readKey = material.readAt ?? "";
  React.useEffect(() => {
    setUse(Object.fromEntries(material.files.map((f) => [f.fileId, f.use])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey]);

  const files = applyUseChoices(material.files, use);
  const facts = material.status === "READ" || material.status === "CONFIRMED" ? combineFacts(files) : null;
  const changed = material.files.some((f) => f.status === "read" && use[f.fileId] !== f.use);
  const confirmed = material.status === "CONFIRMED" && !changed;
  const plan = facts ? Object.entries(facts.chapterTitles).sort(([a], [b]) => Number(a) - Number(b)) : [];
  const fileWord = material.fileCount === 1 ? "file" : `${material.fileCount} files`;
  const starts = clientChapterFiles(files);
  const startList = [...starts.byChapter.keys()].sort((a, b) => a - b);

  return (
    <FormSection
      title="The client's own material"
      description="Read before anything is drafted, so nothing the client or their supervisor has already settled is written again. Nothing here is used until you confirm it."
      action={
        material.status !== "NONE" && material.status !== "NOT_READ" && material.canRead && !material.running ? (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={onRead}>
            <LuRefreshCw aria-hidden />
            {busy === "read_material" ? "Starting…" : "Read again"}
          </Button>
        ) : null
      }
    >
      {material.status === "NONE" || material.status === "NOT_READ" ? (
        <div className="space-y-3 rounded-2xl bg-zone p-4">
          <p className="text-sm text-foreground">
            The client sent {material.fileCount === 1 ? "one file" : `${material.fileCount} files`} with the order. HQ reads {material.fileCount === 1 ? "it" : "them"} first: an existing chapter, the department&apos;s guide, the chapter plan, the aim and objectives they already have.
          </p>
          {material.canRead ? (
            <Button type="button" disabled={busy !== null} onClick={onRead}>
              <LuFileSearch aria-hidden />
              {busy === "read_material" ? "Starting…" : `Read the client's ${fileWord}`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {material.running ? (
        <div className="flex items-start gap-3 rounded-2xl bg-zone p-4" role="status" aria-live="polite">
          <LuLoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-primary" aria-hidden />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">Reading the client&apos;s {fileWord}…</p>
            <p className="text-xs text-muted-foreground">About a minute. This runs on the server and the card updates by itself; you can leave the page.</p>
          </div>
        </div>
      ) : null}

      {material.error && !material.running ? (
        <div className="space-y-3 rounded-2xl bg-gold/10 p-4" role="alert">
          <p className="flex items-start gap-2 text-sm text-foreground">
            <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
            <span>{material.error}</span>
          </p>
          {material.canRead ? (
            <Button type="button" variant="outline" disabled={busy !== null} onClick={onRead}>
              {busy === "read_material" ? "Starting…" : "Read again"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {facts ? (
        <div className="space-y-6">
          <ul className="space-y-3">
            {files.map((f) => (
              <FileRow key={f.fileId} file={f} checked={Boolean(use[f.fileId])} disabled={locked || f.status !== "read"} onToggle={(on) => setUse((u) => ({ ...u, [f.fileId]: on }))} />
            ))}
          </ul>

          <dl className="space-y-4">
            <Fact label="Aim">{facts.aim ?? <span className="text-muted-foreground">Not stated{facts.objectives.length ? ": one aim will be drafted for the objectives" : ""}</span>}</Fact>
            <Fact label="Objectives">
              {facts.objectives.length ? (
                <ol className="list-decimal space-y-1 pl-5">
                  {facts.objectives.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ol>
              ) : (
                <span className="text-muted-foreground">None stated: HQ drafts them</span>
              )}
            </Fact>
            {facts.researchQuestions.length ? (
              <Fact label="Research questions">
                <ol className="list-decimal space-y-1 pl-5">
                  {facts.researchQuestions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ol>
              </Fact>
            ) : null}
            {plan.length ? (
              <Fact label="Chapter plan">
                <ul className="space-y-1">
                  {plan.map(([n, t]) => (
                    <li key={n}>
                      <span className="text-muted-foreground">Chapter {n}: </span>
                      {t.title}
                      {t.asWritten ? null : <span className="text-xs text-muted-foreground"> (from the synopsis)</span>}
                    </li>
                  ))}
                </ul>
              </Fact>
            ) : null}
            {facts.existingChapters.length ? (
              <Fact label="Already written">
                {chapterWord(facts.existingChapters)}
                {startList.length ? (
                  <span className="block text-xs text-muted-foreground">
                    {chapterWord(startList)} will start from the client&apos;s own text: checked like any chapter, never written again from scratch.
                  </span>
                ) : null}
                {starts.notes.map((n) => (
                  <span key={n} className="block text-xs text-muted-foreground">
                    {n}
                  </span>
                ))}
              </Fact>
            ) : null}
            {facts.citations.length ? (
              <Fact label="Works cited">
                <details>
                  <summary className="cursor-pointer text-sm text-foreground">{facts.citations.length} in the client&apos;s chapters</summary>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                    {facts.citations.map((c) => (
                      <li key={c.text}>{c.text}</li>
                    ))}
                  </ul>
                </details>
              </Fact>
            ) : null}
            {facts.guideRules.length ? (
              <Fact label="The guide's rules">
                <details>
                  <summary className="cursor-pointer text-sm text-foreground">{facts.guideRules.length} rules</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {facts.guideRules.map((r) => (
                      <li key={`${r.fileId}-${r.rule}`}>{r.rule}</li>
                    ))}
                  </ul>
                </details>
              </Fact>
            ) : null}
          </dl>

          {imported.length ? (
            <div className="space-y-2">
              <p className="meta-label">Started from the client&apos;s own text</p>
              <ul className="space-y-2">
                {imported.map((c) => {
                  const suggest = c.voiceRate !== null && c.voiceRate >= REWORK_SUGGEST_RATE;
                  return (
                    <li key={c.chapter} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3", suggest ? "bg-gold/10" : "bg-zone")}>
                      <span className="text-sm text-foreground">
                        Chapter {c.chapter}
                        <span className="block text-xs text-muted-foreground">
                          {c.voiceRate === null ? "Voice not scanned" : `${c.voiceRate} banned constructions per 1,000 words`}
                          {suggest ? ": it reads as AI-written, Rework is suggested" : ""}
                        </span>
                      </span>
                      {onRework ? (
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => onRework(c.chapter)}>
                          {busy === "rework" ? "Asking…" : `Rework Chapter ${c.chapter}`}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {facts.notes.length ? (
            <ul className="space-y-1 rounded-2xl bg-gold/10 p-4 text-sm text-foreground">
              {facts.notes.map((n) => (
                <li key={n} className="flex items-start gap-2">
                  <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            {material.canConfirm && !confirmed ? (
              <Button type="button" disabled={busy !== null} onClick={() => onConfirm(use)}>
                <LuCircleCheck aria-hidden />
                {busy === "confirm_material" ? "Confirming…" : material.status === "CONFIRMED" ? "Confirm the change" : "Confirm and use"}
              </Button>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {confirmed
                ? `Confirmed${material.confirmedAt ? ` ${formatDateTime(material.confirmedAt)}` : ""}. ${facts.objectives.length ? "Drafting uses the client's aim and objectives word for word." : "Drafting will write the aim and objectives."}`
                : "Untick a file that does not belong to this order, then confirm."}
            </p>
          </div>
        </div>
      ) : null}
    </FormSection>
  );
}

function FileRow({ file, checked, disabled, onToggle }: { file: MaterialFile; checked: boolean; disabled: boolean; onToggle: (on: boolean) => void }) {
  const id = `material-${file.fileId}`;
  return (
    <li className={cn("flex items-start gap-3 rounded-2xl p-3", file.status === "read" && !file.fits ? "bg-gold/10" : "bg-zone")}>
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-5 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={`Use ${file.fileName}`}
      />
      <div className="min-w-0 space-y-1">
        <label htmlFor={id} className="block break-words text-sm font-medium text-foreground">
          {file.fileName}
        </label>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {file.kind ? <span className="rounded-full bg-background px-2 py-0.5 text-foreground">{KIND_LABEL[file.kind]}</span> : null}
          {file.chapters.length ? <span>{chapterWord(file.chapters)}</span> : null}
          {file.unverifiable ? <span>PDF: compare with the file</span> : null}
        </p>
        {file.summary ? <p className="text-sm text-foreground">{file.summary}</p> : null}
        {file.status !== "read" ? <p className="text-sm text-muted-foreground">{file.reason}</p> : null}
        {file.status === "read" && !file.fits ? (
          <p className="flex items-start gap-1.5 text-sm text-foreground">
            <LuTriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
            <span>Does not seem to belong to this order: {file.mismatch}</span>
          </p>
        ) : null}
      </div>
    </li>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="meta-label">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}
