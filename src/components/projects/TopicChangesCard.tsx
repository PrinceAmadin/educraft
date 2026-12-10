"use client";

import * as React from "react";
import { LuCheck, LuLoaderCircle, LuPlus, LuX } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm";
import { Field } from "@/components/forms/Field";
import { FormSection } from "@/components/forms/FormSection";
import { KIND_HINT, KIND_LABEL, TOPIC_CHANGE_KINDS, type ChapterImpact, type Quote, type TopicChangeKind } from "@/lib/topic-change/rules";
import type { TopicChangeRow, TopicChangeView } from "@/lib/services/topic-change";
import { cn, formatDate, formatNaira } from "@/lib/utils";

/** Every sentence on this card, for the founder to read in one place. */
export const TOPIC_CHANGES_TEXT = {
  heading: "Topic changes",
  intro: "When the supervisor changes the topic, log it here. HQ checks the written chapters for the old wording, prices it from the CEO's fee table, and once it is applied changes the title, the aim and objectives, moves the dates and sends the chapters back to the specialist with a note.",
  current: "Current title",
  aim: "Aim",
  objectives: "Objectives",
  freeLeft: (n: number) => (n > 0 ? `${n} free refinement${n === 1 ? "" : "s"} left on this project.` : "The free refinement is used: another one is charged as a small expansion."),
  feesUnset: "The CEO has not set the expansion fees yet, so an expansion cannot be quoted (Settings > Services > Topic changes).",
  logButton: "Log a topic change",
  formTitle: "New topic change",
  kind: "What changed",
  size: "Size of the expansion",
  small: "Small (one more variable or objective)",
  large: "Large (new data, method or population)",
  newTitle: "New title, exactly as the supervisor approved it",
  newAim: "Aim (change it only if it no longer fits)",
  newObjectives: "Objectives, one per line (change only if they no longer fit)",
  supervisorNote: "What the supervisor asked for, and how they approved it",
  supervisorHint: "For example: \"Make it specific to TikTok. Approved on WhatsApp, 9 Dec, screenshot in Files.\"",
  instructions: "Your instructions to the specialist (optional)",
  reuse: "Share of the old work that still fits (%)",
  reuseHint: "Lowers the restart fee. Literature in the same field often still fits.",
  extraDays: "Extra days for the client's delivery date",
  chapters: "Chapters to send back to the specialist",
  noChapters: "No chapter is written yet: only the title and the aim change.",
  suggestion: (kind: string, overlap: number) => `HQ's reading: this looks like "${kind.toLowerCase()}" (${Math.round(overlap * 100)}% of the old title's words kept). You decide.`,
  scan: "Where the old wording appears",
  scanLine: (i: ChapterImpact) => `Chapter ${i.chapter}: title ${i.title}, aim ${i.aim}, objectives ${i.objectives}`,
  scanError: "The chapters could not be read, so nothing was scanned:",
  price: "Price",
  save: "Log it",
  cancelForm: "Close",
  history: "History",
  none: "No topic change on this project yet.",
  status: { QUOTED: "Waiting for the client", ACCEPTED: "Accepted", DONE: "Applied", CANCELLED: "Cancelled" } as Record<TopicChangeRow["status"], string>,
  freeStatus: "Free: apply it when ready",
  feeLine: (r: TopicChangeRow) => (r.fee > 0 ? `${formatNaira(r.fee)} (${r.feePercent}% of the price): ${formatNaira(r.priceBefore)} to ${formatNaira(r.priceAfter)}` : r.free ? "Free" : "No fee"),
  requiredLine: (n: number) => `Starts once ${formatNaira(n)} in total is paid.`,
  accept: "Client agreed: add the fee",
  confirmAccept: (r: TopicChangeRow) => ({
    title: `Add ${formatNaira(r.fee)} to the order?`,
    description: `Do this only when the client has agreed. The price becomes ${formatNaira(r.priceAfter)}; the worker and the commissions are paid on the increase at this project's rates.`,
    confirmLabel: "Add the fee",
  }),
  apply: "Apply it",
  confirmApply: (r: TopicChangeRow) => ({
    title: "Apply this topic change?",
    description: `The title becomes "${r.newTitle}"${r.chapters.length ? `, and Chapter${r.chapters.length > 1 ? "s" : ""} ${r.chapters.join(", ")} go back to the specialist with a note` : ""}. The client is told.`,
    confirmLabel: "Apply it",
  }),
  onTrust: "Start on trust (CEO)",
  confirmTrust: {
    title: "Start the new topic before the top-up is paid?",
    description: "The specialist starts on the new topic now. The client still owes the top-up.",
    confirmLabel: "Start on trust",
  },
  cancel: "Cancel it",
  cancelReason: "Why it is cancelled",
  confirmCancel: "Cancel the change",
  applied: (iso: string) => `Applied ${formatDate(new Date(iso))}.`,
  logLine: (l: { chapter: number; outcome: string; error?: string }) =>
    `Chapter ${l.chapter}: ${l.outcome === "not-sent" ? `not sent (${l.error ?? "error"})` : "sent back to the specialist"}`,
  loadError: "The topic changes could not be loaded.",
};

