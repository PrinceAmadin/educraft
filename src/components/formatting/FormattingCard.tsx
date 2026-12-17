"use client";

import * as React from "react";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { useRouter } from "next/navigation";
import { LuChevronDown, LuCircleAlert, LuCircleCheck, LuDownload, LuInfo, LuLoaderCircle, LuRefreshCw, LuSend, LuWandSparkles } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm";
import { IssueList } from "@/components/formatting/IssueList";
import { formatDateTime } from "@/lib/utils";
import { ChangesPanel, ReferencesPanel, WritingPanel } from "@/components/formatting/EditingPanel";
import type { FormattingView, ResultView, RuleLine } from "@/lib/formatting/run";
import { useRefreshWhen } from "@/components/generation/RunProgress";

const TEXT = {
  heading: "Formatting",
  intro:
    "HQ formats the client's own Word file: the layout only, never the words. Download the copy, finish what is listed in Word, and upload it under Documents. An upload is taken only when every required rule passes and the client's words are unchanged.",
  editHeading: "Editing & formatting",
  editIntro:
    "Work on the client's own Word file in this order: format it, let HQ correct the writing, look up the references, then download the copy, finish what is listed in Word and upload it under Documents. The words may change on this service, so every upload is compared with the client's file and you are shown what changed.",
  file: "The client's file",
  noFile: "There is no Word file (.docx) from the client on this order. Ask them for it.",
  format: "Format the file",
  again: "Format again",
  download: "Download formatted copy",
  submit: "Send this copy to QA",
  confirmSubmit: {
    title: "Send HQ's copy to QA as it is?",
    description: "Look through it in Word first. Every required rule passes, but only a person can see whether a page looks right.",
    confirmLabel: "Send to QA",
  },
  copy: "HQ's formatted copy",
  upload: "The last finished file checked",
  accepted: "Accepted.",
  refused: "Not taken: correct the rules below and upload again.",
  editPass: "Every required rule passes: the layout, the writing and the references.",
  allPass: (n: number) => `Every required rule passes. ${n.toLocaleString("en-NG")} words compared with the client's file, none changed.`,
  allLetThrough: "Nothing stops this file: every required rule passes or was let through.",
  uploadAgain: "Nothing stops this file now: upload it again under Documents.",
  blocking: (n: number) => `${n} required rule${n === 1 ? "" : "s"} not met`,
  advisory: (n: number) => `${n} more to know about`,
  advisoryHint: "These do not stop the order: only the client can settle them, or the founder has let them through.",
  todo: "To finish by hand",
  done: "What HQ did",
  editCopy: "HQ's edited and formatted copy",
  editDownload: "Download the copy",
  editIssues: "What the client will be told",
  issues: "What the client will be told, free",
  noIssues: "Nothing to tell the client about the writing.",
  more: (n: number) => `and ${n} more place${n === 1 ? "" : "s"}`,
  waive: "Let this rule through",
  waiveReason: "Why, on this order (kept on the project)",
  waiveSave: "Let it through",
  waived: "Let through by the founder",
  unwaive: "Apply again",
  loadError: "The formatting could not be loaded.",
} as const;

type Response = FormattingView & { founder: boolean };
type Waive = (id: string, reason: string) => Promise<void>;

