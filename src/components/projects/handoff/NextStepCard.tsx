"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectStatus } from "@prisma/client";
import { LuCheck, LuCircleAlert, LuLoaderCircle, LuMessageSquare } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { openProjectTab } from "@/components/projects/ProjectTabs";
import { cn } from "@/lib/utils";
import type { JourneyStep, NextButton, NextView } from "@/lib/operations/next-action";

/** A legal move from here (admin side only), as the pipeline allows it. */
export interface Move {
  to: ProjectStatus;
  label: string;
  blocked: string | null;
  requiresNote: boolean;
}

const TEXT = {
  heading: "What happens now",
  other: "Something else happened?",
  otherHint: "Moves that are not the usual next step.",
  askOffice: "Not sure? Ask the COO",
  messageWorker: "Message the specialist",
  failed: "That didn't go through. Try again.",
  note: { AWAITING_CLIENT_INPUT: "What are you waiting for from the client?", REVISION_NEEDED: "What needs to change?", SUPERVISOR_CORRECTIONS: "What did the supervisor ask for?" } as Partial<Record<ProjectStatus, string>>,
  noteOther: "Add a note",
} as const;

/**
 * Whose turn it is and the one thing to do, at the top of a project on both sides. The sentences and the
 * choice come from `next-action.ts`; this only shows them and presses the buttons.
 */
export function NextStepCard({
  side,
  projectCode,
  view,
  steps,
  tabs,
  moves = [],
}: {
  side: "worker" | "admin";
  projectCode: string;
  view: NextView;
  steps: JourneyStep[];
  /** The tabs this page shows: a button to a tab that is not here is left out. */
  tabs: string[];
  moves?: Move[];
}) {
  const router = useRouter();
  const code = encodeURIComponent(projectCode);
  const id = React.useId();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [noteFor, setNoteFor] = React.useState<Move | null>(null);
  const [note, setNote] = React.useState("");

  async function post(key: string, url: string, body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? TEXT.failed);
      setNoteFor(null);
      setNote("");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : TEXT.failed);
    } finally {
      setBusy(null);
    }
  }

  const move = (m: Move, withNote?: string) => post(m.to, `/api/admin/projects/${code}/transition`, { to: m.to, note: withNote });
  const pressMove = (m: Move) => {
    setError(null);
    if (m.requiresNote) setNoteFor(m);
    else void move(m);
  };
  const usable = (b: NextButton | null): b is NextButton => Boolean(b) && (b!.kind !== "tab" || tabs.includes(b!.tab)) && (b!.kind !== "move" || moves.some((m) => m.to === b!.to));

  function renderButton(b: NextButton, main: boolean) {
    const variant = main ? "default" : "outline";
    const className = "min-h-[48px] w-full sm:w-auto";
    if (b.kind === "link") {
      return (
        <Link key={b.label} href={b.href} className={buttonVariants({ variant, className })}>
          {b.label}
        </Link>
      );
    }
    const m = b.kind === "move" ? moves.find((x) => x.to === b.to)! : null;
    const key = b.kind === "accept" ? "accept" : (m?.to ?? b.label);
    return (
      <Button
        key={b.label}
        type="button"
        variant={variant}
        className={className}
        disabled={busy !== null || Boolean(m?.blocked)}
        onClick={() => (b.kind === "tab" ? openProjectTab(b.tab) : b.kind === "accept" ? void post("accept", `/api/worker/projects/${code}/accept`) : pressMove(m!))}
      >
        {busy === key ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
        {b.label}
      </Button>
    );
  }

  const primary = usable(view.primary) ? view.primary : null;
  const secondary = usable(view.secondary) ? view.secondary : null;
  const shown = new Set([primary, secondary].flatMap((b) => (b?.kind === "move" ? [b.to] : [])));
  const others = moves.filter((m) => !shown.has(m.to));
  const blocked = [primary, secondary].flatMap((b) => (b?.kind === "move" ? [moves.find((m) => m.to === b.to)?.blocked] : [])).find(Boolean);
  const now = steps.findIndex((s) => s.state === "now");
  const at = now >= 0 ? now : steps.length - 1;

  return (
    <section aria-labelledby={`${id}-h`} data-next-step className={cn("space-y-4 rounded-2xl p-4 sm:p-5", view.yours ? "bg-primary/10" : "bg-zone")}>
      {steps.length ? (
        <div>
          <p className="text-[13px] text-muted-foreground sm:hidden">
            Step {at + 1} of {steps.length}: <span className="font-medium text-foreground">{steps[at].label}</span>
          </p>
          <ol className="mt-2 flex gap-1.5 sm:mt-0 sm:gap-3" aria-label="The steps of this project">
            {steps.map((s) => (
              <li key={s.label} className="min-w-0 flex-1" aria-current={s.state === "now" ? "step" : undefined}>
                <span aria-hidden className={cn("block h-1.5 rounded-full", s.state === "next" ? "bg-foreground/10" : s.state === "now" ? "bg-primary" : "bg-primary/45")} />
                <span className={cn("mt-1.5 hidden items-center gap-1 text-xs sm:flex", s.state === "now" ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {s.state === "done" ? <LuCheck className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
                  {s.label}
                  <span className="sr-only">{s.state === "done" ? " (done)" : s.state === "now" ? " (now)" : ""}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div>
        <h2 id={`${id}-h`} className="text-base font-semibold text-foreground sm:text-lg">
          <span className="sr-only">{TEXT.heading}: </span>
          {view.title}
        </h2>
        <p className="mt-1 max-w-3xl whitespace-pre-line text-sm text-foreground/80">{view.body}</p>
      </div>

      {primary || secondary ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {primary ? renderButton(primary, true) : null}
          {secondary ? renderButton(secondary, false) : null}
        </div>
      ) : null}
      {blocked ? <p className="text-sm text-muted-foreground">{blocked}</p> : null}

      {noteFor ? (
        <form
          className="max-w-2xl space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void move(noteFor, note.trim() || undefined);
          }}
        >
          <label htmlFor={`${id}-note`} className="text-sm font-medium text-foreground">
            {TEXT.note[noteFor.to] ?? TEXT.noteOther}
          </label>
          <Textarea id={`${id}-note`} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" className="min-h-[48px]" disabled={busy !== null}>
              {busy === noteFor.to ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
              {noteFor.label}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-[48px]"
              onClick={() => {
                setNoteFor(null);
                setNote("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {tabs.includes("team") ? (
        <button type="button" onClick={() => openProjectTab("team")} className="flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none">
          <LuMessageSquare className="size-4 shrink-0" aria-hidden />
          {side === "worker" ? TEXT.askOffice : TEXT.messageWorker}
        </button>
      ) : null}

      {others.length && side === "admin" ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground">{TEXT.other}</summary>
          <p className="text-[13px] text-muted-foreground">{TEXT.otherHint}</p>
          <ul className="mt-2 space-y-2">
            {others.map((m) => (
              <li key={m.to} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null || m.blocked !== null} onClick={() => pressMove(m)}>
                  {busy === m.to ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                  {m.label}
                </Button>
                {m.blocked ? <span className="text-[13px] text-muted-foreground">{m.blocked}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </section>
  );
}
