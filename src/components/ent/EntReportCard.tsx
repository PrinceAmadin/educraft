"use client";

import * as React from "react";
import { RepairStatus } from "@/components/repair/RepairStatus";
import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { HqDraftEditLink } from "@/components/documents/editor/HqDraftEditLink";
import { LuBriefcaseBusiness, LuChevronDown, LuCircleAlert, LuCircleCheck, LuDownload, LuImage, LuLoaderCircle, LuPenLine, LuRefreshCw, LuSave, LuTrash2, LuTriangleAlert } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SendDraft } from "@/components/projects/handoff/SendDraft";
import { stopsSending, type HandInState } from "@/lib/operations/hand-in";
import { useConfirm } from "@/components/ui/confirm";
import { formatDateTime } from "@/lib/utils";
import type { EntView } from "@/lib/ent/ent-run";
import type { EntCheck } from "@/lib/ent/ent-rules";
import { RunProgress, useRefreshWhen } from "@/components/generation/RunProgress";

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/** Every sentence on this card, for the founder to read in one place. */
export const ENT_CARD_TEXT = {
  heading: "ENT report",
  intro:
    "The business proposal or feasibility report is written from the order's brief in the founder's template. Claude proposes the business's figures (what it buys, prices, sales, staff, costs); HQ computes every table from them, so every total adds up and the capital matches the student's. Then the sections are written and checked: the template's headings, every table placed, every naira figure traced to a table, amounts in words, nothing cited, the voice and the formatting.",
  specialistIntro: "EduCraft drafts this report from the order's brief. When it is written, read it against the brief: send it to QA from here if it is right, or correct it in Word and upload your version.",
  missingHeading: "The order is missing",
  missingHint: "Fill these in from the student's own words (ask them on WhatsApp). A name or a matric number is never guessed.",
  clientRecord: "The student's name, department and university come from the client's record: ask the founder to complete it.",
  coverWording: "On the cover",
  proposal: "A BUSINESS PROPOSAL ON",
  feasibility: "A FEASIBILITY REPORT ON",
  businessName: "Business name",
  idea: "The business idea",
  matric: "Matric number",
  saveBrief: "Save",
  briefHeading: "The brief",
  capitalGiven: (n: number) => `${naira(n)}, fixed: the totals will equal it`,
  capitalNone: "Not given: planned at student scale",
  funding: "Sources of funds",
  material: "Student's files",
  logo: "School logo",
  logoNone: "None: the cover shows the lines alone.",
  logoUploaded: (name: string) => `Uploaded: ${name}`,
  logoUpload: "Upload logo",
  logoReplace: "Replace",
  logoRemove: "Remove",
  logoHint: "A PNG or JPEG up to 3 MB, placed first on the cover, centred. It is never sent to Claude or shown to the client.",
  confirmLogoRemove: { title: "Remove the uploaded logo?", description: "The cover goes back to the school's built-in logo, or to no logo if there is none.", confirmLabel: "Remove" },
  capLabel: "Cost cap (₦)",
  capHint: "The run stops before any step once its own Claude spend reaches this. A report costs about ₦600 to ₦1,200.",
  write: "Write the report",
  writeAgain: "Write again",
  tryAgain: "Try again",
  confirmWrite: { title: "Write the ENT report now?", description: "This spends Claude credits, about ₦600 to ₦1,200, never more than the cap. It shows how far it has got, and runs on the server, so you can leave the page.", confirmLabel: "Write it" },
  confirmRewrite: { title: "Write the report again?", description: "The report written now is replaced and the credits are spent again. Correct small things in Word instead.", confirmLabel: "Write it again" },
  modelling: "Planning the business's figures",
  writing: (part: number, parts: number) => `Writing part ${Math.min(part + 1, parts)} of ${parts}`,
  attempt: (n: number, part: boolean) => (part ? `Writing this part again, attempt ${n}.` : `Working the figures again, attempt ${n}. The last ones did not add up.`),
  failedSpecialist: "The office has been told and will start it again. You will be told when there is a draft to read.",
  stopped: "The run went quiet. It carries on by itself when this tab is open.",
  failed: "The run stopped.",
  refused: "Figures refused last time",
  figuresHeading: "The figures",
  capital: "Total capital",
  revenue: "Revenue, Year 1 / Year 5",
  profit: "Net profit, Year 1 / Year 5",
  breakEven: "First profitable year",
  none: "None in five years",
  download: "Download .docx",
  checkAgain: "Check again",
  checks: (s: { failed: number; warned: number; passed: number }) =>
    s.failed ? `${s.failed} check(s) to fix before release, ${s.warned} to look at` : s.warned ? `All checks pass; ${s.warned} to look at` : "Every check passes",
  notes: "Notes from the build",
  cost: (spent: number, cap: number | null) => `Claude cost so far: ${naira(spent)}${cap ? ` (cap ${naira(cap)})` : ""}`,
  credit: (c: { remainingNaira: number; percentRemaining: number }) => `Claude credit left: ${naira(c.remainingNaira)} (${c.percentRemaining}%).`,
  askCoo: "Writing or rewriting this report is done by the COO.",
  notWritten: "Not written yet.",
  loadError: "The ENT report could not be loaded.",
} as const;

