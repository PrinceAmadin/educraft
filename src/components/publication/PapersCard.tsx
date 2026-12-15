"use client";

import { DownloadLink } from "@/components/shared/DownloadLink";
import * as React from "react";
import { LuChevronDown, LuCircleAlert, LuCircleCheck, LuDownload, LuFileText, LuLoaderCircle, LuPenLine, LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SendDraft } from "@/components/projects/handoff/SendDraft";
import { stopsSending, type HandInState } from "@/lib/operations/hand-in";
import { useConfirm } from "@/components/ui/confirm";
import { formatDateTime } from "@/lib/utils";
import type { PaperView } from "@/lib/publication/paper-run";
import type { PaperCheck } from "@/lib/publication/paper-rules";

/** Every sentence on this card, for the founder to read in one place. */
export const PAPERS_CARD_TEXT = {
  heading: "Journal papers",
  intro: "Each paper is written from the client's report by one Claude run, then checked: the abstract and keywords, the five sections, no report wording, every number traced to the report, every citation on the reference list and the 73 formatting rules. Read it, then send it to QA from here, or correct it in Word and upload your version. Once QA approves it, it goes to the client.",
  focusLabel: "Focus (optional)",
  focusHint: "Leave blank and the paper takes the strongest focus the report supports. Later papers are told the earlier ones' focus, so they never overlap.",
  write: (n: number) => `Write paper ${n}`,
  confirmWrite: (n: number) => ({
    title: `Write paper ${n} now?`,
    description: "This spends Claude credits: about ₦500 to ₦1,000, depending on the length of the report. It usually takes a few minutes and runs on the server, so you can leave the page.",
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
  failed: "The run stopped.",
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
    description: "EduCraft drafts the paper from the client's report. It usually takes a few minutes and runs on the server, so you can leave the page.",
    confirmLabel: "Write it",
  }),
  askCoo: "To write this paper again, ask the COO.",
  credit: (c: { remainingNaira: number; remainingUsd: number; percentRemaining: number }) =>
    `Claude credit left: ₦${Math.round(c.remainingNaira).toLocaleString("en-NG")} ($${c.remainingUsd.toFixed(2)}, ${c.percentRemaining}%). A paper costs about ₦500 to ₦1,000.`,
  creditUnset: "Claude credit left: not set. Enter the balance on Finance > AI usage to track it here.",
} as const;

type Credit = { remainingUsd: number; remainingNaira: number; percentRemaining: number; level: "ok" | "low" | "critical" };
type Response = { papers: PaperView[]; ordered: number; handIn?: Record<number, HandInState>; showCost?: boolean; credit?: Credit | null };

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

function PaperBlock({ view, endpoint, projectCode, handIn, onChange, specialist, showCost }: { projectCode: string; handIn: HandInState | undefined; view: PaperView; endpoint: string; onChange: () => void; specialist: boolean; showCost: boolean }) {
  const confirm = useConfirm();
  const [focus, setFocus] = React.useState(view.requestedFocus ?? "");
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
    if (ok) await post({ action: "start", paper: n, focus: focus.trim() || null, replace }, "write");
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

      {running ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LuLoaderCircle className="h-4 w-4 animate-spin text-primary" aria-hidden />
          {view.stopped ? PAPERS_CARD_TEXT.stopped : view.status === "WRITING" ? PAPERS_CARD_TEXT.writing(view.partCursor, view.partCount) : PAPERS_CARD_TEXT.planning}
        </p>
      ) : null}

      {view.status === "FAILED" ? (
        <p className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {PAPERS_CARD_TEXT.failed} {view.lastError}
          </span>
        </p>
      ) : null}
      {running && view.lastError ? <p className="text-xs text-muted-foreground">{view.lastError}</p> : null}

      {view.focus || view.sourceLabel ? (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          {view.sourceLabel ? (
            <>
              <dt className="meta-label">{PAPERS_CARD_TEXT.source}</dt>
              <dd className="min-w-0 break-words text-foreground">{view.sourceLabel}</dd>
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

      {!running && specialist && view.status !== "NOT_STARTED" ? <p className="text-sm text-muted-foreground">{PAPERS_CARD_TEXT.askCoo}</p> : null}

      {!running && (!specialist || view.status === "NOT_STARTED") ? (
        <div className="space-y-3">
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
            <PaperBlock key={`${p.paper}-${p.status}-${p.completedAt ?? ""}`} view={p} endpoint={endpoint} projectCode={projectCode} handIn={data.handIn?.[p.paper]} onChange={() => void load()} specialist={specialist} showCost={!specialist || Boolean(data.showCost)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
