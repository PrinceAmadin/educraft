"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuFileText, LuLoaderCircle, LuPencil, LuRefreshCw } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { QA_CORRECTION_TEXT as T } from "@/lib/operations/qa-correction";

export interface QaChapterEdit {
  chapter: number;
  title: string;
  fileId: string;
}

/** Rebuilds the report from the approved chapters (the existing founder/COO route). Shared with the chapter panel. */
export async function rebuildReport(code: string): Promise<{ ok: boolean; text: string }> {
  try {
    const res = await fetch(`/api/admin/projects/${code}/report/rebuild`, { method: "POST" });
    const data = (await res.json().catch(() => null)) as { error?: string; message?: string; pending?: boolean; passed?: boolean } | null;
    if (!res.ok) return { ok: false, text: data?.error ?? "The rebuild did not start. Try again." };
    if (data?.pending) return { ok: true, text: data.message ?? "The rebuilt report is still being checked." };
    return data?.passed ? { ok: true, text: T.rebuilt } : { ok: false, text: T.rebuildFailed };
  } catch {
    return { ok: false, text: "The rebuild did not start. Check your connection and try again." };
  }
}

/**
 * Phase 5 on the QA page of a report built from chapters: correct a chapter without leaving QA, and the
 * report is out of date (QA approval closed) until it is rebuilt.
 */
export function QaCorrectionPanel({ projectCode, chapters, stale }: { projectCode: string; chapters: QaChapterEdit[]; stale: number[] }) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const [busy, setBusy] = React.useState(false);
  const [told, setTold] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function rebuild() {
    setBusy(true);
    setTold({ ok: true, text: "Rebuilding the report from the approved chapters…" });
    const r = await rebuildReport(code);
    setTold(r);
    setBusy(false);
    router.refresh();
  }

  return (
    <section className="space-y-3">
      {stale.length ? (
        <div className="space-y-3 rounded-2xl bg-gold/10 p-4" role="status">
          <p className="flex items-start gap-2 text-sm text-foreground">
            <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
            {T.banner(stale)}
          </p>
          <Button type="button" className="h-11" disabled={busy} onClick={() => void rebuild()}>
            {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuRefreshCw className="size-4" aria-hidden />}
            {T.rebuild}
          </Button>
        </div>
      ) : null}
      {told ? <p className={told.ok ? "text-[13px] text-muted-foreground" : "text-[13px] text-danger"} aria-live="polite">{told.text}</p> : null}
      <details>
        <summary className="cursor-pointer text-sm font-semibold text-foreground">{T.editChapter}</summary>
        <p className="mt-2 text-[13px] text-muted-foreground">{T.editHint}</p>
        <ul className="mt-2 space-y-0.5">
          {chapters.map((c) => (
            <li key={c.chapter}>
              <Link href={`/admin/projects/${code}/edit/${c.fileId}?from=qa`} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-foreground hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none">
                <LuPencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                {c.title}
              </Link>
            </li>
          ))}
          <li>
            <Link href={`/admin/projects/${code}?tab=report`} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-foreground hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none">
              <LuFileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              {T.frontPages}
            </Link>
          </li>
        </ul>
      </details>
    </section>
  );
}
