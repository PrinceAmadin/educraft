"use client";

import * as React from "react";
import { LuCheck, LuChevronDown, LuCircleAlert, LuExternalLink, LuLoaderCircle, LuPenLine, LuSearchCheck, LuSquare, LuUndo2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { diffParts } from "@/lib/formatting/edit/word-diff";
import type { ChangeReport, Fact } from "@/lib/formatting/edit/changes";
import type { EditView } from "@/lib/formatting/run";
import { formatDateTime, formatNaira } from "@/lib/utils";

const TEXT = {
  writing: "The writing",
  writingIntro: "HQ corrects grammar, flow and anything that reads as machine-written or copied, inside the client's own Word file. It never changes a figure, a citation, a quotation or a name: an edit that would is refused.",
  start: "Edit the writing",
  carryOn: "Carry on editing",
  again: "Edit it again",
  stop: "Stop",
  confirmStart: { title: "Edit the writing of this document?", description: "It runs in the background for a few minutes. You can leave this page.", confirmLabel: "Edit the writing" },
  confirmAgain: { title: "Start the editing again?", description: "The edits HQ made are thrown away and the client's words are edited from the beginning. It counts towards this order's limit again.", confirmLabel: "Edit it again", destructive: true },
  stage: { editing: "Correcting the writing", again: "Going over what the check still found", references: "Looking up the references", done: "Finishing" },
  done: (n: number) => (n ? `${n} paragraph${n === 1 ? "" : "s"} corrected.` : "Nothing needed correcting."),
  edits: (n: number) => `See the ${n} paragraph${n === 1 ? "" : "s"} HQ changed`,
  undo: "Put back",
  notes: "For you to settle by hand",
  notesHint: "HQ left these alone, because only a person (or the client) can say what is right.",
  refused: (n: number) => `${n} correction${n === 1 ? "" : "s"} HQ did not make`,
  refusedHint: "Each would have changed a fact or the layout, so the client's words were kept. Correct the sentence in Word if it needs it.",
  cost: (spent: number, cap: number) => `${formatNaira(Math.round(spent))} spent on editing, limit ${formatNaira(cap)}`,
  cap: "Change the limit",
  capLabel: "Limit for this order, in naira",
  capSave: "Save limit",
  capUsual: "Use the usual limit",
  references: "References",
  referencesIntro: "Each entry is looked up among published works. An entry that is not found is not necessarily wrong: many books, theses and reports are not in the index. Open the source, correct the entry in Word or tick it.",
  lookUp: "Look up the references",
  lookUpAgain: "Look up what is left",
  allSettled: (n: number) => `All ${n} references are checked.`,
  open: (n: number) => `${n} to open and check`,
  settled: (n: number) => `${n} checked`,
  tick: "I opened the source and the entry is right",
  source: "Open the source",
  changes: "What changed against the client's file",
  changesNone: "Nothing is different from the client's file.",
  changesSafe: "No paragraph, figure, citation, table or picture of the client's is missing.",
  changesLook: "Look at these before you send it: something the client had is gone, or something they did not write was added.",
  lost: "Gone from the document",
  removed: "Paragraphs that are gone",
  added: "Paragraphs the client did not write",
  numbersLost: "Figures that are gone",
  numbersAdded: "Figures that were not there",
  citationsLost: "Citations that are gone",
  citationsAdded: "Citations that were not there",
  changed: (n: number) => `See the ${n} paragraph${n === 1 ? "" : "s"} that read differently`,
  more: (n: number) => `and ${n} more`,
} as const;

type Post = (body: Record<string, unknown>, label: string) => Promise<void>;
const PAGE = 20;

/** One paragraph, the old words struck through beside the new ones. */
function Diff({ before, after }: { before: string; after: string }) {
  const clean = (s: string) => s.replace(/⟦\d+⟧/g, " … ");
  return (
    <p className="break-words text-sm leading-relaxed text-muted-foreground">
      {diffParts(clean(before), clean(after)).map((d, i) =>
        d.kind === "same" ? (
          <React.Fragment key={i}>{d.text}</React.Fragment>
        ) : d.kind === "gone" ? (
          <del key={i} className="rounded-sm bg-danger/10 text-danger">
            {d.text}
          </del>
        ) : (
          <ins key={i} className="rounded-sm bg-success/10 text-foreground decoration-success">
            {d.text}
          </ins>
        ),
      )}
    </p>
  );
}

function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex min-h-12 items-center gap-1.5 text-left text-sm font-medium text-foreground hover:text-primary">
        {label}
        <LuChevronDown className={`size-4 shrink-0 text-subtle transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? <div className="pb-2">{children}</div> : null}
    </div>
  );
}

/** A long list, a screenful at a time. */
function Paged<T>({ items, children }: { items: T[]; children: (item: T, i: number) => React.ReactNode }) {
  const [shown, setShown] = React.useState(PAGE);
  return (
    <>
      <ul className="divide-y divide-border/60">{items.slice(0, shown).map(children)}</ul>
      {items.length > shown ? (
        <Button type="button" variant="ghost" className="min-h-12 px-0" onClick={() => setShown((s) => s + PAGE)}>
          Show {Math.min(PAGE, items.length - shown)} more of {items.length}
        </Button>
      ) : null}
    </>
  );
}

function CapForm({ cap, own, busy, post }: { cap: number; own: boolean; busy: boolean; post: Post }) {
  const [open, setOpen] = React.useState(false);
  const [value, setValue] = React.useState(String(cap));
  if (!open)
    return (
      <Button type="button" variant="ghost" className="min-h-12 px-0" onClick={() => setOpen(true)}>
        {TEXT.cap}
      </Button>
    );
  const naira = Number(value);
  return (
    <div className="max-w-xs space-y-2">
      <label htmlFor="edit-cap" className="text-sm font-medium text-foreground">
        {TEXT.capLabel}
      </label>
      <Input id="edit-cap" type="number" inputMode="numeric" min={0} max={50000} value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-12" disabled={busy || !value || !Number.isFinite(naira) || naira < 0 || naira > 50000} onClick={() => void post({ action: "cap", naira }, "cap").then(() => setOpen(false))}>
          {TEXT.capSave}
        </Button>
        {own ? (
          <Button type="button" variant="ghost" className="min-h-12" disabled={busy} onClick={() => void post({ action: "cap", naira: null }, "cap").then(() => setOpen(false))}>
            {TEXT.capUsual}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The editing of the client's words: start, progress, what was changed, what is left for a person. */
export function WritingPanel({ edit, busy, founder, post }: { edit: EditView; busy: string | null; founder: boolean; post: Post }) {
  const confirm = useConfirm();
  const running = edit.status === "RUNNING";
  return (
    <section className="max-w-3xl space-y-4">
      <div>
        <h3 className="text-[15px] font-semibold text-foreground">{TEXT.writing}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{TEXT.writingIntro}</p>
      </div>

      {running ? (
        <div className="rounded-2xl bg-zone p-5" role="status">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2 text-foreground">
              <LuLoaderCircle className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
              {TEXT.stage[edit.stage]}
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">{edit.percent}%</span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-elevated">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${Math.max(3, edit.percent)}%` }} />
          </div>
          <Button type="button" variant="ghost" className="mt-2 min-h-12 px-0" disabled={busy !== null} onClick={() => void post({ action: "stop-edit" }, "stop-edit")}>
            <LuSquare className="size-4" aria-hidden />
            {TEXT.stop}
          </Button>
        </div>
      ) : (
        <>
          {edit.error ? (
            <p role="alert" className="flex items-start gap-2 break-words text-sm text-danger">
              <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {edit.error}
            </p>
          ) : edit.status === "DONE" ? (
            <p className="flex items-start gap-2 text-sm text-foreground">
              <LuCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              <span>
                {TEXT.done(edit.edits.length)} {edit.finishedAt ? formatDateTime(edit.finishedAt) : ""}
              </span>
            </p>
          ) : null}
          <Button
            type="button"
            variant={edit.status === "DONE" ? "outline" : "default"}
            className="min-h-12"
            disabled={busy !== null || !edit.canStart}
            onClick={async () => {
              const again = edit.status === "DONE";
              if (await confirm(again ? TEXT.confirmAgain : TEXT.confirmStart)) await post({ action: "edit", again }, "edit");
            }}
          >
            {busy === "edit" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuPenLine className="size-4" aria-hidden />}
            {edit.status === "DONE" ? TEXT.again : edit.status === "STOPPED" ? TEXT.carryOn : TEXT.start}
          </Button>
          {edit.startClosed ? <p className="text-sm text-muted-foreground">{edit.startClosed}</p> : null}
        </>
      )}

      {edit.cost ? (
        <div>
          <p className="text-sm text-muted-foreground">{TEXT.cost(edit.cost.spent, edit.cost.cap)}</p>
          {founder && !running ? <CapForm key={edit.cost.cap} cap={edit.cost.cap} own={edit.cost.own} busy={busy !== null} post={post} /> : null}
        </div>
      ) : null}

      {edit.notes.length && !running ? (
        <div className="rounded-2xl bg-gold/10 p-4">
          <p className="text-sm font-semibold text-foreground">{TEXT.notes}</p>
          <p className="mt-1 text-sm text-muted-foreground">{TEXT.notesHint}</p>
          <ul className="mt-3 space-y-3 text-sm">
            {edit.notes.map((n, i) => (
              <li key={i} className="break-words text-foreground">
                {n.chapter ? `Chapter ${n.chapter}: ` : ""}
                {n.note}
                {n.near ? <span className="block text-muted-foreground">Near &ldquo;{n.near}&hellip;&rdquo;</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!running && (edit.edits.length || edit.refused.length) ? (
        <div>
          {edit.edits.length ? (
            <Fold label={TEXT.edits(edit.edits.length)}>
              <Paged items={edit.edits}>
                {(e) => (
                  <li key={e.i} className="space-y-1 py-3">
                    <Diff before={e.before} after={e.after} />
                    <Button type="button" variant="ghost" className="min-h-12 px-0" disabled={busy !== null} onClick={() => void post({ action: "undo-edit", paragraph: e.i }, `undo-${e.i}`)}>
                      {busy === `undo-${e.i}` ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuUndo2 className="size-4" aria-hidden />}
                      {TEXT.undo}
                    </Button>
                  </li>
                )}
              </Paged>
            </Fold>
          ) : null}
          {edit.refused.length ? (
            <Fold label={TEXT.refused(edit.refused.length)}>
              <p className="text-sm text-muted-foreground">{TEXT.refusedHint}</p>
              <Paged items={edit.refused}>
                {(r, i) => (
                  <li key={i} className="break-words py-3 text-sm">
                    <span className="block text-foreground">&ldquo;{r.find}&rdquo;</span>
                    <span className="block text-muted-foreground">{r.reason.charAt(0).toUpperCase() + r.reason.slice(1)}.</span>
                  </li>
                )}
              </Paged>
            </Fold>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The client's reference list against published works, and the ticks of whoever opened the sources. */
export function ReferencesPanel({ edit, busy, post }: { edit: EditView; busy: string | null; post: Post }) {
  const running = edit.status === "RUNNING";
  const refs = edit.references ?? [];
  const open = refs.filter((r) => r.verdict !== "confirmed");
  const unfinished = !edit.references || refs.some((r) => r.verdict === "unchecked") || refs.length === 0;
  return (
    <section className="max-w-3xl space-y-3">
      <div>
        <h3 className="text-[15px] font-semibold text-foreground">{TEXT.references}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{TEXT.referencesIntro}</p>
      </div>
      {refs.length ? (
        <p className="text-sm text-foreground">
          {edit.referencesOpen ? `${TEXT.settled(refs.length - edit.referencesOpen)}, ${TEXT.open(edit.referencesOpen)}.` : TEXT.allSettled(refs.length)}
        </p>
      ) : null}
      {unfinished ? (
        <Button type="button" variant="outline" className="min-h-12" disabled={busy !== null || running} onClick={() => void post({ action: "references" }, "references")}>
          {busy === "references" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuSearchCheck className="size-4" aria-hidden />}
          {refs.length ? TEXT.lookUpAgain : TEXT.lookUp}
        </Button>
      ) : null}
      {open.length ? (
        <Paged items={open}>
          {(r) => (
            <li key={r.key} className="space-y-1 py-3 text-sm">
              <p className="break-words text-foreground">{r.text}</p>
              <p className="break-words text-muted-foreground">{r.note}</p>
              {r.doi ? (
                <a href={`https://doi.org/${encodeURI(r.doi)}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center gap-1.5 font-medium text-primary">
                  <LuExternalLink className="size-4" aria-hidden />
                  {TEXT.source}
                </a>
              ) : null}
              <label className="flex min-h-12 cursor-pointer items-center gap-3 text-foreground">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-primary"
                  checked={Boolean(r.by)}
                  disabled={busy !== null || running}
                  onChange={(e) => void post({ action: "reference", key: r.key, ok: e.target.checked }, `ref-${r.key}`)}
                />
                <span>
                  {TEXT.tick}
                  {r.by && r.at ? <span className="text-muted-foreground"> ({r.by}, {formatDateTime(r.at)})</span> : null}
                </span>
              </label>
            </li>
          )}
        </Paged>
      ) : null}
    </section>
  );
}

function Facts({ title, facts }: { title: string; facts: Fact[] }) {
  if (!facts.length) return null;
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <ul className="mt-1 space-y-2 text-sm">
        {facts.map((f, i) => (
          <li key={i} className="break-words">
            <span className="font-mono tabular-nums text-foreground">{f.value}</span>
            <span className="block text-muted-foreground">&ldquo;{f.where}&rdquo;</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The finished file beside the client's: what could have been lost by accident first, then every paragraph that reads differently. */
export function ChangesPanel({ changes, paragraphs }: { changes: ChangeReport; paragraphs: boolean }) {
  const list = [...changes.lost];
  const look = list.length + changes.removed.length + changes.added.length + changes.numbersLost.length + changes.numbersAdded.length + changes.citationsLost.length + changes.citationsAdded.length > 0;
  const texts = (title: string, items: { chapter: number | null; text: string }[]) =>
    items.length ? (
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <ul className="mt-1 space-y-2 text-sm text-muted-foreground">
          {items.map((p, i) => (
            <li key={i} className="break-words">
              {p.chapter ? `Chapter ${p.chapter}: ` : ""}&ldquo;{p.text}&rdquo;
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className="max-w-3xl space-y-3">
      <h4 className="text-sm font-semibold text-foreground">{TEXT.changes}</h4>
      <p className="text-sm text-muted-foreground">
        The client&apos;s file has <span className="font-mono tabular-nums">{changes.wordsBefore.toLocaleString("en-NG")}</span> words, this one <span className="font-mono tabular-nums">{changes.wordsAfter.toLocaleString("en-NG")}</span>.
      </p>
      {look ? (
        <div className="space-y-4 rounded-2xl bg-gold/10 p-4">
          <p className="text-sm text-foreground">{TEXT.changesLook}</p>
          {list.length ? (
            <div>
              <p className="text-sm font-medium text-foreground">{TEXT.lost}</p>
              <p className="text-sm text-muted-foreground">{list.join(", ")}</p>
            </div>
          ) : null}
          {texts(TEXT.removed, changes.removed)}
          {texts(TEXT.added, changes.added)}
          <Facts title={TEXT.numbersLost} facts={changes.numbersLost} />
          <Facts title={TEXT.numbersAdded} facts={changes.numbersAdded} />
          <Facts title={TEXT.citationsLost} facts={changes.citationsLost} />
          <Facts title={TEXT.citationsAdded} facts={changes.citationsAdded} />
        </div>
      ) : (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <LuCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          {changes.changedCount ? TEXT.changesSafe : TEXT.changesNone}
        </p>
      )}
      {paragraphs && changes.changed.length ? (
        <Fold label={TEXT.changed(changes.changedCount)}>
          <Paged items={changes.changed}>
            {(c, i) => (
              <li key={i} className="py-3">
                {c.chapter ? <p className="meta-label">Chapter {c.chapter}</p> : null}
                <Diff before={c.before} after={c.after} />
              </li>
            )}
          </Paged>
          {changes.changedCount > changes.changed.length ? <p className="text-sm text-subtle">{TEXT.more(changes.changedCount - changes.changed.length)}</p> : null}
        </Fold>
      ) : null}
    </div>
  );
}
