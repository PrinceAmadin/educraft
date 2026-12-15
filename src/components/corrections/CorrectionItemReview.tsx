"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { diffWords } from "diff";
import {
  LuCheck,
  LuCircleHelp,
  LuLoaderCircle,
  LuMapPinOff,
  LuMessageCircleQuestion,
  LuPencil,
  LuPlus,
  LuRotateCcw,
  LuSend,
  LuSparkles,
  LuTriangleAlert,
  LuX,
} from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REVIEW_TEXT, plainLine } from "@/lib/corrections/proposals";
import type { OpsView, StaffItemView } from "@/lib/services/corrections/staff-view";
import { cn, formatDate } from "@/lib/utils";

/**
 * One supervisor correction with HQ's proposed fix and the worker's decision (Correction Arm, Phase 3).
 * The proposed edits are shown as before/after of the paragraph they change (side by side on a wide
 * screen, one above the other on a phone). The worker approves, edits then approves, rejects, asks the
 * client, sends it to another arm, has it proposed again, or undoes a decision. Nothing reaches the
 * chapter until Phase 4 applies what was approved.
 */
export function CorrectionItemReview({
  item,
  number,
  decideUrl,
  chapters,
}: {
  item: StaffItemView;
  number: number;
  /** POST endpoint for decisions; absent = read only. */
  decideUrl?: string;
  chapters: number[];
}) {
  const needsPlace = item.route === "PATCH" && !item.anchorFound && item.status !== "APPLIED";
  const shown = item.status === "APPROVED" || item.status === "EDITED" || item.status === "APPLIED" ? item.final : item.status === "PROPOSED" ? item.proposal : null;
  return (
    <li className="space-y-2 py-4 first:pt-1 last:pb-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-mono text-muted-foreground">{number}.</span>
        <span className="font-medium text-foreground">{item.chapter ? `Chapter ${item.chapter}` : "Whole work"}</span>
        <Chip>{item.kindLabel}</Chip>
        {item.route !== "PATCH" ? <Chip tone="primary">{item.routeLabel}</Chip> : null}
        {item.flagForCoo ? <Chip tone="danger">COO looks first</Chip> : null}
        {item.confidence === "low" ? <Chip tone="gold">Low confidence</Chip> : null}
        <StatusChip item={item} />
      </div>
      <p className="text-sm text-foreground">{item.interpretation}</p>
      <p className="whitespace-pre-line break-words text-sm italic text-muted-foreground">Supervisor: &ldquo;{item.supervisorSaid}&rdquo;</p>
      {item.anchor && item.anchorFound && !shown ? (
        <p className="break-words text-xs text-muted-foreground">
          In our text: <span className="text-foreground">&ldquo;{item.anchor}&rdquo;</span>
        </p>
      ) : null}
      {needsPlace && item.locationNote && !shown ? (
        <p className="flex items-start gap-1.5 text-xs text-gold">
          <LuMapPinOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>Location needed. {item.locationNote}</span>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">From: {item.sources.map((s) => s.words).join("; ")}</p>

      {item.status === "OPEN" && item.route === "PATCH" ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <LuLoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
          Waiting for a proposed fix.
        </p>
      ) : null}
      {item.status === "NEEDS_WRITING" && item.proposalNote ? <p className="text-sm text-gold">{item.proposalNote}</p> : null}
      {shown ? <OpsBlock ops={shown} title={item.status === "EDITED" ? "The approved change" : item.status === "PROPOSED" ? "Proposed fix" : "The approved fix"} /> : null}
      {item.question ? <QuestionBlock question={item.question} /> : null}
      {item.decision && item.status !== "ASKED" ? (
        <p className="text-xs text-muted-foreground">
          {item.statusLabel} by {item.decision.by ?? "staff"}
          {item.decision.at ? ` · ${formatDate(item.decision.at)}` : ""}
          {item.decision.note ? <span className="block whitespace-pre-line text-sm text-foreground">{item.decision.note}</span> : null}
        </p>
      ) : null}
      {decideUrl ? <Actions item={item} decideUrl={decideUrl} chapters={chapters} /> : null}
    </li>
  );
}

function StatusChip({ item }: { item: StaffItemView }) {
  const tone =
    item.status === "APPROVED" || item.status === "EDITED" || item.status === "APPLIED"
      ? "success"
      : item.status === "REJECTED"
        ? "muted"
        : item.status === "NEEDS_WRITING" || (item.status === "ASKED" && !item.question?.answer)
          ? "gold"
          : "primary";
  const label = item.status === "ASKED" && item.question?.answer ? "Client answered" : item.statusLabel;
  return <Chip tone={tone}>{label}</Chip>;
}

// ─── The before/after ────────────────────────────────────────────────────────

function OpsBlock({ ops, title }: { ops: OpsView; title: string }) {
  return (
    <div className="space-y-3 rounded-xl bg-card p-3 shadow-soft sm:p-4">
      <p className="meta-label">{title}</p>
      {ops.rationale ? <p className="text-sm text-muted-foreground">{ops.rationale}</p> : null}
      {ops.stale ? (
        <p className="flex items-start gap-1.5 text-sm text-gold">
          <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {REVIEW_TEXT.stale}
        </p>
      ) : null}
      {ops.edits.map((e, k) => (e.span ? <BeforeAfter key={k} before={e.span.before} after={e.span.prefix + e.replace + e.span.suffix} /> : <BeforeAfter key={k} before={e.find} after={e.replace} />))}
      {ops.sections.map((s, k) => (
        <div key={`s${k}`} className="space-y-1.5">
          <p className="text-xs font-medium text-success">New section{s.under ? ` under "${plainLine(s.under)}"` : " at the end of the chapter"}</p>
          <p className="text-sm font-semibold text-foreground">{s.heading}</p>
          {s.paragraphs.map((p, j) => (
            <p key={j} className="whitespace-pre-line break-words rounded-lg bg-success/10 px-2 py-1 text-sm text-foreground">
              {p}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One paragraph before and after a change, words removed and added marked (side by side on a wide screen). */
export function BeforeAfter({ before, after }: { before: string; after: string }) {
  const parts = React.useMemo(() => diffWords(plainLine(before), plainLine(after)), [before, after]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="min-w-0 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">Now</p>
        <p className="whitespace-pre-line break-words rounded-lg bg-zone px-2.5 py-2 text-sm leading-relaxed text-foreground">
          {parts.map((p, k) => (p.added ? null : <span key={k} className={p.removed ? "rounded-sm bg-danger/15 text-danger line-through decoration-danger/60" : undefined}>{p.value}</span>))}
        </p>
      </div>
      <div className="min-w-0 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">After the fix</p>
        <p className="whitespace-pre-line break-words rounded-lg bg-zone px-2.5 py-2 text-sm leading-relaxed text-foreground">
          {parts.map((p, k) => (p.removed ? null : <span key={k} className={p.added ? "rounded-sm bg-success/15 font-medium text-success" : undefined}>{p.value}</span>))}
        </p>
      </div>
    </div>
  );
}

function QuestionBlock({ question }: { question: NonNullable<StaffItemView["question"]> }) {
  return (
    <div className="space-y-1 rounded-xl bg-card p-3 text-sm shadow-soft">
      <p className="flex items-start gap-1.5 text-foreground">
        <LuMessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <span>
          <span className="font-medium">Asked the client{question.askedAt ? ` (${formatDate(question.askedAt)})` : ""}:</span> {question.text}
        </span>
      </p>
      {question.answer ? (
        <p className="whitespace-pre-line break-words pl-6 text-foreground">
          <span className="font-medium text-success">Answer{question.answeredAt ? ` (${formatDate(question.answeredAt)})` : ""}:</span> {question.answer}
        </p>
      ) : (
        <p className="pl-6 text-muted-foreground">Waiting for the client&rsquo;s answer.</p>
      )}
    </div>
  );
}

// ─── The decisions ───────────────────────────────────────────────────────────

type Form = null | "edit" | "reject" | "ask" | "route" | "repropose";

function Actions({ item, decideUrl, chapters }: { item: StaffItemView; decideUrl: string; chapters: number[] }) {
  const router = useRouter();
  const [form, setForm] = React.useState<Form>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function send(body: Record<string, unknown>, label: string): Promise<boolean> {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(decideUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Something went wrong. Try again.");
      setForm(null);
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  const s = item.status;
  const answered = s === "ASKED" && Boolean(item.question?.answer);
  const undecided = s === "OPEN" || s === "PROPOSED" || s === "NEEDS_WRITING";
  const waiting = s === "OPEN" && item.route === "PATCH";
  const stale = item.proposal?.stale ?? false;
  const buttons: React.ReactNode[] = [];
  const btn = (key: string, label: string, icon: React.ReactNode, onClick: () => void, variant: "default" | "outline" | "ghost" = "outline") => (
    <Button key={key} type="button" variant={variant} onClick={onClick} disabled={busy !== null} className={variant === "ghost" ? "text-primary" : undefined}>
      {busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {label}
    </Button>
  );
  const toggle = (f: Form) => () => {
    setError(null);
    setForm((cur) => (cur === f ? null : f));
  };

  if (s === "PROPOSED" && !stale) {
    buttons.push(btn("approve", "Approve", <LuCheck className="size-4" aria-hidden />, () => void send({ action: "approve", itemId: item.id }, "approve"), "default"));
    buttons.push(btn("edit", "Edit", <LuPencil className="size-4" aria-hidden />, toggle("edit")));
  }
  if ((s === "PROPOSED" && stale) || s === "NEEDS_WRITING" || answered) buttons.push(btn("edit", "Write the change", <LuPencil className="size-4" aria-hidden />, toggle("edit"), s === "NEEDS_WRITING" ? "default" : "outline"));
  if (s === "OPEN" && item.route !== "PATCH") {
    buttons.push(btn("route", REVIEW_TEXT.routeAction[item.route], <LuSend className="size-4" aria-hidden />, toggle("route"), "default"));
  }
  if ((undecided && !waiting) || answered) buttons.push(btn("repropose", s === "OPEN" ? "Propose a text fix" : "Propose again", <LuSparkles className="size-4" aria-hidden />, toggle("repropose")));
  if (undecided && !waiting) buttons.push(btn("ask", "Ask the client", <LuCircleHelp className="size-4" aria-hidden />, toggle("ask")));
  if ((undecided && !waiting) || s === "ASKED") buttons.push(btn("reject", "Reject", <LuX className="size-4" aria-hidden />, toggle("reject"), "ghost"));
  if (!undecided && s !== "APPLIED") {
    buttons.push(btn("reopen", s === "ASKED" && !answered ? "Withdraw the question" : "Undo", <LuRotateCcw className="size-4" aria-hidden />, () => void send({ action: "reopen", itemId: item.id }, "reopen"), "ghost"));
  }
  if (!buttons.length) return null;

  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap gap-2">{buttons}</div>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      {form === "edit" ? <EditForm item={item} chapters={chapters} busy={busy !== null} onSave={(body) => send({ action: "edit", itemId: item.id, ...body }, "save")} onCancel={() => setForm(null)} /> : null}
      {form === "reject" ? (
        <NoteForm id={`reject-${item.id}`} label="Why is this correction rejected?" required submit="Reject it" busy={busy !== null} onCancel={() => setForm(null)} onSubmit={(note) => send({ action: "reject", itemId: item.id, note }, "save")} />
      ) : null}
      {form === "ask" ? (
        <NoteForm
          id={`ask-${item.id}`}
          label="Your question for the client (they see it on their Corrections tab)"
          initial={`About your supervisor's note "${item.supervisorSaid.slice(0, 160)}${item.supervisorSaid.length > 160 ? "…" : ""}": `}
          required
          submit="Send the question"
          busy={busy !== null}
          onCancel={() => setForm(null)}
          onSubmit={(question) => send({ action: "ask", itemId: item.id, question }, "save")}
        />
      ) : null}
      {form === "route" ? (
        <NoteForm id={`route-${item.id}`} label="A note for the COO (optional)" submit={REVIEW_TEXT.routeAction[item.route]} busy={busy !== null} onCancel={() => setForm(null)} onSubmit={(note) => send({ action: "route", itemId: item.id, note }, "save")} />
      ) : null}
      {form === "repropose" ? (
        <ReproposeForm item={item} chapters={chapters} busy={busy !== null} onCancel={() => setForm(null)} onSubmit={(body) => send({ action: "repropose", itemId: item.id, ...body }, "save")} />
      ) : null}
    </div>
  );
}

function NoteForm({
  id,
  label,
  initial = "",
  required,
  submit,
  busy,
  onSubmit,
  onCancel,
}: {
  id: string;
  label: string;
  initial?: string;
  required?: boolean;
  submit: string;
  busy: boolean;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = React.useState(initial);
  return (
    <div className="space-y-2 rounded-xl bg-card p-3 shadow-soft sm:p-4">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} autoFocus />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => onSubmit(text.trim())} disabled={busy || (required && text.trim().length < 3)}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {submit}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ChapterPick({ id, value, onChange, chapters }: { id: string; value: string; onChange: (v: string) => void; chapters: number[] }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Which chapter is it in?</Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a chapter</option>
        {chapters.map((c) => (
          <option key={c} value={String(c)}>
            Chapter {c}
          </option>
        ))}
      </Select>
    </div>
  );
}

function ReproposeForm({ item, chapters, busy, onSubmit, onCancel }: { item: StaffItemView; chapters: number[]; busy: boolean; onSubmit: (b: { hint: string; chapter: number | null }) => void; onCancel: () => void }) {
  const [hint, setHint] = React.useState(item.workerHint ?? "");
  const [chapter, setChapter] = React.useState(item.chapter ? String(item.chapter) : "");
  const id = `hint-${item.id}`;
  return (
    <div className="space-y-3 rounded-xl bg-card p-3 shadow-soft sm:p-4">
      {!item.chapter ? <ChapterPick id={`ch-${item.id}`} value={chapter} onChange={setChapter} chapters={chapters} /> : null}
      <div className="space-y-1.5">
        <Label htmlFor={id}>What should the fix do differently? (optional)</Label>
        <Textarea id={id} value={hint} onChange={(e) => setHint(e.target.value)} rows={3} maxLength={1000} placeholder="For example: keep the second sentence, only change the term." />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => onSubmit({ hint: hint.trim(), chapter: chapter ? Number(chapter) : null })} disabled={busy || (!item.chapter && !chapter)}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSparkles className="size-4" aria-hidden />}
          Propose again
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface EditRow {
  find: string;
  replace: string;
  /** From the proposal: the passage is fixed; only the new text is edited. */
  locked: boolean;
}
interface SectionRow {
  under: string;
  heading: string;
  body: string;
}

/**
 * Edit HQ's fix, or write one: each change is a passage copied exactly from our chapter and its new
 * text, previewed as before/after while typing. The server checks every change against the chapter.
 */
function EditForm({
  item,
  chapters,
  busy,
  onSave,
  onCancel,
}: {
  item: StaffItemView;
  chapters: number[];
  busy: boolean;
  onSave: (b: { chapter: number | null; edits: { find: string; replace: string }[]; sections: { under: string; heading: string; paragraphs: string[] }[] }) => void;
  onCancel: () => void;
}) {
  const base = item.status === "PROPOSED" && item.proposal && !item.proposal.stale ? item.proposal : null;
  const [rows, setRows] = React.useState<EditRow[]>(() =>
    base?.edits.length ? base.edits.map((e) => ({ find: e.find, replace: e.replace, locked: true })) : base?.sections.length ? [] : [{ find: item.anchorFound ? (item.anchor ?? "") : "", replace: "", locked: false }],
  );
  const [sections, setSections] = React.useState<SectionRow[]>(() => (base?.sections ?? []).map((s) => ({ under: s.under, heading: s.heading, body: s.paragraphs.join("\n\n") })));
  const [chapter, setChapter] = React.useState(item.chapter ? String(item.chapter) : "");
  const set = (k: number, patch: Partial<EditRow>) => setRows((r) => r.map((x, i) => (i === k ? { ...x, ...patch } : x)));
  const setSec = (k: number, patch: Partial<SectionRow>) => setSections((r) => r.map((x, i) => (i === k ? { ...x, ...patch } : x)));
  const usable = rows.filter((r) => r.find.trim() && r.find !== r.replace);
  const ready = (usable.length > 0 || sections.some((s) => s.heading.trim() && s.body.trim())) && (item.chapter != null || chapter !== "");

  return (
    <div className="space-y-4 rounded-xl bg-card p-3 shadow-soft sm:p-4">
      {!item.chapter ? <ChapterPick id={`edit-ch-${item.id}`} value={chapter} onChange={setChapter} chapters={chapters} /> : null}
      {rows.map((r, k) => (
        <div key={k} className="space-y-2">
          {r.locked ? (
            <p className="text-xs text-muted-foreground">
              Change {k + 1}: our text <span className="text-foreground">&ldquo;{plainLine(r.find).slice(0, 140)}{r.find.length > 140 ? "…" : ""}&rdquo;</span>
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`find-${item.id}-${k}`}>Change {k + 1}: the passage in our chapter, copied exactly</Label>
              <Textarea id={`find-${item.id}-${k}`} value={r.find} onChange={(e) => set(k, { find: e.target.value })} rows={2} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`replace-${item.id}-${k}`}>{r.locked ? "Becomes" : "Replace it with"}</Label>
            <Textarea id={`replace-${item.id}-${k}`} value={r.replace} onChange={(e) => set(k, { replace: e.target.value })} rows={4} />
          </div>
          {r.find.trim() && r.replace !== r.find ? <BeforeAfter before={r.find} after={r.replace} /> : null}
          {rows.length > 1 || sections.length ? (
            <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => setRows((x) => x.filter((_, i) => i !== k))} disabled={busy}>
              <LuX className="size-4" aria-hidden />
              Remove this change
            </Button>
          ) : null}
        </div>
      ))}
      {sections.map((s, k) => (
        <div key={`s${k}`} className="space-y-2">
          <p className="text-xs font-medium text-success">New section{s.under ? ` under "${plainLine(s.under)}"` : " at the end of the chapter"}</p>
          <div className="space-y-1.5">
            <Label htmlFor={`sh-${item.id}-${k}`}>Heading</Label>
            <Input id={`sh-${item.id}-${k}`} value={s.heading} onChange={(e) => setSec(k, { heading: e.target.value })} maxLength={120} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`sb-${item.id}-${k}`}>Text (a blank line between paragraphs)</Label>
            <Textarea id={`sb-${item.id}-${k}`} value={s.body} onChange={(e) => setSec(k, { body: e.target.value })} rows={6} />
          </div>
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => setSections((x) => x.filter((_, i) => i !== k))} disabled={busy}>
            <LuX className="size-4" aria-hidden />
            Remove this section
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setRows((x) => [...x, { find: "", replace: "", locked: false }])} disabled={busy || rows.length >= 8}>
          <LuPlus className="size-4" aria-hidden />
          Add a change
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy || !ready}
          onClick={() =>
            onSave({
              chapter: chapter ? Number(chapter) : null,
              edits: usable.map((r) => ({ find: r.find, replace: r.replace })),
              sections: sections
                .filter((s) => s.heading.trim() && s.body.trim())
                .map((s) => ({ under: s.under, heading: s.heading.trim(), paragraphs: s.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).slice(0, 4) })),
            })
          }
        >
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuCheck className="size-4" aria-hidden />}
          Save and approve
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function Chip({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "primary" | "gold" | "danger" | "success" }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 font-medium",
        tone === "muted" && "bg-card text-muted-foreground",
        tone === "primary" && "bg-primary/10 text-primary",
        tone === "gold" && "bg-gold/15 text-gold",
        tone === "danger" && "bg-danger/10 text-danger",
        tone === "success" && "bg-success/15 text-success",
      )}
    >
      {children}
    </span>
  );
}
