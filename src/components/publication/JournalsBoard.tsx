"use client";

import * as React from "react";
import { LuChevronDown, LuCircleAlert, LuCircleCheck, LuExternalLink, LuFileText, LuLoaderCircle, LuPlus, LuTrash2, LuUpload, LuX } from "react-icons/lu";
import { Field } from "@/components/forms/Field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { GUIDE_MAX_BYTES, INDEX_STATUSES, JOURNAL_RULES, JOURNAL_TEXT, type IndexStatus, type JournalRule, type JournalRuleKey, type JournalRuleValue } from "@/lib/publication/journal-rules";
import type { JournalView } from "@/lib/services/publication/journals";
import { cn, formatDate } from "@/lib/utils";

type RuleDef = (typeof JOURNAL_RULES)[number];
const asText = (v: JournalRuleValue | undefined) => (v === undefined ? "" : Array.isArray(v) ? v.join(", ") : String(v));
const choicesOf = (def: RuleDef) => ("choices" in def ? (def.choices as readonly { value: string; label: string }[]) : null);

async function send(url: string, init: RequestInit): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  try {
    const res = await fetch(url, init);
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, json: res.ok ? json : { error: json.error ?? `Something went wrong (HTTP ${res.status}).` } };
  } catch {
    return { ok: false, json: { error: "Could not reach EduCraft HQ. Check your connection and try again." } };
  }
}
const patchInit = (body: unknown): RequestInit => ({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** One rule: its value, the guide's line it came from, and whether a person has confirmed it. */
function RuleRow({ journalId, def, rule, guideRead, needed, onSaved }: { journalId: string; def: RuleDef; rule: JournalRule | undefined; guideRead: boolean; needed: boolean; onSaved: () => Promise<void> }) {
  const [value, setValue] = React.useState(asText(rule?.value));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const choices = choicesOf(def);
  const id = `${journalId}-${def.key}`;
  const changed = value.trim() !== asText(rule?.value);
  const required = needed;

  async function save(body: { value: string | null; confirmed: boolean }) {
    setBusy(true);
    setError(null);
    const { ok, json } = await send(`/api/admin/journals/${journalId}`, patchInit({ rule: { key: def.key as JournalRuleKey, ...body } }));
    if (ok) await onSaved();
    else setError(String(json.error));
    setBusy(false);
  }

  return (
    <li className="grid gap-x-6 gap-y-3 py-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label htmlFor={id} className="text-sm font-medium text-foreground">
            {def.label}
            {required ? <span className="text-danger"> *</span> : null}
          </label>
          <span className={cn("text-xs", rule?.confirmed && !changed ? "text-success" : "text-muted-foreground")}>{!rule ? (guideRead ? "Not in the guide" : "Not confirmed") : rule.confirmed && !changed ? (rule.by === "HQ" ? "Confirmed by HQ" : "Confirmed") : rule.check ? "For you to decide" : "To confirm"}</span>
        </div>
        {choices ? (
          <Select id={id} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">{guideRead ? "The guide does not say" : "Not confirmed"}</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        ) : (
          <Input id={id} value={value} onChange={(e) => setValue(e.target.value)} inputMode={def.kind === "number" ? "numeric" : undefined} disabled={busy} className="min-h-[48px]" placeholder={guideRead ? "The guide does not say" : "Not confirmed"} />
        )}
        {rule?.quote && !changed ? (
          <p className="break-words text-sm text-muted-foreground">
            From the guide: <q>{rule.quote}</q>
          </p>
        ) : !rule && guideRead && required ? (
          <p className="text-xs text-muted-foreground">{JOURNAL_TEXT.notInGuide}</p>
        ) : def.hint ? (
          <p className="text-xs text-muted-foreground">{def.hint}</p>
        ) : null}
        {rule?.check && !changed ? <p className={cn("text-xs", rule.confirmed ? "text-muted-foreground" : "text-gold")}>HQ: {rule.check}</p> : null}
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
      <div className="flex gap-2 md:pb-0.5">
        {value.trim() && (changed || !rule?.confirmed) ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => save({ value: value.trim(), confirmed: true })}>
            {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuCircleCheck aria-hidden />}
            Confirm
          </Button>
        ) : null}
        {rule && !value.trim() ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => save({ value: null, confirmed: false })}>
            Clear this rule
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ScopusForm({ journal, onSaved }: { journal: JournalView; onSaved: () => Promise<void> }) {
  const [status, setStatus] = React.useState<IndexStatus>(journal.indexStatus);
  const [on, setOn] = React.useState(journal.indexedOn?.slice(0, 10) ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const changed = status !== journal.indexStatus || (status !== "NOT_CHECKED" && on !== (journal.indexedOn?.slice(0, 10) ?? ""));
  async function save() {
    setBusy(true);
    setError(null);
    const { ok, json } = await send(`/api/admin/journals/${journal.id}`, patchInit({ index: { status, on: on || null } }));
    if (ok) await onSaved();
    else setError(String(json.error));
    setBusy(false);
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {JOURNAL_TEXT.scopus}{" "}
        <a href={JOURNAL_TEXT.scopusUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
          Scopus Sources
          <LuExternalLink className="size-3.5" aria-hidden />
        </a>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Scopus" htmlFor={`${journal.id}-scopus`}>
          <Select id={`${journal.id}-scopus`} value={status} onChange={(e) => setStatus(e.target.value as IndexStatus)}>
            {INDEX_STATUSES.map((s) => (
              <option key={s} value={s}>
                {JOURNAL_TEXT.index[s]}
              </option>
            ))}
          </Select>
        </Field>
        {status !== "NOT_CHECKED" ? (
          <Field label="Date looked up" htmlFor={`${journal.id}-scopus-on`}>
            <Input id={`${journal.id}-scopus-on`} type="date" value={on} onChange={(e) => setOn(e.target.value)} className="min-h-[48px]" />
          </Field>
        ) : null}
      </div>
      {changed ? (
        <Button type="button" variant="outline" disabled={busy} onClick={save}>
          Save Scopus status
        </Button>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

/** HQ's own check: Opus 5.5 reads every rule against the whole guide, and looks the journal up in Scopus. */
function CheckPanel({ journal, onSaved }: { journal: JournalView; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const c = journal.check;
  const running = c?.status === "running";
  async function start() {
    setBusy(true);
    setError(null);
    const { ok, json } = await send(`/api/admin/journals/${journal.id}/check`, { method: "POST" });
    if (ok) await onSaved();
    else setError(String(json.error));
    setBusy(false);
  }
  const list = (xs: string[] | undefined) => (xs?.length ? xs.join(", ") : null);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">HQ&apos;s check</h3>
      {running ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LuLoaderCircle className="size-4 animate-spin" aria-hidden />
          HQ is checking every rule against the whole guide and looking the journal up in Scopus. This takes a minute or two.
        </p>
      ) : c ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            Checked {formatDate(c.at)}
            {c.by ? ` (started by ${c.by})` : ""}.
          </p>
          {c.status === "error" ? <p className="text-danger">The check could not finish: {c.error}</p> : null}
          {list(c.confirmed) ? <p className="text-foreground">Confirmed against the guide: {list(c.confirmed)}.</p> : null}
          {list(c.corrected) ? <p className="text-foreground">Corrected from the guide: {list(c.corrected)}.</p> : null}
          {c.forPerson?.length ? (
            <div className="space-y-1">
              <p className="font-medium text-gold">For you to decide:</p>
              <ul className="list-disc space-y-1 pl-5 text-foreground">
                {c.forPerson.map((p) => (
                  <li key={p.label}>
                    {p.label}: {p.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : c.status === "done" && c.confirmed ? (
            <p className="text-success">Nothing is left for you to decide.</p>
          ) : null}
          {c.scopus ? (
            <p className="text-foreground">
              Scopus: {c.scopus.status === "LISTED" ? "listed" : c.scopus.status === "NOT_LISTED" ? "not listed" : "could not be proved either way, so the status was left for you"}. {c.scopus.evidence}
              {c.scopus.url ? (
                <>
                  {" "}
                  <a href={c.scopus.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                    The page it used
                    <LuExternalLink className="size-3.5" aria-hidden />
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
          {c.error && c.status !== "error" ? <p className="text-danger">{c.error}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">HQ checks the rules and Scopus by itself each time a guide is uploaded. You can also ask it to check now.</p>
      )}
      <Button type="button" variant="outline" disabled={busy || running} onClick={start}>
        {busy || running ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuCircleCheck aria-hidden />}
        {c ? "Check again with HQ" : "Check with HQ"}
      </Button>
      <p className="text-xs text-muted-foreground">A check spends about ₦500 to ₦900 of Claude credit. Rules you confirmed yourself are never changed.</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}

function JournalRow({ journal, onSaved, startOpen = false }: { journal: JournalView; onSaved: () => Promise<void>; startOpen?: boolean }) {
  const confirm = useConfirm();
  const [open, setOpen] = React.useState(startOpen);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null);
  const file = React.useRef<HTMLInputElement>(null);
  const ready = journal.missing.length === 0;

  async function upload(f: File) {
    setBusy(true);
    setMessage(null);
    const body = new FormData();
    body.append("file", f);
    const { ok, json } = await send(`/api/admin/journals/${journal.id}`, { method: "POST", body });
    setMessage({ ok, text: String(ok ? json.message : json.error) });
    if (ok) await onSaved();
    setBusy(false);
  }

  async function remove() {
    if (!(await confirm({ title: `Remove ${journal.name}?`, description: "It leaves this page. Papers already written for it keep its rules, and adding it again brings them back.", confirmLabel: "Remove it", tone: "danger" }))) return;
    const { ok, json } = await send(`/api/admin/journals/${journal.id}`, { method: "DELETE" });
    if (ok) await onSaved();
    else setMessage({ ok, text: String(json.error) });
  }

  return (
    <li className="py-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-[48px] w-full items-start gap-3 rounded-md py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {ready ? <LuCircleCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden /> : <LuCircleAlert className="mt-0.5 size-5 shrink-0 text-gold" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-foreground">{journal.name}</span>
          <span className="block text-sm text-muted-foreground">
            {ready ? JOURNAL_TEXT.ready : JOURNAL_TEXT.notReady(journal.missing)}
            {" · "}
            {JOURNAL_TEXT.index[journal.indexStatus]}
            {journal.indexedOn ? ` (${formatDate(journal.indexedOn)})` : ""}
          </span>
        </span>
        <LuChevronDown className={cn("mt-1 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div className="space-y-8 pb-6 pt-2 sm:pl-8">
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">Guide for authors</h3>
            <p className="text-sm text-muted-foreground">
              {journal.guideFileName ? `Read from ${journal.guideFileName}${journal.guideReadAt ? ` on ${formatDate(journal.guideReadAt)}` : ""}.` : "Upload the guide as a PDF or Word file. If you only have the web page, print it to PDF first. Reading it spends a few naira of Claude credit."}
              {journal.guideUrl ? (
                <>
                  {" "}
                  <a href={journal.guideUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
                    Open the guide
                    <LuExternalLink className="size-3.5" aria-hidden />
                  </a>
                </>
              ) : null}
            </p>
            {journal.note ? <p className="text-sm text-muted-foreground">{journal.note}</p> : null}
            <label className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer", busy && "pointer-events-none opacity-50")}>
              {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuUpload aria-hidden />}
              {busy ? "Reading the guide" : journal.guideFileName ? "Upload a newer guide, or another page of it" : "Upload the guide"}
              <input
                ref={file}
                type="file"
                accept=".pdf,.docx,.txt"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
            </label>
            {message ? (
              <p className={cn("text-sm", message.ok ? "text-foreground" : "text-danger")} role="status">
                {message.text}
              </p>
            ) : null}
          </section>
          <CheckPanel journal={journal} onSaved={onSaved} />
          <section>
            <h3 className="text-sm font-semibold text-foreground">Rules</h3>
            <p className="mt-1 text-sm text-muted-foreground">HQ confirms each rule it can prove from the guide. Anything marked &quot;For you to decide&quot; or &quot;To confirm&quot; needs you. The starred ones are needed before a paper can be written.</p>
            <ul className="divide-y divide-border/60">
              {JOURNAL_RULES.map((def) => (
                <RuleRow key={`${def.key}-${asText(journal.rules[def.key]?.value)}-${journal.rules[def.key]?.confirmed}-${journal.rules[def.key]?.by ?? ""}`} journalId={journal.id} def={def} rule={journal.rules[def.key]} guideRead={!!journal.guideFileName} needed={"required" in def && !(def.key === "abstractMaxWords" && !!journal.rules.abstractMaxChars)} onSaved={onSaved} />
              ))}
            </ul>
          </section>
          <ScopusForm key={`${journal.indexStatus}-${journal.indexedOn}`} journal={journal} onSaved={onSaved} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{journal.confirmedAt ? `Last changed by ${journal.confirmedBy ?? "staff"} on ${formatDate(journal.confirmedAt)}` : "No rule confirmed yet"}</p>
            <Button type="button" variant="ghost" onClick={remove}>
              <LuTrash2 aria-hidden />
              Remove journal
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** The Journals page: each journal's rules, the guide they came from and its Scopus status. */
export function JournalsBoard({ initial }: { initial: JournalView[] }) {
  const [journals, setJournals] = React.useState(initial);
  const [adding, setAdding] = React.useState(false);
  const [form, setForm] = React.useState({ name: "", guideUrl: "" });
  const [guide, setGuide] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState<"adding" | "reading" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);

  const reload = React.useCallback(async () => {
    const { ok, json } = await send("/api/admin/journals", { cache: "no-store" });
    if (ok) setJournals(json.journals as JournalView[]);
    else setError(String(json.error));
  }, []);

  // While HQ checks a journal in the background, the page fetches it again every few seconds.
  const checking = journals.some((j) => j.check?.status === "running");
  React.useEffect(() => {
    if (!checking) return;
    const t = setInterval(() => void reload(), 8000);
    return () => clearInterval(t);
  }, [checking, reload]);

  function pickGuide(f: File | null) {
    setError(null);
    if (f && !/\.(pdf|docx|txt)$/i.test(f.name)) return setError("Choose the guide as a PDF or Word (.docx) file.");
    if (f && f.size > GUIDE_MAX_BYTES) return setError("The file is larger than 8 MB. Save only the guide's own page.");
    setGuide(f);
  }

  /** Adds the journal, then (when a file was chosen) reads its guide, so the rules are waiting to be confirmed. */
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy("adding");
    setError(null);
    setNotice(null);
    const { ok, json } = await send("/api/admin/journals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    if (!ok) {
      setError(String(json.error));
      setBusy(null);
      return;
    }
    const id = String(json.id);
    if (guide) {
      setBusy("reading");
      const body = new FormData();
      body.append("file", guide);
      const read = await send(`/api/admin/journals/${id}`, { method: "POST", body });
      setNotice(
        read.ok
          ? { ok: true, text: `${form.name.trim()} added. ${String(read.json.message)}` }
          : { ok: false, text: `${form.name.trim()} was added, but its guide could not be read: ${String(read.json.error)} Open the journal below and upload the guide again.` },
      );
    }
    setForm({ name: "", guideUrl: "" });
    setGuide(null);
    setAdding(false);
    setOpenId(id);
    await reload();
    setBusy(null);
  }

  return (
    <div className="max-w-4xl space-y-6">
      {adding ? (
        <form onSubmit={add} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Journal's full name" htmlFor="journal-name" required>
              <Input id="journal-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={3} maxLength={200} className="min-h-[48px]" />
            </Field>
            <Field label="Link to its guide for authors" htmlFor="journal-guide">
              <Input id="journal-guide" type="url" value={form.guideUrl} onChange={(e) => setForm((f) => ({ ...f, guideUrl: e.target.value }))} placeholder="https://" maxLength={500} className="min-h-[48px]" />
            </Field>
          </div>
          <Field label="Its guide for authors, as a file" htmlFor="journal-guide-file" hint="PDF or Word, up to 8 MB. HQ reads it, then checks every rule against it and looks the journal up in Scopus, so only what it cannot prove is left for you.">
            <div className="flex flex-wrap items-center gap-3">
              <label className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer", busy && "pointer-events-none opacity-50")}>
                <LuUpload aria-hidden />
                {guide ? "Choose another file" : "Choose the guide"}
                <input
                  id="journal-guide-file"
                  type="file"
                  accept=".pdf,.docx,.txt"
                  className="sr-only"
                  disabled={!!busy}
                  onChange={(e) => {
                    pickGuide(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
              </label>
              {guide ? (
                <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                  <LuFileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{guide.name}</span>
                  <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => setGuide(null)} aria-label="Remove the chosen file">
                    <LuX aria-hidden />
                  </Button>
                </span>
              ) : null}
            </div>
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={!!busy}>
              {busy ? <LuLoaderCircle className="animate-spin" aria-hidden /> : null}
              {busy === "reading" ? "Reading the guide" : guide ? "Add journal and read its guide" : "Add journal"}
            </Button>
            <Button type="button" variant="ghost" disabled={!!busy} onClick={() => { setAdding(false); setGuide(null); setError(null); }}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" onClick={() => setAdding(true)}>
          <LuPlus aria-hidden />
          Add a journal
        </Button>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? (
        <p className={cn("text-sm", notice.ok ? "text-foreground" : "text-danger")} role="status">
          {notice.text}
        </p>
      ) : null}
      {journals.length ? (
        <ul className="divide-y divide-border/60">
          {journals.map((j) => (
            <JournalRow key={j.id} journal={j} onSaved={reload} startOpen={j.id === openId} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No journals yet. Add the one the client wants to submit to.</p>
      )}
    </div>
  );
}
