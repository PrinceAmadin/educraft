"use client";

import * as React from "react";
import { useFormContext } from "react-hook-form";
import { LuCircleAlert, LuFileText, LuLoaderCircle, LuUpload, LuX } from "react-icons/lu";
import { upload } from "@vercel/blob/client";
import { UploadBusyContext } from "@/components/intake/AttachmentsField";
import { MAX_ATTACHMENTS, type IntakeAttachment, type IntakeSubmitInput } from "@/lib/validations/intake";
import { pagesFromWords, pagesLine } from "@/lib/formatting/rules";
import { formatNaira } from "@/lib/utils";

const MAX_BYTES = 25 * 1024 * 1024;
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * The client's own project on a per-page order: ONE Word file, uploaded
 * straight to storage, then counted on the server for the price shown here.
 * Every step that charges counts it again itself.
 */
export function ManuscriptField({ ratePerPage, error: fieldError }: { ratePerPage: number; error?: string }) {
  const { watch, setValue, clearErrors } = useFormContext<IntakeSubmitInput>();
  const setBusy = React.useContext(UploadBusyContext);
  const all = (watch("attachments") ?? []) as IntakeAttachment[];
  const file = all.find((a) => a.category === "manuscript") ?? null;
  const words = Number(watch("documentWords") ?? 0) || 0;
  const pages = pagesFromWords(words);
  const [stage, setStage] = React.useState<{ kind: "idle" } | { kind: "uploading"; percent: number } | { kind: "counting" }>({ kind: "idle" });
  const [error, setError] = React.useState<string | null>(null);
  const input = React.useRef<HTMLInputElement>(null);

  const busy = stage.kind !== "idle";
  React.useEffect(() => {
    setBusy(busy);
    return () => setBusy(false);
  }, [busy, setBusy]);

  function setManuscript(next: IntakeAttachment | null, counted: number | null) {
    const others = ((watch("attachments") ?? []) as IntakeAttachment[]).filter((a) => a.category !== "manuscript");
    setValue("attachments", next ? [...others, next].slice(0, MAX_ATTACHMENTS) : others, { shouldDirty: true });
    setValue("documentWords", (counted ?? undefined) as never, { shouldDirty: true });
    if (next) clearErrors("attachments");
  }

  async function onPick(list: FileList | null) {
    const picked = list?.[0];
    if (input.current) input.current.value = "";
    if (!picked) return;
    setError(null);
    if (!/\.docx$/i.test(picked.name)) {
      setError("Please upload a Word file (.docx). If you have a .doc or a PDF, open it in Word, choose Save As, pick Word Document (.docx), and upload that.");
      return;
    }
    if (picked.size > MAX_BYTES) {
      setError(`${picked.name} is over 25 MB.`);
      return;
    }
    try {
      setStage({ kind: "uploading", percent: 0 });
      const { url } = await upload(`intake/${picked.name}`, picked, {
        access: "public",
        handleUploadUrl: "/api/intake/upload",
        contentType: DOCX_TYPE,
        onUploadProgress: ({ percentage }) => setStage({ kind: "uploading", percent: percentage }),
      });
      setStage({ kind: "counting" });
      const res = await fetch("/api/intake/count-pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; words?: number; error?: string } | null;
      if (!res.ok || !data?.ok || !data.words) {
        setManuscript(null, null);
        setError(data?.error ?? "We could not count the pages in that file. Please try again.");
        return;
      }
      setManuscript({ url, name: picked.name, size: picked.size, type: DOCX_TYPE, category: "manuscript" }, data.words);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "The upload did not finish. Please try again.");
    } finally {
      setStage({ kind: "idle" });
    }
  }

  return (
    <div className="space-y-3">
      {file && words > 0 ? (
        <div className="space-y-3">
          <div className="flex min-h-12 items-center gap-3 rounded-xl bg-input px-4 ring-1 ring-inset ring-input-border">
            <LuFileText className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.name}</span>
            <button
              type="button"
              onClick={() => setManuscript(null, null)}
              aria-label={`Remove ${file.name}`}
              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-subtle hover:text-foreground"
            >
              <LuX className="size-4" aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-xl bg-zone px-4 py-3">
            <span className="text-sm text-muted-foreground">
              <span className="font-mono tabular-nums text-foreground">{pagesLine(words, pages)}</span> × {formatNaira(ratePerPage)}
            </span>
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">{formatNaira(ratePerPage * pages)}</span>
          </div>
        </div>
      ) : (
        <label
          htmlFor="manuscript"
          className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl bg-input px-4 text-sm text-muted-foreground ring-1 ring-inset ring-input-border transition-colors hover:bg-elevated"
        >
          {busy ? <LuLoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden /> : <LuUpload className="size-4 shrink-0" aria-hidden />}
          <span>
            {stage.kind === "uploading"
              ? `Uploading… ${Math.round(stage.percent)}%`
              : stage.kind === "counting"
                ? "Counting your pages…"
                : "Upload your project (.docx)"}
          </span>
          <span className="ml-auto hidden text-xs text-subtle sm:block">Word file · up to 25 MB</span>
        </label>
      )}
      <input
        id="manuscript"
        ref={input}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="sr-only"
        disabled={busy}
        onChange={(e) => void onPick(e.target.files)}
      />
      {error || fieldError ? (
        <p role="alert" className="flex items-start gap-2 text-xs text-danger">
          <LuCircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error ?? fieldError}
        </p>
      ) : null}
    </div>
  );
}