function Rule({ rule, blocking = false, onWaive }: { rule: RuleLine; blocking?: boolean; onWaive?: Waive }) {
  const [open, setOpen] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <li className="py-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-11 w-full items-start gap-2 text-left">
        {blocking ? <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> : <LuInfo className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">{rule.title}</span>
          <span className="block text-sm text-muted-foreground">{rule.fix ?? rule.summary}</span>
        </span>
        <LuChevronDown className={`mt-1 size-4 shrink-0 text-subtle transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div className="mt-1 space-y-3 pl-6 text-sm">
          <ul className="space-y-2">
            {rule.places.map((p, i) => (
              <li key={i} className="break-words text-muted-foreground">
                {p.chapter ? `Chapter ${p.chapter}: ` : ""}
                {p.message}
                {p.quote ? <span className="block text-foreground">&ldquo;{p.quote}&rdquo;</span> : null}
              </li>
            ))}
            {rule.count > rule.places.length ? <li className="text-subtle">{TEXT.more(rule.count - rule.places.length)}</li> : null}
          </ul>
          {onWaive && asking ? (
            <div className="max-w-xl space-y-2">
              <label htmlFor={`waive-${rule.id}`} className="text-sm font-medium text-foreground">
                {TEXT.waiveReason}
              </label>
              <Textarea id={`waive-${rule.id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button type="button" variant="outline" className="min-h-11" disabled={reason.trim().length < 5} onClick={() => void onWaive(rule.id, reason.trim())}>
                {TEXT.waiveSave}
              </Button>
            </div>
          ) : onWaive ? (
            <Button type="button" variant="ghost" className="min-h-11 px-0" onClick={() => setAsking(true)}>
              {TEXT.waive}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Result({ result, onWaive, editing, letThrough }: { result: ResultView; onWaive?: Waive; editing: boolean; letThrough: FormattingView["waived"] }) {
  const [more, setMore] = React.useState(false);
  return (
    <div className="max-w-3xl space-y-3">
      {result.blocking.length === 0 ? (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <LuCircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          {letThrough.some((w) => result.advisory.some((r) => r.id === w.id)) ? TEXT.allLetThrough : editing ? TEXT.editPass : TEXT.allPass(result.words)}
        </p>
      ) : (
        <div>
          <p className="text-sm font-medium text-danger">{TEXT.blocking(result.blocking.length)}</p>
          <ul className="divide-y divide-border/60">
            {result.blocking.map((r) => (
              <Rule key={r.id} rule={r} blocking onWaive={onWaive} />
            ))}
          </ul>
        </div>
      )}
      {result.advisory.length ? (
        <div>
          <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            {TEXT.advisory(result.advisory.length)}
            <LuChevronDown className={`size-4 transition-transform ${more ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {more ? (
            <>
              <p className="text-xs text-muted-foreground">{TEXT.advisoryHint}</p>
              <ul className="divide-y divide-border/60">
                {result.advisory.map((r) => (
                  <Rule key={r.id} rule={r} />
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The formatting tab, for both services: HQ's copy of the client's file, what is left to do, and the check of the finished one. */
export function FormattingCard({ endpoint }: { endpoint: string }) {
  const confirm = useConfirm();
  const router = useRouter();
  const [data, setData] = React.useState<Response | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [file, setFile] = React.useState("");

  // A file formatted, edited or uploaded changes what comes next, at the top of the page.
  useRefreshWhen(data ? [data.edit?.status, Boolean(data.draft), data.upload?.at].join() : null);

  React.useEffect(() => {
    let live = true;
    fetch(endpoint, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => ({})) }))
      .then(({ ok, json }) => {
        if (!live) return;
        if (ok) setData(json as Response);
        else setError(json.error ?? TEXT.loadError);
      })
      .catch(() => live && setError(TEXT.loadError));
    return () => {
      live = false;
    };
  }, [endpoint]);

  // While the writing is being edited, the tab follows it.
  const running = data?.edit?.status === "RUNNING";
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      fetch(endpoint, { cache: "no-store" })
        .then(async (res) => (res.ok ? setData((await res.json()) as Response) : undefined))
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(t);
  }, [endpoint, running]);

  async function post(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (res.ok) setData(json as Response);
      else setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      if (res.ok && label === "submit") router.refresh();
    } catch {
      setError("No connection. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const spin = (label: string, icon: React.ReactNode) => (busy === label ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : icon);
  const waive: Waive | undefined = data?.founder ? (ruleId, reason) => post({ action: "waive", ruleId, reason }, "waive") : undefined;
  const editing = data?.tier === "EDIT_AND_FORMAT";
  const picked = file || data?.sourceFileId || data?.files[0]?.id || "";
  const issues = (data?.upload ?? data?.draft)?.issues ?? [];

  return (
    <div className="space-y-8">
      {/* Which service this is comes with the data: the other one's text would be wrong. */}
      {data ? (
        <div>
          <h2 className="text-[15px] font-semibold text-foreground">{editing ? TEXT.editHeading : TEXT.heading}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{editing ? TEXT.editIntro : TEXT.intro}</p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      {!data ? (
        error ? null : <div className="h-40 animate-pulse rounded-2xl bg-zone" role="status" aria-label="Loading" />
      ) : data.files.length === 0 ? (
        <p className="rounded-2xl bg-zone p-5 text-sm text-foreground">{TEXT.noFile}</p>
      ) : (
        <>
          <section className="max-w-xl space-y-3">
            {data.files.length > 1 ? (
              <div className="space-y-1.5">
                <label htmlFor="fmt-file" className="text-sm font-medium text-foreground">
                  {TEXT.file}
                </label>
                <Select id="fmt-file" value={picked} onChange={(e) => setFile(e.target.value)} className="min-h-12">
                  {data.files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.fileName}
                      {f.billed ? " (the file they paid for)" : ""}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <p className="break-words text-sm text-muted-foreground">
                {TEXT.file}: <span className="text-foreground">{data.files[0].fileName}</span>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {data.draft ? (
                <>
                <ViewLink href={`${endpoint}/docx`} title={data.files[0]?.fileName ?? "Formatted document"} className={buttonVariants({ variant: "outline", className: "min-h-11" })} />
                <DownloadLink href={`${endpoint}/docx`} className={buttonVariants({ className: "min-h-11" })}>
                  <LuDownload className="size-4" aria-hidden />
                  {editing ? TEXT.editDownload : TEXT.download}
                </DownloadLink>
                </>
              ) : null}
              <Button
                type="button"
                variant={data.draft ? "outline" : "default"}
                className="min-h-11"
                disabled={busy !== null || running}
                onClick={() => void post({ action: "format", fileId: picked }, "format")}
              >
                {spin("format", data.draft ? <LuRefreshCw className="size-4" aria-hidden /> : <LuWandSparkles className="size-4" aria-hidden />)}
                {data.draft ? TEXT.again : TEXT.format}
              </Button>
            </div>
          </section>

          {data.edit && data.draft ? <WritingPanel edit={data.edit} busy={busy} founder={data.founder} post={post} /> : null}

          {data.upload ? (
            <section className="space-y-3">
              <div>
                <h3 className="text-[15px] font-semibold text-foreground">{TEXT.upload}</h3>
                <p className="break-words text-sm text-muted-foreground">
                  {data.upload.fileName}, {formatDateTime(data.upload.at)}. {data.upload.accepted ? TEXT.accepted : data.upload.blocking.length ? TEXT.refused : TEXT.uploadAgain}
                </p>
              </div>
              <Result result={data.upload} onWaive={waive} editing={editing} letThrough={data.waived} />
              {data.upload.changes ? <ChangesPanel changes={data.upload.changes} paragraphs /> : null}
            </section>
          ) : null}

          {data.draft ? (
            <section className="space-y-4">
              <div>
                <h3 className="text-[15px] font-semibold text-foreground">{editing ? TEXT.editCopy : TEXT.copy}</h3>
                <p className="text-sm text-muted-foreground">{formatDateTime(data.draft.at)}</p>
              </div>
              <Result result={data.draft} onWaive={waive} editing={editing} letThrough={data.waived} />
              {data.draft.changes && data.edit?.edits.length ? <ChangesPanel changes={data.draft.changes} paragraphs={false} /> : null}
              {data.draft.todo.length ? (
                <div className="max-w-3xl rounded-2xl bg-gold/10 p-4">
                  <p className="text-sm font-semibold text-foreground">{TEXT.todo}</p>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-foreground">
                    {data.draft.todo.map((t) => (
                      <li key={t} className="break-words">
                        {t}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {!data.upload?.accepted ? (
                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy !== null || !data.canSubmit}
                    onClick={async () => {
                      if (await confirm(TEXT.confirmSubmit)) await post({ action: "submit" }, "submit");
                    }}
                  >
                    {spin("submit", <LuSend className="size-4" aria-hidden />)}
                    {TEXT.submit}
                  </Button>
                  {data.submitClosed ? <p className="text-sm text-muted-foreground">{data.submitClosed}</p> : null}
                </div>
              ) : null}
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                  {TEXT.done}
                  <LuChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {data.draft.done.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </details>
            </section>
          ) : null}

          {data.edit && data.draft ? <ReferencesPanel edit={data.edit} busy={busy} post={post} /> : null}

          {data.waived.length ? (
            <section>
              <h3 className="text-[15px] font-semibold text-foreground">{TEXT.waived}</h3>
              <ul className="mt-2 space-y-3 text-sm">
                {data.waived.map((w) => (
                  <li key={w.id}>
                    <p className="text-foreground">{w.title}</p>
                    <p className="break-words text-muted-foreground">
                      {w.reason} ({formatDateTime(w.at)})
                    </p>
                    {data.founder ? (
                      <Button type="button" variant="ghost" className="min-h-11 px-0" disabled={busy !== null} onClick={() => void post({ action: "waive", ruleId: w.id, reason: null }, "waive")}>
                        {TEXT.unwaive}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {data.draft ? (
            <section className="max-w-3xl space-y-3">
              <h3 className="text-[15px] font-semibold text-foreground">{editing ? TEXT.editIssues : TEXT.issues}</h3>
              {issues.length ? <IssueList issues={issues} /> : <p className="text-sm text-muted-foreground">{TEXT.noIssues}</p>}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
