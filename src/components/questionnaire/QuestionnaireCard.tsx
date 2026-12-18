"use client";

import { ViewLink } from "@/components/documents/viewer/ViewLink";
import { DownloadWithFormat } from "@/components/documents/DownloadWithFormat";
import { clientVisible } from "@/lib/questionnaire/status";
import * as React from "react";
import {
  LuArrowRightLeft,
  LuCircleCheck,
  LuClipboardList,
  LuCopy,
  LuDownload, LuEye,
  LuExternalLink,
  LuLoaderCircle,
  LuPlus,
  LuRefreshCw,
  LuSend,
  LuTrash2,
  LuTriangleAlert,
  LuUndo2,
} from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { fieldClasses } from "@/components/ui/input";
import { cn, formatDateTime } from "@/lib/utils";
import { FORMAT_TEXT, STAFF_TEXT, type QuestionnaireFormatName } from "@/lib/questionnaire/copy";
import type { QuestionnaireContent, QuestionnaireSection } from "@/lib/questionnaire/types";
import type { QuestionnaireCardView } from "@/lib/services/questionnaire";
import type { ResponseSummary } from "@/lib/questionnaire/responses";
import { PreviewLink } from "@/components/questionnaire/PreviewLink";

type Q = NonNullable<QuestionnaireCardView["questionnaire"]>;

const ORIGIN_TEXT: Record<string, string> = { DRAFTED: "Written", REVISED: "Rewritten from corrections", EDITED: "Edited by hand" };

/**
 * Mode 2: the study's questionnaire, written in HQ. The assigned specialist
 * writes and submits it; the founder or the COO (`approver`) approve it and
 * send it to the client, record the supervisor's answer when it comes by
 * WhatsApp, and open or close an online form. One card, both pages.
 */
