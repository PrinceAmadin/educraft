"use client";

import { DownloadLink } from "@/components/shared/DownloadLink";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { HqDraftEditLink } from "@/components/documents/editor/HqDraftEditLink";
import * as React from "react";
import { LuChevronDown, LuCircleAlert, LuCircleCheck, LuDownload, LuFileText, LuLoaderCircle, LuPenLine, LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SendDraft } from "@/components/projects/handoff/SendDraft";
import { stopsSending, type HandInState } from "@/lib/operations/hand-in";
import { useConfirm } from "@/components/ui/confirm";
import { Select } from "@/components/ui/select";
import { CheckboxRow } from "@/components/forms/CheckboxRow";
import { JOURNAL_TEXT } from "@/lib/publication/journal-rules";
import { formatDateTime } from "@/lib/utils";
import type { PaperView } from "@/lib/publication/paper-run";
import { RepairStatus } from "@/components/repair/RepairStatus";
import type { PaperCheck } from "@/lib/publication/paper-rules";
import { RunProgress, useRefreshWhen } from "@/components/generation/RunProgress";

/** Every sentence on this card, for the founder to read in one place. */
export const PAPERS_CARD_TEXT = {
  heading: "Journal papers",
  intro: "Each paper is written from the client's report by one Claude run, then checked: the abstract and keywords, the five sections, no report wording, every number traced to the report, every citation on the reference list and the 73 formatting rules. Read it, then send it to QA from here, or correct it in Word and upload your version. Once QA approves it, it goes to the client.",
  focusLabel: "Focus (optional)",
  focusHint: "Leave blank and the paper takes the strongest focus the report supports. Later papers are told the earlier ones' focus, so they never overlap.",
  journalLabel: "Journal",
  journalHint: "The paper is written, checked and laid out to this journal's rules. Choose it before writing: changing it later means writing the paper again.",
  journalNotReady: "rules to confirm",
  highlights: "Highlights (send these as a separate file)",
  write: (n: number) => `Write paper ${n}`,
  confirmWrite: (n: number) => ({
    title: `Write paper ${n} now?`,
    description: "This spends Claude credits: about ₦500 to ₦1,000, depending on the length of the report. It usually takes two to four minutes and runs on the server, so you can leave the page.",
    confirmLabel: "Write it",
  }),
  confirmRewrite: (n: number) => ({
    title: `Write paper ${n} again?`,
    description: "The paper written now is replaced, and the credits are spent again. Do this when the focus or the checks call for it, not to tidy wording: correct small things in Word.",
    confirmLabel: "Write it again",
  }),
  planning: "Reading the report and planning the paper",
  writing: (part: number, parts: number) => `Writing part ${Math.min(part + 1, parts)} of ${parts}`,
  stopped: "The run went quiet. It carries on by itself when this tab is open.",
  failed: "The paper stopped before it was finished.",
  failedSpecialist: "The office has been told and will start it again. You will be told when there is a draft to read.",
  attempt: (n: number, part: boolean) => (part ? `Writing this part again, attempt ${n}.` : `Planning again, attempt ${n}. The last plan had a fault HQ could not fix by itself.`),
  tryAgain: "Try again",
  download: "Download .docx",
  checkAgain: "Check again",
  writeAgain: "Write again",
  source: "Written from",
  focus: "Focus",
  cost: (naira: number) => `Claude cost so far: ₦${naira.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
  checks: (s: { failed: number; warned: number; passed: number }) =>
    s.failed ? `${s.failed} check(s) to fix before release, ${s.warned} to look at` : s.warned ? `All checks pass; ${s.warned} to look at` : "Every check passes",
  notes: "Notes from the build",
  loadError: "The papers could not be loaded.",
  specialistIntro: "Press Write paper and EduCraft drafts the paper from the client's report (on the Brief tab). It runs on the server, so you can leave the page. When it is written, read it against the report: send it to QA from here if it is right, or correct it in Word and upload your version.",
  specialistConfirm: (n: number) => ({
    title: `Write paper ${n} now?`,
    description: "EduCraft drafts the paper from the client's report. It usually takes two to four minutes and runs on the server, so you can leave the page.",
    confirmLabel: "Write it",
  }),
  askCoo: "To write this paper again, ask the COO.",
  credit: (c: { remainingNaira: number; remainingUsd: number; percentRemaining: number }) =>
    `Claude credit left: ₦${Math.round(c.remainingNaira).toLocaleString("en-NG")} ($${c.remainingUsd.toFixed(2)}, ${c.percentRemaining}%). A paper costs about ₦500 to ₦1,000.`,
  creditUnset: "Claude credit left: not set. Enter the balance on Finance > AI usage to track it here.",
} as const;

type Credit = { remainingUsd: number; remainingNaira: number; percentRemaining: number; level: "ok" | "low" | "critical" };
type JournalOption = { id: string; name: string; missing: string[] };
type Response = { papers: PaperView[]; ordered: number; journals: JournalOption[]; handIn?: Record<number, HandInState>; showCost?: boolean; credit?: Credit | null };

const ACTIVE = new Set(["PENDING", "PLANNING", "WRITING"]);

function StatusIcon({ status }: { status: PaperCheck["status"] }) {
  if (status === "PASS") return <LuCircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />;
  if (status === "WARN") return <LuTriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />;
  return <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />;
}

function CheckRow({ check }: { check: PaperCheck }) {
  const [open, setOpen] = React.useState(check.status === "FAIL");
  const expandable = check.details.length > 0;
  return (
    <li className="py-2">
      <button
        type="button"
        className="flex w-full items-start gap-2 text-left disabled:cursor-default"
        onClick={() => setOpen((o) => !o)}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
      >
        <StatusIcon status={check.status} />
        <span className="min-w-0 flex-1">
          <span className="text-sm font-medium text-foreground">{check.title}</span>
          <span className="block text-sm text-muted-foreground">{check.summary}</span>
        </span>
        {expandable ? <LuChevronDown className={`mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden /> : null}
      </button>
      {open && expandable ? (
        <ul className="mt-2 space-y-1 pl-6 text-sm text-muted-foreground">
          {check.details.map((d, i) => (
            <li key={i} className="break-words">
              {d}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The author's approval, recorded by staff: needed before the paper can be released. */
function AuthorApprovalForm({ view, busy, onSave }: { view: PaperView; busy: boolean; onSave: (body: { author: string; how: string; readIt: boolean; aiUse: boolean }) => Promise<void> }) {
  const T = JOURNAL_TEXT.approval;
  const [form, setForm] = React.useState({ author: "", how: "", readIt: false, aiUse: false });
  if (view.approval) {
    return (
      <p className="flex items-start gap-2 text-sm text-foreground">
        <LuCircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        <span>
          {T.done(view.approval)} Recorded by {view.approval.recordedBy}, {formatDateTime(view.approval.at)}.
        </span>
      </p>
    );
  }
  const n = view.paper;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(form);
      }}
    >
      <div>
        <h4 className="text-sm font-semibold text-foreground">{T.heading}</h4>
        <p className="text-sm text-muted-foreground">{T.intro}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`approver-${n}`} className="text-sm font-medium text-foreground">
            Author who approved it
          </label>
          <Input id={`approver-${n}`} value={form.author} onChange={(e) => setForm((f) => ({ ...f, author: e.target.value }))} required minLength={3} maxLength={160} className="min-h-[48px]" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`approved-how-${n}`} className="text-sm font-medium text-foreground">
            How they told you
          </label>
          <Input id={`approved-how-${n}`} value={form.how} onChange={(e) => setForm((f) => ({ ...f, how: e.target.value }))} required minLength={3} maxLength={200} placeholder="WhatsApp message, 20 January" className="min-h-[48px]" />
        </div>
      </div>
      <CheckboxRow checked={form.readIt} onChange={(e) => setForm((f) => ({ ...f, readIt: e.target.checked }))} required>
        {T.readIt}
      </CheckboxRow>
      <CheckboxRow checked={form.aiUse} onChange={(e) => setForm((f) => ({ ...f, aiUse: e.target.checked }))} required>
        {T.aiUse}
      </CheckboxRow>
      <Button type="submit" variant="outline" disabled={busy} className="min-h-[48px]">
        {busy ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuCircleCheck className="h-4 w-4" aria-hidden />}
        Record the approval
      </Button>
    </form>
  );
}