type Preview = {
  suggestion: { kind: string; overlap: number };
  quote: Quote;
  written: number[];
  impact: ChapterImpact[];
  scanError: string | null;
  defaultChapters: number[];
};

type Form = {
  kind: TopicChangeKind;
  expandSize: "SMALL" | "LARGE";
  newTitle: string;
  newAim: string;
  newObjectives: string;
  supervisorNote: string;
  instructions: string;
  reusePercent: string;
  extraDays: string;
  chapters: number[] | null;
};

export function TopicChangesCard({ endpoint, isSuperAdmin }: { endpoint: string; isSuperAdmin: boolean }) {
  const confirm = useConfirm();
  const [view, setView] = React.useState<TopicChangeView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<Form | null>(null);
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const [cancelling, setCancelling] = React.useState<{ id: string; reason: string } | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as (TopicChangeView & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? TOPIC_CHANGES_TEXT.loadError);
      setView(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : TOPIC_CHANGES_TEXT.loadError);
    }
  }, [endpoint]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function post<T>(body: Record<string, unknown>, key: string): Promise<T | null> {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error ?? "That did not work. Try again.");
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  // The price and the scan follow the kind, size, title and reuse (debounced).
  const previewKey = form ? `${form.kind}|${form.expandSize}|${form.newTitle}|${form.reusePercent}` : "";
  React.useEffect(() => {
    if (!form) return;
    const t = window.setTimeout(async () => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", kind: form.kind, expandSize: form.expandSize, newTitle: form.newTitle, reusePercent: Number(form.reusePercent) || 0 }),
      }).catch(() => null);
      const data = res ? ((await res.json().catch(() => null)) as Preview | null) : null;
      if (res?.ok && data) setPreview(data);
    }, 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, endpoint]);

  function openForm() {
    if (!view) return;
    setPreview(null);
    setForm({
      kind: "REFINE",
      expandSize: "SMALL",
      newTitle: view.title,
      newAim: view.aim ?? "",
      newObjectives: view.objectives.join("\n"),
      supervisorNote: "",
      instructions: "",
      reusePercent: "0",
      extraDays: "0",
      chapters: null,
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form || !view) return;
    const objectives = form.newObjectives.split("\n").map((s) => s.trim()).filter(Boolean);
    const ok = await post<TopicChangeRow>(
      {
        action: "log",
        kind: form.kind,
        expandSize: form.kind === "EXPAND" ? form.expandSize : null,
        newTitle: form.newTitle,
        newAim: form.newAim.trim() || null,
        newObjectives: objectives.length ? objectives : null,
        supervisorNote: form.supervisorNote,
        instructions: form.instructions.trim() || null,
        chapters: form.chapters ?? preview?.defaultChapters ?? null,
        reusePercent: form.kind === "REPLACE" ? Number(form.reusePercent) || 0 : 0,
        extraDays: Number(form.extraDays) || 0,
      },
      "log"
    );
    if (ok) {
      setForm(null);
      setPreview(null);
      await load();
    }
  }

  async function act(r: TopicChangeRow, action: "accept" | "apply" | "trust") {
    const opts = action === "accept" ? TOPIC_CHANGES_TEXT.confirmAccept(r) : action === "apply" ? TOPIC_CHANGES_TEXT.confirmApply(r) : TOPIC_CHANGES_TEXT.confirmTrust;
    if (!(await confirm(opts))) return;
    const body = action === "trust" ? { action: "apply", changeId: r.id, onTrust: true } : { action, changeId: r.id };
    const ok = await post(body, `${action}:${r.id}`);
    if (ok) await load();
  }

  async function cancelChange() {
    if (!cancelling) return;
    const ok = await post({ action: "cancel", changeId: cancelling.id, reason: cancelling.reason }, `cancel:${cancelling.id}`);
    if (ok) {
      setCancelling(null);
      await load();
    }
  }

  if (!view) return error ? <p className="text-sm text-danger">{error}</p> : <p className="text-sm text-muted-foreground">Loading…</p>;

  const spin = (key: string) => (busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null);
  const open = view.changes.some((c) => c.status === "QUOTED" || c.status === "ACCEPTED");
  const chosen = form ? (form.chapters ?? preview?.defaultChapters ?? []) : [];
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-foreground">{TOPIC_CHANGES_TEXT.heading}</h2>
        <p className="text-sm text-muted-foreground">{TOPIC_CHANGES_TEXT.intro}</p>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="meta-label">{TOPIC_CHANGES_TEXT.current}</dt>
            <dd className="mt-1 font-medium text-foreground">{view.title || "Not set"}</dd>
          </div>
          {view.aim ? (
            <div>
              <dt className="meta-label">{TOPIC_CHANGES_TEXT.aim}</dt>
              <dd className="mt-1 text-foreground">{view.aim}</dd>
            </div>
          ) : null}
          {view.objectives.length ? (
            <div>
              <dt className="meta-label">{TOPIC_CHANGES_TEXT.objectives}</dt>
              <dd className="mt-1">
                <ol className="list-decimal space-y-1 pl-5 text-foreground">
                  {view.objectives.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ol>
              </dd>
            </div>
          ) : null}
        </dl>
        <p className="text-sm text-muted-foreground">{TOPIC_CHANGES_TEXT.freeLeft(view.freeRefinementsLeft)}</p>
        {view.fees.expandSmallPercent === null || view.fees.expandLargePercent === null ? <p className="text-sm text-gold">{TOPIC_CHANGES_TEXT.feesUnset}</p> : null}
        {!form && !open ? (
          <Button type="button" onClick={openForm}>
            <LuPlus className="size-4" aria-hidden />
            {TOPIC_CHANGES_TEXT.logButton}
          </Button>
        ) : null}
      </section>

      {error ? <p className="text-sm text-danger">{error}</p> : null}

      {form ? (
        <form onSubmit={submit} className="space-y-8">
          <FormSection title={TOPIC_CHANGES_TEXT.formTitle}>
            <Field label={TOPIC_CHANGES_TEXT.kind} htmlFor="tc-kind" hint={KIND_HINT[form.kind]}>
              <Select id="tc-kind" value={form.kind} onChange={(e) => set({ kind: e.target.value as TopicChangeKind, chapters: null })}>
                {TOPIC_CHANGE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
            </Field>
            {form.kind === "EXPAND" ? (
              <Field label={TOPIC_CHANGES_TEXT.size} htmlFor="tc-size">
                <Select id="tc-size" value={form.expandSize} onChange={(e) => set({ expandSize: e.target.value as "SMALL" | "LARGE" })}>
                  <option value="SMALL">{TOPIC_CHANGES_TEXT.small}</option>
                  <option value="LARGE">{TOPIC_CHANGES_TEXT.large}</option>
                </Select>
              </Field>
            ) : null}
            <Field label={TOPIC_CHANGES_TEXT.newTitle} htmlFor="tc-title" required>
              <Textarea id="tc-title" rows={2} value={form.newTitle} onChange={(e) => set({ newTitle: e.target.value })} />
            </Field>
            {preview && preview.suggestion.kind !== form.kind && (form.kind === "REFINE" || form.kind === "REPLACE") ? (
              <p className="text-sm text-muted-foreground">{TOPIC_CHANGES_TEXT.suggestion(KIND_LABEL[preview.suggestion.kind as TopicChangeKind], preview.suggestion.overlap)}</p>
            ) : null}
            {view.aim !== null || view.objectives.length ? (
              <>
                <Field label={TOPIC_CHANGES_TEXT.newAim} htmlFor="tc-aim">
                  <Textarea id="tc-aim" rows={2} value={form.newAim} onChange={(e) => set({ newAim: e.target.value })} />
                </Field>
                <Field label={TOPIC_CHANGES_TEXT.newObjectives} htmlFor="tc-obj">
                  <Textarea id="tc-obj" rows={4} value={form.newObjectives} onChange={(e) => set({ newObjectives: e.target.value })} />
                </Field>
              </>
            ) : null}
            <Field label={TOPIC_CHANGES_TEXT.supervisorNote} htmlFor="tc-sup" hint={TOPIC_CHANGES_TEXT.supervisorHint} required>
              <Textarea id="tc-sup" rows={3} value={form.supervisorNote} onChange={(e) => set({ supervisorNote: e.target.value })} />
            </Field>
            {form.kind === "REPLACE" ? (
              <Field label={TOPIC_CHANGES_TEXT.reuse} htmlFor="tc-reuse" hint={TOPIC_CHANGES_TEXT.reuseHint}>
                <Input id="tc-reuse" type="number" inputMode="numeric" min={0} max={100} value={form.reusePercent} onChange={(e) => set({ reusePercent: e.target.value })} />
              </Field>
            ) : null}
            <Field label={TOPIC_CHANGES_TEXT.extraDays} htmlFor="tc-days">
              <Input id="tc-days" type="number" inputMode="numeric" min={0} max={90} value={form.extraDays} onChange={(e) => set({ extraDays: e.target.value })} />
            </Field>
          </FormSection>

          <FormSection title={TOPIC_CHANGES_TEXT.chapters}>
            {preview && preview.written.length === 0 ? <p className="text-sm text-muted-foreground">{TOPIC_CHANGES_TEXT.noChapters}</p> : null}
            {preview && preview.written.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {preview.written.map((n) => {
                  const on = chosen.includes(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set({ chapters: on ? chosen.filter((c) => c !== n) : [...chosen, n].sort((a, b) => a - b) })}
                      className={cn("inline-flex min-h-12 items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors", on ? "bg-primary text-primary-foreground" : "bg-zone text-foreground")}
                    >
                      {on ? <LuCheck className="size-4" aria-hidden /> : null}
                      Chapter {n}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {preview?.impact.length ? (
              <div className="space-y-1">
                <p className="meta-label">{TOPIC_CHANGES_TEXT.scan}</p>
                {preview.impact.map((i) => (
                  <p key={i.chapter} className="font-mono text-xs text-muted-foreground">
                    {TOPIC_CHANGES_TEXT.scanLine(i)}
                  </p>
                ))}
              </div>
            ) : null}
            {preview?.scanError ? <p className="text-sm text-gold">{TOPIC_CHANGES_TEXT.scanError} {preview.scanError}</p> : null}
            <Field label={TOPIC_CHANGES_TEXT.instructions} htmlFor="tc-ins">
              <Textarea id="tc-ins" rows={2} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} />
            </Field>
          </FormSection>

          <FormSection title={TOPIC_CHANGES_TEXT.price}>
            {!preview ? <p className="text-sm text-muted-foreground">Working it out…</p> : null}
            {preview && !preview.quote.ok ? <p className="text-sm text-danger">{preview.quote.error}</p> : null}
            {preview && preview.quote.ok ? (
              <div className="space-y-1 text-sm">
                <p className="font-mono text-base font-medium text-foreground">
                  {preview.quote.fee > 0 ? `${formatNaira(preview.quote.fee)}: ${formatNaira(preview.quote.priceBefore)} to ${formatNaira(preview.quote.priceAfter)}` : "No fee"}
                </p>
                {preview.quote.lines.map((l, i) => (
                  <p key={i} className="text-muted-foreground">
                    {l}
                  </p>
                ))}
              </div>
            ) : null}
          </FormSection>

          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setForm(null)}>
              {TOPIC_CHANGES_TEXT.cancelForm}
            </Button>
            <Button type="submit" disabled={busy !== null || !preview || !preview.quote.ok}>
              {spin("log")}
              {TOPIC_CHANGES_TEXT.save}
            </Button>
          </div>
        </form>
      ) : null}

      <section className="space-y-4">
        <h3 className="meta-label">{TOPIC_CHANGES_TEXT.history}</h3>
        {view.changes.length === 0 ? <p className="text-sm text-muted-foreground">{TOPIC_CHANGES_TEXT.none}</p> : null}
        <ol className="space-y-4">
          {view.changes.map((r) => (
            <li key={r.id} className={cn("space-y-3 rounded-2xl p-4", r.status === "CANCELLED" ? "bg-zone/60 opacity-70" : "bg-zone")}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">#{r.number}</span>
                <span className="font-semibold text-foreground">{r.kindLabel}</span>
                <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-medium text-foreground">
                  {r.status === "QUOTED" && r.fee === 0 ? TOPIC_CHANGES_TEXT.freeStatus : TOPIC_CHANGES_TEXT.status[r.status]}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(new Date(r.createdAt))}
                  {r.requestedByName ? `, ${r.requestedByName}` : ""}
                </span>
              </div>
              <div className="space-y-1 text-sm">
                <p className="text-muted-foreground line-through">{r.oldTitle || "No title"}</p>
                <p className="font-medium text-foreground">{r.newTitle}</p>
                {r.newAim ? <p className="text-foreground">Aim: {r.newAim}</p> : null}
                {r.newObjectives.length ? <p className="text-foreground">Objectives changed ({r.newObjectives.length}).</p> : null}
              </div>
              <p className="text-sm text-muted-foreground">{r.supervisorNote}</p>
              <p className="font-mono text-sm text-foreground">{TOPIC_CHANGES_TEXT.feeLine(r)}</p>
              {r.kind === "REPLACE" && r.requiredPaid > 0 && r.status !== "DONE" ? (
                <p className="text-sm text-foreground">
                  {TOPIC_CHANGES_TEXT.requiredLine(r.requiredPaid)} Paid so far: {formatNaira(view.moneyIn)}.
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground">
                Chapters: {r.chapters.length ? r.chapters.join(", ") : "none"}
                {r.extraDays ? ` · ${r.extraDays} extra day${r.extraDays > 1 ? "s" : ""}` : ""}
                {r.onTrust ? " · started on trust" : ""}
              </p>
              {r.appliedAt ? <p className="text-sm text-success">{TOPIC_CHANGES_TEXT.applied(r.appliedAt)}</p> : null}
              {r.applyLog.length ? (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {r.applyLog.map((l) => (
                    <li key={l.chapter} className={l.outcome === "not-sent" ? "text-danger" : undefined}>
                      {TOPIC_CHANGES_TEXT.logLine(l)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {r.cancelReason ? <p className="text-sm text-muted-foreground">Cancelled: {r.cancelReason}</p> : null}

              {r.status === "QUOTED" || r.status === "ACCEPTED" ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {r.status === "QUOTED" && r.fee > 0 ? (
                      <Button type="button" disabled={busy !== null} onClick={() => act(r, "accept")}>
                        {spin(`accept:${r.id}`)}
                        {TOPIC_CHANGES_TEXT.accept}
                      </Button>
                    ) : null}
                    {r.refusals.apply === null ? (
                      <Button type="button" disabled={busy !== null} onClick={() => act(r, "apply")}>
                        {spin(`apply:${r.id}`)}
                        {TOPIC_CHANGES_TEXT.apply}
                      </Button>
                    ) : null}
                    {isSuperAdmin && r.kind === "REPLACE" && r.status === "ACCEPTED" && r.refusals.apply !== null ? (
                      <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => act(r, "trust")}>
                        {spin(`trust:${r.id}`)}
                        {TOPIC_CHANGES_TEXT.onTrust}
                      </Button>
                    ) : null}
                    <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setCancelling({ id: r.id, reason: "" })}>
                      <LuX className="size-4" aria-hidden />
                      {TOPIC_CHANGES_TEXT.cancel}
                    </Button>
                  </div>
                  {r.refusals.apply !== null && !(r.status === "QUOTED" && r.fee > 0) ? <p className="text-xs text-muted-foreground">{r.refusals.apply}</p> : null}
                  {cancelling?.id === r.id ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        aria-label={TOPIC_CHANGES_TEXT.cancelReason}
                        placeholder={TOPIC_CHANGES_TEXT.cancelReason}
                        value={cancelling.reason}
                        onChange={(e) => setCancelling({ id: r.id, reason: e.target.value })}
                      />
                      <Button type="button" variant="destructive" disabled={busy !== null || cancelling.reason.trim().length < 3} onClick={cancelChange}>
                        {spin(`cancel:${r.id}`)}
                        {TOPIC_CHANGES_TEXT.confirmCancel}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