type Credit = { remainingNaira: number; percentRemaining: number; level: "ok" | "low" | "critical" };
type Response = EntView & { handIn?: HandInState; credit?: Credit | null; canWrite: boolean };

const ACTIVE = new Set(["PENDING", "MODELLING", "WRITING"]);

function StatusIcon({ status }: { status: EntCheck["status"] }) {
  if (status === "PASS") return <LuCircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />;
  if (status === "WARN") return <LuTriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />;
  return <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />;
}

function CheckRow({ check }: { check: EntCheck }) {
  const [open, setOpen] = React.useState(check.status === "FAIL");
  const expandable = check.details.length > 0;
  return (
    <li className="py-2">
      <button type="button" className="flex w-full items-start gap-2 text-left disabled:cursor-default" onClick={() => setOpen((o) => !o)} disabled={!expandable} aria-expanded={expandable ? open : undefined}>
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

function LogoRow({ view, endpoint, canEdit, onChanged }: { view: Response; endpoint: string; canEdit: boolean; onChanged: () => void }) {
  const confirm = useConfirm();
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function send(init: RequestInit) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/logo`, init);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      onChanged();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void send({ method: "POST", body: form });
  }

  async function remove() {
    if (await confirm(ENT_CARD_TEXT.confirmLogoRemove)) void send({ method: "DELETE" });
  }

  const label = view.logo.source === "upload" && view.logo.label ? ENT_CARD_TEXT.logoUploaded(view.logo.label) : view.logo.label ?? ENT_CARD_TEXT.logoNone;
  return (
    <>
      <dt className="meta-label">{ENT_CARD_TEXT.logo}</dt>
      <dd className="min-w-0 space-y-2 text-foreground">
        <p className="break-words">{label}</p>
        {canEdit ? (
          <>
            <div className="flex flex-wrap gap-2">
              <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" id="ent-logo-file" onChange={(e) => upload(e.target.files?.[0])} />
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()} className="min-h-[44px]">
                {busy ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuImage className="h-4 w-4" aria-hidden />}
                {view.logo.source === "upload" ? ENT_CARD_TEXT.logoReplace : ENT_CARD_TEXT.logoUpload}
              </Button>
              {view.logo.source === "upload" ? (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={remove} className="min-h-[44px]">
                  <LuTrash2 className="h-4 w-4" aria-hidden />
                  {ENT_CARD_TEXT.logoRemove}
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{ENT_CARD_TEXT.logoHint}</p>
          </>
        ) : null}
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </dd>
    </>
  );
}

function BriefForm({ view, endpoint, onSaved }: { view: Response; endpoint: string; onSaved: () => void }) {
  const fields = new Set(view.missing.filter((m) => m.fillable).map((m) => m.field));
  const [coverWording, setCoverWording] = React.useState<"PROPOSAL" | "FEASIBILITY">(view.brief.coverWording);
  const [businessName, setBusinessName] = React.useState(view.brief.businessName);
  const [idea, setIdea] = React.useState(view.brief.idea);
  const [matric, setMatric] = React.useState(view.brief.matricNumber);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const clientOnly = view.missing.some((m) => !m.fillable);

  async function save() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { action: "brief" };
    if (fields.has("coverWording")) body.coverWording = coverWording;
    if (fields.has("businessName")) body.businessName = businessName;
    if (fields.has("idea")) body.idea = idea;
    if (fields.has("matricNumber")) body.matricNumber = matric;
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      else onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl bg-zone p-4" aria-labelledby="ent-missing">
      <div>
        <h3 id="ent-missing" className="text-sm font-semibold text-foreground">
          {ENT_CARD_TEXT.missingHeading}
        </h3>
        <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
          {view.missing.map((m) => (
            <li key={m.field}>{m.label}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{ENT_CARD_TEXT.missingHint}</p>
        {clientOnly ? <p className="mt-1 text-xs text-muted-foreground">{ENT_CARD_TEXT.clientRecord}</p> : null}
      </div>
      {fields.size ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.has("coverWording") ? (
            <div className="space-y-1.5">
              <label htmlFor="ent-cover" className="text-sm font-medium text-foreground">
                {ENT_CARD_TEXT.coverWording}
              </label>
              <Select id="ent-cover" value={coverWording} onChange={(e) => setCoverWording(e.target.value as "PROPOSAL" | "FEASIBILITY")} className="min-h-[48px]">
                <option value="PROPOSAL">{ENT_CARD_TEXT.proposal}</option>
                <option value="FEASIBILITY">{ENT_CARD_TEXT.feasibility}</option>
              </Select>
            </div>
          ) : null}
          {fields.has("businessName") ? (
            <div className="space-y-1.5">
              <label htmlFor="ent-name" className="text-sm font-medium text-foreground">
                {ENT_CARD_TEXT.businessName}
              </label>
              <Input id="ent-name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} maxLength={120} className="min-h-[48px]" />
            </div>
          ) : null}
          {fields.has("matricNumber") ? (
            <div className="space-y-1.5">
              <label htmlFor="ent-matric" className="text-sm font-medium text-foreground">
                {ENT_CARD_TEXT.matric}
              </label>
              <Input id="ent-matric" value={matric} onChange={(e) => setMatric(e.target.value)} maxLength={60} className="min-h-[48px]" />
            </div>
          ) : null}
          {fields.has("idea") ? (
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ent-idea" className="text-sm font-medium text-foreground">
                {ENT_CARD_TEXT.idea}
              </label>
              <Textarea id="ent-idea" value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={3000} rows={4} />
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <Button onClick={save} disabled={busy} className="min-h-[48px]">
              {busy ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuSave className="h-4 w-4" aria-hidden />}
              {ENT_CARD_TEXT.saveBrief}
            </Button>
            {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** The ENT report tab: fill in the brief, write, follow, check and download the report. */
export function EntReportCard({ endpoint, projectCode, specialist = false }: { endpoint: string; projectCode: string; specialist?: boolean }) {
  const confirm = useConfirm();
  const [data, setData] = React.useState<Response | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [cap, setCap] = React.useState("3000");

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? ENT_CARD_TEXT.loadError);
        return;
      }
      setError(null);
      setData(json as Response);
    } catch {
      setError(ENT_CARD_TEXT.loadError);
    }
  }, [endpoint]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const running = data ? ACTIVE.has(data.status) : false;
  useRefreshWhen(data ? data.status : null);
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [running, load]);

  async function post(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setActionError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setActionError(json.error ?? `Something went wrong (HTTP ${res.status}).`);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function write(replace: boolean) {
    const ok = await confirm(replace ? ENT_CARD_TEXT.confirmRewrite : ENT_CARD_TEXT.confirmWrite);
    const capNaira = Number(cap.replace(/[^\d]/g, ""));
    if (ok) await post({ action: "start", replace, ...(capNaira >= 500 ? { costCapNaira: capNaira } : {}) }, "write");
  }

  const canWrite = Boolean(data?.canWrite) && !specialist;
  const blocked = Boolean(data?.missing.length);

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <LuBriefcaseBusiness className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground">{ENT_CARD_TEXT.heading}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{specialist ? ENT_CARD_TEXT.specialistIntro : ENT_CARD_TEXT.intro}</p>
        </div>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!data && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          Loading
        </p>
      ) : null}

      {data ? (
        <>
          {canWrite && data.credit ? (
            <p className={`rounded-xl p-3 text-sm ${data.credit.level === "critical" ? "bg-danger/10 text-danger" : data.credit.level === "low" ? "bg-gold/10 text-foreground" : "bg-zone text-foreground"}`}>{ENT_CARD_TEXT.credit(data.credit)}</p>
          ) : null}

          {canWrite && blocked ? <BriefForm key={JSON.stringify(data.missing)} view={data} endpoint={endpoint} onSaved={() => void load()} /> : null}

          <section aria-labelledby="ent-brief">
            <h3 id="ent-brief" className="meta-label">
              {ENT_CARD_TEXT.briefHeading}
            </h3>
            <p className="mt-1 text-base font-semibold text-foreground">
              {data.brief.businessName || "—"}
              {data.subtitle ? <span className="font-normal text-muted-foreground">: {data.subtitle}</span> : null}
            </p>
            <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="meta-label">{ENT_CARD_TEXT.coverWording}</dt>
              <dd className="text-foreground">{data.brief.coverWording === "FEASIBILITY" ? ENT_CARD_TEXT.feasibility : ENT_CARD_TEXT.proposal}</dd>
              <dt className="meta-label">{ENT_CARD_TEXT.capital}</dt>
              <dd className="text-foreground">{data.brief.capital ? ENT_CARD_TEXT.capitalGiven(data.brief.capital) : ENT_CARD_TEXT.capitalNone}</dd>
              {data.brief.fundingSources.length ? (
                <>
                  <dt className="meta-label">{ENT_CARD_TEXT.funding}</dt>
                  <dd className="text-foreground">{data.brief.fundingSources.join(", ")}</dd>
                </>
              ) : null}
              {data.sourceLabel ? (
                <>
                  <dt className="meta-label">{ENT_CARD_TEXT.material}</dt>
                  <dd className="min-w-0 break-words text-foreground">{data.sourceLabel}</dd>
                </>
              ) : null}
              <LogoRow view={data} endpoint={endpoint} canEdit={canWrite} onChanged={() => void load()} />
            </dl>
          </section>

          {data.timing ? (
            <RunProgress
              timing={data.timing}
              stages={[ENT_CARD_TEXT.modelling, ...data.timing.parts.map((_, i, all) => ENT_CARD_TEXT.writing(i, all.length))]}
              current={data.status === "WRITING" ? 1 + data.partCursor : 0}
              note={data.stopped ? ENT_CARD_TEXT.stopped : null}
              warn={data.timing.attempt > 1 ? ENT_CARD_TEXT.attempt(data.timing.attempt, data.status === "WRITING") : null}
            />
          ) : null}
          {data.status === "FAILED" ? (
            <p className="flex items-start gap-2 text-sm text-danger">
              <LuCircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                {ENT_CARD_TEXT.failed} {specialist ? ENT_CARD_TEXT.failedSpecialist : data.lastError}
              </span>
            </p>
          ) : null}
          {running && data.lastError && !specialist ? <p className="text-xs text-muted-foreground">{data.lastError}</p> : null}
          {data.refused.length && data.status !== "COMPLETED" ? (
            <details className="text-sm text-muted-foreground">
              <summary className="cursor-pointer">{ENT_CARD_TEXT.refused}</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {data.refused.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </details>
          ) : null}

          {data.headline ? (
            <section aria-labelledby="ent-figures">
              <h3 id="ent-figures" className="meta-label">
                {ENT_CARD_TEXT.figuresHeading}
              </h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 text-sm lg:grid-cols-4">
                <div>
                  <dt className="meta-label">{ENT_CARD_TEXT.capital}</dt>
                  <dd className="font-mono text-foreground">{naira(data.headline.capital)}</dd>
                </div>
                <div>
                  <dt className="meta-label">{ENT_CARD_TEXT.revenue}</dt>
                  <dd className="font-mono text-foreground">
                    {naira(data.headline.revenueY1)} / {naira(data.headline.revenueY5)}
                  </dd>
                </div>
                <div>
                  <dt className="meta-label">{ENT_CARD_TEXT.profit}</dt>
                  <dd className="font-mono text-foreground">
                    {naira(data.headline.netY1)} / {naira(data.headline.netY5)}
                  </dd>
                </div>
                <div>
                  <dt className="meta-label">{ENT_CARD_TEXT.breakEven}</dt>
                  <dd className="text-foreground">{data.headline.breakEvenYear ? `Year ${data.headline.breakEvenYear}` : ENT_CARD_TEXT.none}</dd>
                </div>
              </dl>
            </section>
          ) : null}

          {data.status === "COMPLETED" ? (
            <div className="flex flex-wrap gap-2">
              <ViewLink href={`${endpoint}/docx`} title="Business report" className={buttonVariants({ size: "sm", variant: "outline" })} />
              <HqDraftEditLink side={specialist ? "worker" : "admin"} projectCode={projectCode} draft="ent" className={buttonVariants({ size: "sm", variant: "outline" })} />
              <DownloadLink href={`${endpoint}/docx`} className={buttonVariants({ size: "sm" })}>
                <LuDownload className="h-4 w-4" aria-hidden />
                {ENT_CARD_TEXT.download}
              </DownloadLink>
              {canWrite ? (
                <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => post({ action: "recheck" }, "recheck")}>
                  {busy === "recheck" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuRefreshCw className="h-4 w-4" aria-hidden />}
                  {ENT_CARD_TEXT.checkAgain}
                </Button>
              ) : null}
            </div>
          ) : null}

          {data.status === "COMPLETED" ? (
            <RepairStatus log={data.repair ?? null} fixable={Boolean(data.fixable)} canFix={canWrite} showCost={canWrite} onPoll={() => void load()} onFix={() => post({ action: "repair" }, "repair")} />
          ) : null}

          {data.status === "COMPLETED" && data.checks ? (
            <SendDraft
              side={specialist ? "worker" : "admin"}
              projectCode={projectCode}
              draft={{ kind: "ent" }}
              handIn={data.handIn}
              failed={data.checks.items.filter(stopsSending).length}
              toQa
              against="the client's brief"
              onSent={() => void load()}
            />
          ) : null}

          {data.checks && data.summary ? (
            <div className="rounded-xl bg-zone p-4">
              <p className="text-sm font-medium text-foreground">{ENT_CARD_TEXT.checks(data.summary)}</p>
              <ul className="mt-1 divide-y divide-border/60">
                {data.checks.items.map((c) => (
                  <CheckRow key={c.id} check={c} />
                ))}
              </ul>
              {data.checks.notes.length ? (
                <details className="mt-3 text-sm text-muted-foreground">
                  <summary className="cursor-pointer">{ENT_CARD_TEXT.notes}</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {data.checks.notes.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}

          {specialist && data.status === "NOT_STARTED" ? <p className="text-sm text-muted-foreground">{ENT_CARD_TEXT.notWritten}</p> : null}
          {specialist ? <p className="text-sm text-muted-foreground">{ENT_CARD_TEXT.askCoo}</p> : null}

          {canWrite && !running ? (
            <div className="space-y-3">
              <div className="max-w-xs space-y-1.5">
                <label htmlFor="ent-cap" className="text-sm font-medium text-foreground">
                  {ENT_CARD_TEXT.capLabel}
                </label>
                <Input id="ent-cap" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} className="min-h-[48px] font-mono" />
                <p className="text-xs text-muted-foreground">{ENT_CARD_TEXT.capHint}</p>
              </div>
              <Button variant={data.status === "NOT_STARTED" ? "default" : "outline"} disabled={Boolean(busy) || blocked} onClick={() => write(data.status !== "NOT_STARTED")} className="min-h-[48px]">
                {busy === "write" ? <LuLoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <LuPenLine className="h-4 w-4" aria-hidden />}
                {data.status === "NOT_STARTED" ? ENT_CARD_TEXT.write : data.status === "FAILED" ? ENT_CARD_TEXT.tryAgain : ENT_CARD_TEXT.writeAgain}
              </Button>
            </div>
          ) : null}

          {actionError ? <p className="text-sm text-danger">{actionError}</p> : null}
          {data.costNaira > 0 ? <p className="text-xs text-muted-foreground">{ENT_CARD_TEXT.cost(data.costNaira, data.costCapNaira)}</p> : null}
          {data.completedAt ? <p className="text-xs text-muted-foreground">Written {formatDateTime(data.completedAt)}</p> : null}
        </>
      ) : null}
    </div>
  );
}
