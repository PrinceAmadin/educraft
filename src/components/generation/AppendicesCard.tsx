"use client";

import * as React from "react";
import { LuFileStack, LuLoaderCircle, LuPencil, LuRefreshCw, LuTriangleAlert, LuUndo2, LuX } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AppendicesView, AppendixCardItem } from "@/lib/services/report-appendices";
import { cn, formatDateTime } from "@/lib/utils";

const POLL_MS = 4000;
const POLL_LIMIT_MS = 5 * 60_000;

const SOURCE_LABEL: Record<AppendixCardItem["source"], string> = {
  questionnaire: "The approved questionnaire",
  carried: "From the files sent at a data pause, as they are",
  written: "Written by HQ from the approved chapters",
};

/**
 * The appendix writer (10 Dec 2026): every appendix the complete report carries after the references,
 * lettered as it prints them, on the Report tab for the founder and the COO. The quality check writes
 * HQ's own appendices by itself before it scores the report; here they are read, corrected by hand
 * (kept by every later automatic run), written again, or taken out of the report.
 */
export function AppendicesCard({ initial, endpoint }: { initial: AppendicesView; endpoint: string }) {
  const [view, setView] = React.useState(initial);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState(false);
  const [writing, setWriting] = React.useState(false);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function refresh(): Promise<AppendicesView | null> {
    const res = await fetch(endpoint, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return null;
    const next = (await res.json()) as AppendicesView;
    setView(next);
    return next;
  }

  async function patch(body: Record<string, unknown>): Promise<boolean> {
    setError(null);
    const res = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = await res?.json().catch(() => null);
    if (!res?.ok) {
      setError(json?.error ?? "That didn't work. Try again.");
      return false;
    }
    setView(json as AppendicesView);
    return true;
  }

  async function toggle(item: AppendixCardItem) {
    setBusyKey(item.key);
    await patch({ action: "include", key: item.key, included: !item.included });
    setBusyKey(null);
  }

  async function write() {
    setConfirm(false);
    setError(null);
    setWriting(true);
    const before = view.written?.at ?? null;
    try {
      const res = await fetch(endpoint, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error ?? "That didn't work. Try again.");
        setWriting(false);
        return;
      }
      const started = Date.now();
      while (Date.now() - started < POLL_LIMIT_MS) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const next = await refresh();
        if (next?.written && next.written.at !== before) {
          setWriting(false);
          return;
        }
      }
      setError("The appendices are taking longer than usual. Reload this tab in a minute to see them.");
    } catch {
      setError("Could not reach EduCraft. Check your connection and try again.");
    }
    setWriting(false);
  }

  if (!view.applies) return null;
  const canWrite = view.chaptersReady && view.writtenKinds.length > 0 && !view.ownBack;

  return (
    <section className="space-y-5 rounded-2xl bg-zone p-4 sm:p-6" aria-labelledby="appendices-heading">
      <div className="space-y-1.5">
        <p className="eyebrow flex items-center gap-2 text-primary">
          <LuFileStack className="size-4" aria-hidden />
          Appendices
        </p>
        <h2 id="appendices-heading" className="text-lg font-semibold tracking-tight text-foreground">
          {view.ownBack ? "Your own supplementary pages" : view.items.length ? `${view.items.filter((i) => i.included).length} after the references` : "No appendices yet"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {view.ownBack
            ? "They are put in after the references as uploaded, and HQ adds no appendices of its own."
            : view.written
              ? view.written.editedByHand
                ? `Edited by hand${view.written.editedBy ? ` by ${view.written.editedBy}` : ""}${view.written.editedAt ? ` on ${formatDateTime(view.written.editedAt)}` : ""}. The quality check keeps this text; only Write again replaces it.`
                : `HQ's appendices were written ${formatDateTime(view.written.at)} from the approved chapters. The quality check writes them again when the chapters change.`
              : "The quality check writes HQ's appendices before it scores the report. Files sent at a data pause are added as they are."}
        </p>
      </div>

      {view.notes.length || view.failed.length ? (
        <ul className="space-y-2 text-sm">
          {view.failed.map((f) => (
            <li key={f.kind} className="flex items-start gap-2 text-gold">
              <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {f.title} could not be written: {f.problems.join(" ")} Write again, or leave it out.
              </span>
            </li>
          ))}
          {view.notes.map((n) => (
            <li key={n} className="text-muted-foreground">
              {n}
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      {view.items.length ? (
        <ol className="space-y-3">
          {view.items.map((item) =>
            editing === item.key && item.body !== null ? (
              <li key={item.key}>
                <EditAppendix
                  item={item}
                  onCancel={() => setEditing(null)}
                  onSave={async (title, body) => {
                    if (await patch({ action: "edit", kind: item.kind, title, body })) setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={item.key} className={cn("space-y-2 rounded-xl bg-card p-3 shadow-soft sm:p-4", !item.included && "opacity-70")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      {item.letter ? <span className="font-mono">Appendix {item.letter}: </span> : <span className="text-muted-foreground">Left out: </span>}
                      {item.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {SOURCE_LABEL[item.source]}
                      {item.fileNames.length ? ` (${item.fileNames.join(", ")})` : ""}
                    </p>
                  </div>
                  {item.source !== "questionnaire" ? (
                    <div className="flex flex-wrap gap-2">
                      {item.body !== null ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => setEditing(item.key)} disabled={writing}>
                          <LuPencil aria-hidden />
                          Edit
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" variant="ghost" onClick={() => void toggle(item)} disabled={busyKey === item.key || writing}>
                        {busyKey === item.key ? <LuLoaderCircle className="animate-spin" aria-hidden /> : item.included ? <LuX aria-hidden /> : <LuUndo2 aria-hidden />}
                        {item.included ? "Leave out" : "Put back"}
                      </Button>
                    </div>
                  ) : null}
                </div>
                {item.kind === "SOURCE_CODE" && item.source === "written" ? (
                  <p className="text-xs text-gold">The client sent no program code, so HQ wrote the key modules Chapters 3 and 4 describe. Check it against the system before the report goes out.</p>
                ) : null}
                {item.untraced.length ? (
                  <p className="text-xs text-gold">
                    These figures are not in the chapters: <span className="font-mono">{item.untraced.slice(0, 12).join(", ")}</span>
                    {item.untraced.length > 12 ? "…" : ""}. Check them.
                  </p>
                ) : null}
                {item.body !== null ? (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-xs font-medium text-primary">Read it</summary>
                    <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zone p-3 font-sans text-sm text-foreground">{item.body}</pre>
                  </details>
                ) : null}
              </li>
            ),
          )}
        </ol>
      ) : null}

      {confirm ? (
        <div className="space-y-3 rounded-xl bg-card p-3 shadow-soft" role="group" aria-label="Confirm writing the appendices">
          <p className="text-sm text-foreground">
            This writes HQ&apos;s appendices again from the approved chapters
            {view.written?.editedByHand ? " and replaces the text edited by hand" : ""}. It spends Claude credits (about ₦300).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => void write()}>
              <LuRefreshCw aria-hidden />
              Write again
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : canWrite ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant={view.written ? "ghost" : "default"} onClick={() => setConfirm(true)} disabled={writing}>
            {writing ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuRefreshCw aria-hidden />}
            {writing ? "Writing…" : view.written ? "Write again" : "Write now"}
          </Button>
          {writing ? <p className="text-xs text-muted-foreground">This takes a minute or two.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

function EditAppendix({ item, onCancel, onSave }: { item: AppendixCardItem; onCancel: () => void; onSave: (title: string, body: string) => Promise<void> }) {
  const [title, setTitle] = React.useState(item.title);
  const [body, setBody] = React.useState(item.body ?? "");
  const [saving, setSaving] = React.useState(false);
  return (
    <form
      className="space-y-3 rounded-xl bg-card p-3 shadow-soft sm:p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(title, body);
        setSaving(false);
      }}
    >
      <label className="block space-y-1.5">
        <span className="meta-label">Title</span>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
      </label>
      <label className="block space-y-1.5">
        <span className="meta-label">Text</span>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={16} className="font-mono text-sm" required />
      </label>
      <p className="text-xs text-muted-foreground">
        A blank line starts a new paragraph. &quot;## &quot; starts a sub-heading, &quot;- &quot; a bullet, &quot;1. &quot; a numbered item. A table is rows of cells between | bars, with &quot;Table: caption&quot; on the line before. Code goes between lines of three backticks.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