export function QuestionnaireCard({ initial, endpoint, filesBase, approver = false }: { initial: QuestionnaireCardView; endpoint: string; filesBase: string; approver?: boolean }) {
  const [card, setCard] = React.useState(initial);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [problems, setProblems] = React.useState<string[]>([]);
  const [format, setFormat] = React.useState<QuestionnaireFormatName>("PRINTED");
  const [confirmSwitch, setConfirmSwitch] = React.useState(false);
  const [switched, setSwitched] = React.useState<string | null>(null);
  const q = card.questionnaire;
  const [draft, setDraft] = React.useState<QuestionnaireContent | null>(q?.content ?? null);
  const [dirty, setDirty] = React.useState(false);

  // A new version from the server replaces the editor's copy (unless the person is mid-edit).
  const versionKey = `${q?.currentVersion}-${q?.status}-${q?.drafting}-${q?.content ? JSON.stringify(q.content).length : 0}`;
  React.useEffect(() => {
    if (!dirty) setDraft(card.questionnaire?.content ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionKey]);

  const refresh = React.useCallback(async () => {
    const res = await fetch(endpoint, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { card?: QuestionnaireCardView } | null) : null;
    if (body?.card) setCard(body.card);
  }, [endpoint]);

  // Writing runs in the background: look again every few seconds until it is done.
  React.useEffect(() => {
    if (!q?.drafting) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [q?.drafting, refresh]);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setError(null);
    setProblems([]);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
      const body = (await res.json().catch(() => ({}))) as { card?: QuestionnaireCardView; problems?: string[]; error?: string };
      if (body.problems?.length) setProblems(body.problems);
      if (!res.ok) {
        setError(body.error ?? "That didn't work. Try again.");
        return false;
      }
      if (body.card) {
        if (action === "save" || action === "revise" || action === "redraft" || action === "start") setDirty(false);
        setCard(body.card);
        if (action !== "save" && action !== "switch_format") setDraft(body.card.questionnaire?.content ?? null);
      }
      return true;
    } catch {
      setError("No connection. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  const edit = (fn: (c: QuestionnaireContent) => void) => {
    setDraft((d) => {
      if (!d) return d;
      const next = structuredClone(d);
      fn(next);
      return next;
    });
    setDirty(true);
  };

  const editable = q && (q.status === "DRAFT" || q.status === "CORRECTIONS") && !q.drafting && q.format !== "CLIENT_SUPPLIED";

  return (
    <section className="space-y-5 rounded-2xl bg-zone p-4 sm:p-6" aria-labelledby="questionnaire-heading">
      <div className="space-y-1.5">
        <p className="eyebrow flex items-center gap-2 text-primary">
          <LuClipboardList className="size-4" aria-hidden />
          Mode 2 · questionnaire
        </p>
        <h2 id="questionnaire-heading" className="text-lg font-semibold tracking-tight text-foreground">
          {q ? `${FORMAT_TEXT[q.format].label}${q.format === "CLIENT_SUPPLIED" ? "" : ` · version ${q.currentVersion}`}` : STAFF_TEXT.title}
        </h2>
        <p className="text-sm text-muted-foreground">{q ? q.statusText : STAFF_TEXT.intro}</p>
        {q?.holdsChapter3 ? <p className="text-xs text-muted-foreground">{q.format === "ONLINE" ? STAFF_TEXT.holdsChapter3Online : STAFF_TEXT.holdsChapter3}</p> : null}
        {switched ? (
          <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
            <LuCircleCheck className="size-3.5" aria-hidden />
            {switched}
          </p>
        ) : null}
      </div>

      {q?.switchTo && !q.switchRefusal && !q.drafting ? (
        confirmSwitch ? (
          <div className="space-y-3 rounded-xl bg-card p-4 shadow-soft">
            <p className="text-sm text-foreground">{STAFF_TEXT.switchConfirm(q.switchTo, q.status === "FINAL" || q.status === "COLLECTING")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy !== null}
                onClick={async () => {
                  const to = q.switchTo;
                  if (!to) return;
                  if (await act("switch_format", { format: to })) {
                    setConfirmSwitch(false);
                    setSwitched(STAFF_TEXT.switchDone(to));
                  }
                }}
              >
                {busy === "switch_format" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuArrowRightLeft className="size-4" aria-hidden />}
                {q.switchTo === "ONLINE" ? STAFF_TEXT.switchToOnline : STAFF_TEXT.switchToPrinted}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setConfirmSwitch(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="min-h-10"
            disabled={busy !== null}
            onClick={() => {
              setSwitched(null);
              setConfirmSwitch(true);
            }}
          >
            <LuArrowRightLeft className="size-4" aria-hidden />
            {q.switchTo === "ONLINE" ? STAFF_TEXT.switchToOnline : STAFF_TEXT.switchToPrinted}
          </Button>
        )
      ) : null}

      {!q ? (
        card.blocker ? (
          <p className="text-sm text-foreground">{card.blocker}</p>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-foreground">{STAFF_TEXT.pickFormat}</legend>
              {(Object.keys(FORMAT_TEXT) as QuestionnaireFormatName[]).map((f) => (
                <label
                  key={f}
                  className={cn(
                    "flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl p-3 text-sm transition-colors",
                    format === f ? "bg-card shadow-soft ring-1 ring-primary/40" : "bg-card/60 hover:bg-card",
                  )}
                >
                  <input type="radio" name="q-format" className="mt-1 size-4 accent-primary" checked={format === f} onChange={() => setFormat(f)} />
                  <span>
                    <span className="block font-medium text-foreground">{FORMAT_TEXT[f].label}</span>
                    <span className="block text-muted-foreground">{FORMAT_TEXT[f].hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button onClick={() => act("start", { format })} disabled={busy !== null}>
              {busy === "start" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuClipboardList className="size-4" aria-hidden />}
              {format === "CLIENT_SUPPLIED" ? "Use the client's own" : STAFF_TEXT.start}
            </Button>
          </div>
        )
      ) : null}

      {q?.drafting ? (
        <p className="flex items-center gap-2 text-sm text-foreground">
          <LuLoaderCircle className="size-4 animate-spin text-primary" aria-hidden />
          {STAFF_TEXT.drafting}
        </p>
      ) : null}

      {q?.draftError && !q.drafting ? (
        <div className="space-y-3">
          <p className="flex items-start gap-2 text-sm text-danger">
            <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {q.draftError}
          </p>
          <Button variant="outline" onClick={() => act("redraft")} disabled={busy !== null}>
            <LuRefreshCw className="size-4" aria-hidden />
            Write it again
          </Button>
        </div>
      ) : null}

      {q?.returnNote && q.status === "DRAFT" ? (
        <p className="text-sm text-foreground">
          <span className="font-semibold">Sent back: </span>
          {q.returnNote}
        </p>
      ) : null}

      {q && q.corrections.some((c) => !c.resolved) ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground">{STAFF_TEXT.correctionsWaiting}</p>
          <ul className="space-y-2">
            {q.corrections
              .filter((c) => !c.resolved)
              .map((c) => (
                <li key={c.id} className="rounded-xl bg-card p-3 text-sm shadow-soft">
                  <p className="meta-label">
                    {c.fromRole === "CLIENT" ? "From the client" : "From staff"} · on version {c.version} · {formatDateTime(c.at)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">{c.note || "(no note)"}</p>
                  {c.fileId ? (
                    <ViewLink href={`${filesBase}/files/${encodeURIComponent(c.fileId)}`} title="Marked-up copy" className="mt-1 inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                      <LuEye className="size-3.5" aria-hidden />
                      Marked-up copy
                    </ViewLink>
                  ) : null}
                </li>
              ))}
          </ul>
        </div>
      ) : null}

      {draft && q && q.format !== "CLIENT_SUPPLIED" && !q.drafting ? (
        <ContentEditor content={draft} objectives={card.objectives} editable={Boolean(editable)} edit={edit} />
      ) : null}

      {problems.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-danger">
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      {q && q.format !== "CLIENT_SUPPLIED" && !q.drafting ? (
        <Actions q={q} approver={approver} busy={busy} dirty={dirty} act={act} draft={draft} endpoint={endpoint} />
      ) : null}

      {q && q.versions.length > 1 ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-foreground">Versions</summary>
          <ul className="mt-2 space-y-1">
            {q.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                <span className="font-mono text-foreground">v{v.version}</span>
                <span>{ORIGIN_TEXT[v.origin] ?? v.origin}</span>
                {v.by ? <span>by {v.by}</span> : null}
                <span>{formatDateTime(v.at)}</span>
                <ViewLink href={`${endpoint}?docx=1&version=${v.version}`} title={`Questionnaire, version ${v.version}`} className="text-primary underline-offset-2 hover:underline">
                  Open
                </ViewLink>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function Actions({
  q,
  approver,
  busy,
  dirty,
  act,
  draft,
  endpoint,
}: {
  q: Q;
  approver: boolean;
  busy: string | null;
  dirty: boolean;
  act: (action: string, extra?: Record<string, unknown>) => Promise<boolean>;
  draft: QuestionnaireContent | null;
  endpoint: string;
}) {
  const [note, setNote] = React.useState("");
  const [mode, setMode] = React.useState<null | "return" | "changes">(null);
  const [target, setTarget] = React.useState("");
  const [closesAt, setClosesAt] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const spin = (a: string) => (busy === a ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null);
  const off = busy !== null;
  const link = q.publicPath && typeof window !== "undefined" ? `${window.location.origin}${q.publicPath}` : q.publicPath;

  return (
    <div className="space-y-4">
      {q.previewPath && q.status !== "CLOSED" ? <PreviewLink path={q.previewPath} openLabel={STAFF_TEXT.preview} copyLabel={STAFF_TEXT.copyPreview} hint={STAFF_TEXT.previewHint} /> : null}
      <div className="flex flex-wrap gap-2">
        {(q.status === "DRAFT" || q.status === "CORRECTIONS") && (
          <>
            <Button onClick={() => draft && act("save", { content: draft })} disabled={off || !dirty} variant={dirty ? "default" : "outline"}>
              {spin("save")}
              {STAFF_TEXT.save}
            </Button>
            {q.corrections.some((c) => !c.resolved) || q.returnNote ? (
              <Button variant="outline" onClick={() => act("revise")} disabled={off || dirty}>
                {spin("revise") ?? <LuRefreshCw className="size-4" aria-hidden />}
                {STAFF_TEXT.revise}
              </Button>
            ) : null}
          </>
        )}
        {q.status === "DRAFT" && (
          <Button onClick={() => act("submit")} disabled={off || dirty}>
            {spin("submit") ?? <LuSend className="size-4" aria-hidden />}
            {STAFF_TEXT.submit}
          </Button>
        )}
        {q.status === "SUBMITTED" && approver && (
          <>
            <Button onClick={() => act("approve_send")} disabled={off}>
              {spin("approve_send") ?? <LuSend className="size-4" aria-hidden />}
              {STAFF_TEXT.approveSend}
            </Button>
            <Button variant="outline" onClick={() => setMode(mode === "return" ? null : "return")} disabled={off}>
              <LuUndo2 className="size-4" aria-hidden />
              {STAFF_TEXT.returnIt}
            </Button>
          </>
        )}
        {q.status === "SUBMITTED" && !approver ? <p className="text-sm text-muted-foreground">Waiting for the COO to approve it and send it to the client.</p> : null}
        {q.status === "SENT" && approver && (
          <>
            <Button variant="outline" onClick={() => act("record", { answer: "approved" })} disabled={off}>
              {spin("record") ?? <LuCircleCheck className="size-4" aria-hidden />}
              {STAFF_TEXT.recordApproval}
            </Button>
            <Button variant="outline" onClick={() => setMode(mode === "changes" ? null : "changes")} disabled={off}>
              {STAFF_TEXT.recordChanges}
            </Button>
          </>
        )}
        {q.status === "SENT" ? <p className="w-full text-sm text-muted-foreground">{STAFF_TEXT.sentToClient}</p> : null}
        <ViewLink href={`${endpoint}?docx=1`} title="Questionnaire" className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-primary hover:bg-card" />
        {/* Once it has gone to the client (approved by EduCraft) it downloads as .docx or .pdf; a draft stays in Word. */}
        {clientVisible(q) ? (
          <DownloadWithFormat href={`${endpoint}?docx=1`} fileName="questionnaire.docx" title="Questionnaire" variant="button" label={STAFF_TEXT.download} buttonClassName="min-h-10 gap-2 rounded-md bg-transparent px-3 text-primary hover:bg-card" />
        ) : (
          <a href={`${endpoint}?docx=1`} className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-primary hover:bg-card">
            <LuDownload className="size-4" aria-hidden />
            {STAFF_TEXT.download}
          </a>
        )}
      </div>

      {mode ? (
        <div className="space-y-2">
          <label className="text-sm font-semibold text-foreground" htmlFor="q-note">
            {mode === "return" ? "What should the writer change?" : "What did the supervisor ask to change?"}
          </label>
          <textarea id="q-note" className={cn(fieldClasses, "min-h-[96px] py-2")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
          <Button
            onClick={async () => {
              const ok = mode === "return" ? await act("return", { note }) : await act("record", { answer: "changes", note });
              if (ok) {
                setNote("");
                setMode(null);
              }
            }}
            disabled={off || !note.trim()}
          >
            {spin(mode === "return" ? "return" : "record")}
            {mode === "return" ? "Send back" : "Record the changes"}
          </Button>
        </div>
      ) : null}

      {q.format === "ONLINE" && q.status === "FINAL" ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="space-y-1 text-sm">
            <span className="meta-label">Responses wanted (optional)</span>
            <input className={fieldClasses} inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="meta-label">Closes on (optional)</span>
            <input type="date" className={fieldClasses} value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
          </label>
          <Button
            onClick={() => act("open", { targetResponses: target ? Number(target) : null, closesAt: closesAt ? new Date(`${closesAt}T23:59:00`).toISOString() : null })}
            disabled={off}
          >
            {spin("open")}
            {STAFF_TEXT.open}
          </Button>
        </div>
      ) : null}

      {q.format === "ONLINE" && (q.status === "COLLECTING" || q.status === "CLOSED") ? (
        <div className="space-y-3">
          <p className="font-mono text-2xl font-medium text-foreground">{STAFF_TEXT.responses(q.responses, q.targetResponses)}</p>
          {q.closesAt ? <p className="text-sm text-muted-foreground">Closes {formatDateTime(q.closesAt)}</p> : null}
          {q.status === "COLLECTING" && link ? (
            <div className="space-y-2">
              <p className="meta-label">{STAFF_TEXT.formLink}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all rounded-md bg-card px-2 py-1 text-xs">{link}</code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await navigator.clipboard.writeText(link).catch(() => {});
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  <LuCopy className="size-4" aria-hidden />
                  {copied ? "Copied" : "Copy"}
                </Button>
                <a href={q.publicPath ?? "#"} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary">
                  <LuExternalLink className="size-4" aria-hidden />
                  Open
                </a>
              </div>
              <Button onClick={() => act("close")} disabled={off || q.responses === 0}>
                {spin("close")}
                {STAFF_TEXT.close}
              </Button>
            </div>
          ) : null}
          {q.status === "CLOSED" ? <p className="text-sm text-muted-foreground">{STAFF_TEXT.closed}</p> : null}
          {q.summary && q.summary.total > 0 ? <ResponsesSummary summary={q.summary} sheetHref={`${endpoint}?sheet=1`} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** What the answers so far say: counts per option, the mean of each statement, the latest written answers. */
function ResponsesSummary({ summary, sheetHref }: { summary: ResponseSummary; sheetHref: string }) {
  return (
    <div className="space-y-5 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{STAFF_TEXT.responsesTitle}</h3>
        <a href={sheetHref} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-card px-3 text-sm font-semibold text-primary shadow-soft">
          <LuDownload className="size-4" aria-hidden />
          {STAFF_TEXT.downloadResponses}
        </a>
      </div>
      {summary.sections.map((s) => (
        <details key={s.letter} className="group space-y-3" open={s.letter === "A"}>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">
            Section {s.letter}: {s.title}
          </summary>
          <div className="mt-3 space-y-4">
            {s.items.map((it) => (
              <div key={it.code} className="space-y-1.5">
                <p className="text-sm text-foreground">
                  <span className="font-mono text-xs text-muted-foreground">{it.code}</span> {it.text}
                </p>
                <p className="text-xs text-muted-foreground">
                  {STAFF_TEXT.answeredOf(it.answered, summary.total)}
                  {it.mean !== null ? ` · ${STAFF_TEXT.mean(it.mean)}` : ""}
                </p>
                {it.kind === "OPEN" ? (
                  it.texts.length ? (
                    <ul className="space-y-1">
                      {it.texts.map((t, i) => (
                        <li key={i} className="rounded-md bg-card px-2 py-1 text-sm text-foreground">
                          {t}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">{STAFF_TEXT.noOpenAnswers}</p>
                  )
                ) : (
                  <ul className="space-y-1">
                    {it.counts.map((c) => {
                      const pct = it.answered ? Math.round((c.n / it.answered) * 100) : 0;
                      return (
                        <li key={c.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 text-xs">
                          <span className="truncate text-foreground">{c.label}</span>
                          <span className="font-mono text-muted-foreground">
                            {c.n} · {pct}%
                          </span>
                          <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-card">
                            <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

function ContentEditor({ content, objectives, editable, edit }: { content: QuestionnaireContent; objectives: string[]; editable: boolean; edit: (fn: (c: QuestionnaireContent) => void) => void }) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <label className="meta-label" htmlFor="q-title">
          Title
        </label>
        {editable ? (
          <input id="q-title" className={fieldClasses} value={content.title} onChange={(e) => edit((c) => void (c.title = e.target.value))} />
        ) : (
          <p className="font-semibold text-foreground">{content.title}</p>
        )}
      </div>

      <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-semibold text-foreground">Consent letter</summary>
        <div className="mt-2 space-y-2 text-sm">
          {content.consent.body.map((p, i) =>
            editable ? (
              <textarea
                key={i}
                className={cn(fieldClasses, "min-h-[80px] py-2")}
                value={p}
                onChange={(e) => edit((c) => void (c.consent.body[i] = e.target.value))}
              />
            ) : (
              <p key={i} className="text-foreground">
                {p}
              </p>
            ),
          )}
          <p className="text-muted-foreground">
            {content.consent.signOff} {content.consent.signatory}
          </p>
        </div>
      </details>

      {content.sections.map((s, si) => (
        <SectionEditor key={s.id} section={s} index={si} objective={s.objectiveIndex !== null ? objectives[s.objectiveIndex] : null} editable={editable} edit={edit} />
      ))}
    </div>
  );
}

function SectionEditor({
  section: s,
  index: si,
  objective,
  editable,
  edit,
}: {
  section: QuestionnaireSection;
  index: number;
  objective: string | null | undefined;
  editable: boolean;
  edit: (fn: (c: QuestionnaireContent) => void) => void;
}) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-foreground">
          Section {s.letter}: {s.title}
        </p>
        {objective ? <p className="text-xs text-muted-foreground">Measures: {objective}</p> : null}
        {s.kind === "LIKERT" && s.scale ? <p className="text-xs text-muted-foreground">Scale: {s.scale.labels.map((l, i) => `${l} (${s.scale!.scores[i]})`).join(" · ")}</p> : null}
      </div>
      <ol className="space-y-2">
        {s.items.map((it, ii) => (
          <li key={it.id} className="flex items-start gap-2">
            <span className="mt-3 w-6 shrink-0 text-right font-mono text-xs text-muted-foreground">{ii + 1}.</span>
            <div className="min-w-0 flex-1 space-y-1">
              {editable ? (
                <textarea
                  className={cn(fieldClasses, "min-h-[48px] py-2")}
                  rows={2}
                  value={it.text}
                  onChange={(e) => edit((c) => void (c.sections[si].items[ii].text = e.target.value))}
                />
              ) : (
                <p className="pt-2 text-sm text-foreground">{it.text}</p>
              )}
              {s.kind === "CHOICE" ? (
                editable ? (
                  <input
                    className={cn(fieldClasses, "text-xs")}
                    aria-label="Options, separated by commas"
                    value={it.options.join(", ")}
                    onChange={(e) =>
                      edit(
                        (c) =>
                          void (c.sections[si].items[ii].options = e.target.value
                            .split(",")
                            .map((o) => o.trim())
                            .filter((o, k, all) => o || k === all.length - 1)),
                      )
                    }
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">{it.options.join(" · ")}</p>
                )
              ) : null}
            </div>
            {editable ? (
              <button
                type="button"
                className="mt-2 rounded-md p-2 text-muted-foreground hover:bg-card hover:text-danger"
                aria-label={`Remove item ${ii + 1}`}
                onClick={() => edit((c) => void c.sections[si].items.splice(ii, 1))}
              >
                <LuTrash2 className="size-4" aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      {editable ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            edit((c) =>
              c.sections[si].items.push({ id: `${s.letter}${Date.now().toString(36)}`, text: "", options: s.kind === "CHOICE" ? ["", ""] : [] }),
            )
          }
        >
          <LuPlus className="size-4" aria-hidden />
          Add item
        </Button>
      ) : null}
    </div>
  );
}