function PaperBlock({ view, endpoint, projectCode, handIn, onChange, specialist, showCost, journals }: { projectCode: string; handIn: HandInState | undefined; view: PaperView; endpoint: string; onChange: () => void; specialist: boolean; showCost: boolean; journals: JournalOption[] }) {
  const confirm = useConfirm();
  const [focus, setFocus] = React.useState(view.requestedFocus ?? "");
  const [journalId, setJournalId] = React.useState(view.journal?.id && journals.some((j) => j.id === view.journal!.id) ? view.journal.id : "");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const n = view.paper;
  const running = ACTIVE.has(view.status);

  async function post(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      onChange();
    } finally {
      setBusy(null);
    }
  }

  async function write(replace: boolean) {
    const ok = await confirm(replace ? PAPERS_CARD_TEXT.confirmRewrite(n) : specialist && !showCost ? PAPERS_CARD_TEXT.specialistConfirm(n) : PAPERS_CARD_TEXT.confirmWrite(n));
    if (ok) await post({ action: "start", paper: n, focus: focus.trim() || null, journalId: journalId || null, replace }, "write");
  }

  return (
    <section className="space-y-4 py-6 first:pt-0" aria-labelledby={`paper-${n}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="meta-label">Paper {n}</p>
          <h3 id={`paper-${n}`} className="text-base font-semibold text-foreground">
            {view.title ?? (view.status === "NOT_STARTED" ? "Not written yet" : PAPERS_CARD_TEXT.planning)}
          </h3>
        </div>
        {view.status === "COMPLETED" ? (
          <div className="flex flex-wrap gap-2">
            <ViewLink href={`${endpoint}/${n}/docx`} title={view.title ?? `Paper ${n}`} className={buttonVariants({ size: "sm", variant: "outline" })} />
            <HqDraftEditLink side={specialist ? "worker" : "admin"} projectCode={projectCode} draft={`paper-${n}`} className={buttonVariants({ size: "sm", variant: "outline" })} />
            <DownloadLink href={`${endpoint}/${n}/docx`} className={buttonVariants({ size: "sm" })}>
              <LuDownload className="h-4 w-4" aria-hidden />
              {PAPERS_CARD_TEXT.download}
            </DownloadLink>
            <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => post({ action: "recheck", paper: n }, "recheck")}>
              {busy === "recheck" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuRefreshCw className="h-4 w-4" aria-hidden />}
              {PAPERS_CARD_TEXT.checkAgain}
            </Button>
          </div>
        ) : null}
      </div>

      {view.status === "COMPLETED" ? (
        <RepairStatus log={view.repair} fixable={view.fixable} canFix={!specialist} showCost={showCost} onPoll={onChange} onFix={() => post({ action: "repair", paper: n }, "repair")} />
      ) : null}

      {view.timing ? (
        <RunProgress
          timing={view.timing}
          stages={[PAPERS_CARD_TEXT.planning, ...Array.from({ length: view.status === "WRITING" ? view.partCount : 0 }, (_, i) => PAPERS_CARD_TEXT.writing(i, view.partCount))]}
          current={view.status === "WRITING" ? 1 + view.partCursor : 0}
          note={view.stopped ? PAPERS_CARD_TEXT.stopped : null}
          warn={view.timing.attempt > 1 ? PAPERS_CARD_TEXT.attempt(view.timing.attempt, view.status === "WRITING") : null}
        />
      ) : null}

      {view.status === "FAILED" ? (
        <p className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {PAPERS_CARD_TEXT.failed} {specialist ? PAPERS_CARD_TEXT.failedSpecialist : view.lastError}
          </span>
        </p>
      ) : null}
      {running && view.lastError && !specialist ? <p className="text-xs text-muted-foreground">{view.lastError}</p> : null}

      {view.focus || view.sourceLabel || view.journal ? (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          {view.sourceLabel ? (
            <>
              <dt className="meta-label">{PAPERS_CARD_TEXT.source}</dt>
              <dd className="min-w-0 break-words text-foreground">{view.sourceLabel}</dd>
            </>
          ) : null}
          {view.journal ? (
            <>
              <dt className="meta-label">{PAPERS_CARD_TEXT.journalLabel}</dt>
              <dd className="min-w-0 text-foreground">{view.journal.id ? view.journal.name : JOURNAL_TEXT.general}</dd>
            </>
          ) : null}
          {view.focus ? (
            <>
              <dt className="meta-label">{PAPERS_CARD_TEXT.focus}</dt>
              <dd className="min-w-0 text-foreground">{view.focus}</dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {view.status === "COMPLETED" && view.checks ? (
        <SendDraft
          side={specialist ? "worker" : "admin"}
          projectCode={projectCode}
          draft={{ kind: "paper", number: n }}
          handIn={handIn}
          failed={view.checks.items.filter(stopsSending).length}
          toQa
          against="the client's report"
          onSent={onChange}
        />
      ) : null}

      {view.checks && view.summary ? (
        <div className="rounded-xl bg-zone p-4">
          <p className="text-sm font-medium text-foreground">{PAPERS_CARD_TEXT.checks(view.summary)}</p>
          <ul className="mt-1 divide-y divide-border/60">
            {view.checks.items.map((c) => (
              <CheckRow key={c.id} check={c} />
            ))}
          </ul>
          {view.checks.notes.length ? (
            <details className="mt-3 text-sm text-muted-foreground">
              <summary className="cursor-pointer">{PAPERS_CARD_TEXT.notes}</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {view.checks.notes.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {view.highlights.length && view.status === "COMPLETED" ? (
        <div className="text-sm">
          <p className="font-medium text-foreground">{PAPERS_CARD_TEXT.highlights}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
            {view.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {view.status === "COMPLETED" && view.journal && (!specialist || view.approval) ? (
        <AuthorApprovalForm view={view} busy={busy === "approve"} onSave={(body) => post({ action: "approve", paper: n, ...body }, "approve")} />
      ) : null}

      {!running && specialist && view.status === "COMPLETED" ? <p className="text-sm text-muted-foreground">{PAPERS_CARD_TEXT.askCoo}</p> : null}

      {!running && (!specialist || view.status === "NOT_STARTED") ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor={`journal-${n}`} className="text-sm font-medium text-foreground">
              {PAPERS_CARD_TEXT.journalLabel}
            </label>
            <Select id={`journal-${n}`} value={journalId} onChange={(e) => setJournalId(e.target.value)}>
              <option value="">{JOURNAL_TEXT.general}</option>
              {journals.map((j) => (
                <option key={j.id} value={j.id} disabled={j.missing.length > 0}>
                  {j.name}
                  {j.missing.length ? ` (${PAPERS_CARD_TEXT.journalNotReady})` : ""}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">{PAPERS_CARD_TEXT.journalHint}</p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`focus-${n}`} className="text-sm font-medium text-foreground">
              {PAPERS_CARD_TEXT.focusLabel}
            </label>
            <Input id={`focus-${n}`} value={focus} onChange={(e) => setFocus(e.target.value)} maxLength={600} className="min-h-[48px]" />
            <p className="text-xs text-muted-foreground">{PAPERS_CARD_TEXT.focusHint}</p>
          </div>
          <Button
            variant={view.status === "NOT_STARTED" ? "default" : "outline"}
            disabled={Boolean(busy)}
            onClick={() => write(view.status !== "NOT_STARTED")}
            className="min-h-[48px]"
          >
            {busy === "write" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuPenLine className="h-4 w-4" aria-hidden />}
            {view.status === "NOT_STARTED" ? PAPERS_CARD_TEXT.write(n) : view.status === "FAILED" ? PAPERS_CARD_TEXT.tryAgain : PAPERS_CARD_TEXT.writeAgain}
          </Button>
        </div>
      ) : null}

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {view.costNaira > 0 ? <p className="text-xs text-muted-foreground">{PAPERS_CARD_TEXT.cost(view.costNaira)}</p> : null}
      {view.completedAt ? <p className="text-xs text-muted-foreground">Written {formatDateTime(view.completedAt)}</p> : null}
    </section>
  );
}

/** The Papers tab of a publication order: write, follow, check and download each paper. */
export function PapersCard({ endpoint, projectCode, specialist = false }: { endpoint: string; projectCode: string; specialist?: boolean }) {
  const [data, setData] = React.useState<Response | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? PAPERS_CARD_TEXT.loadError);
        return;
      }
      setError(null);
      setData(json as Response);
    } catch {
      setError(PAPERS_CARD_TEXT.loadError);
    }
  }, [endpoint]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const anyRunning = data?.papers.some((p) => ACTIVE.has(p.status)) ?? false;
  React.useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [anyRunning, load]);

  useRefreshWhen(data ? data.papers.map((p) => p.status).join() : null);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <LuFileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground">{PAPERS_CARD_TEXT.heading}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{specialist ? PAPERS_CARD_TEXT.specialistIntro : PAPERS_CARD_TEXT.intro}</p>
        </div>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {data?.showCost ? (
        <p
          className={`rounded-xl p-3 text-sm ${
            data.credit?.level === "critical" ? "bg-danger/10 text-danger" : data.credit?.level === "low" ? "bg-gold/10 text-foreground" : "bg-zone text-foreground"
          }`}
        >
          {data.credit ? PAPERS_CARD_TEXT.credit(data.credit) : PAPERS_CARD_TEXT.creditUnset}
        </p>
      ) : null}
      {!data && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          Loading
        </p>
      ) : null}
      {data ? (
        <div className="divide-y divide-border/60">
          {data.papers.map((p) => (
            <PaperBlock key={`${p.paper}-${p.status}-${p.completedAt ?? ""}`} view={p} journals={data.journals ?? []} endpoint={endpoint} projectCode={projectCode} handIn={data.handIn?.[p.paper]} onChange={() => void load()} specialist={specialist} showCost={!specialist || Boolean(data.showCost)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
