"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LuCheck, LuCircleAlert, LuLoaderCircle, LuRotateCcw, LuTriangleAlert, LuWrench } from "react-icons/lu";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { QaChecklist } from "@/components/qa/QaChecklist";
import { DeliveryChecklist } from "@/components/operations/DeliveryChecklist";
import { TickGroup } from "@/components/operations/TickBox";
import { combinedState, groupState, setAll } from "@/lib/operations/tick-groups";
import { allDeliveryChecksPassed, deliveryChecksDone, type DeliveryCheckItem, type DeliveryChecklistState } from "@/lib/operations/qa-delivery-checklist";
import { cn } from "@/lib/utils";
import type { QaChecklistDef } from "@/lib/qa-checklists";

type Decision = "approve" | "revision" | "minor_fixes" | "escalate";

/** The decision labels are long: let them wrap on a phone instead of running off the screen. */
const WRAP = "h-auto min-h-11 justify-start whitespace-normal py-2.5 text-left";

export const QA_DECISION_TEXT = {
  labels: (delivers: boolean): Record<Decision, string> => ({
    approve: delivers ? "Approve and deliver to the client" : "Approve: the client is asked for the balance",
    revision: "Send back to the specialist with notes",
    minor_fixes: delivers ? "I corrected it myself: approve and deliver" : "I corrected it myself: approve",
    escalate: "Ask the founder for a senior review",
  }),
  confirm: (d: Decision, delivers: boolean) =>
    d === "revision"
      ? "The work goes back to the specialist with your notes, and they are told."
      : d === "escalate"
        ? "The work stays in review and the founder is asked to look at it."
        : delivers
          ? "Everything is paid, so the client gets the document now and is told it has been delivered."
          : "The client is told the work passed and asked to pay the balance. It is delivered by itself once they pay.",
  fixedNote: "To correct it yourself, upload your copy on the project's Documents tab first: it replaces the version under review.",
  done: (status: string): { title: string; body: string } =>
    status === "DELIVERED"
      ? { title: "Approved and delivered", body: "The client has the document and has been told." }
      : status === "APPROVED"
        ? { title: "Approved", body: "The client has been asked for the balance. The work is delivered by itself when they pay." }
        : status === "BALANCE_VERIFIED"
          ? { title: "Approved, but not delivered yet", body: "Something stopped the delivery. Open the project to see what is missing." }
          : status === "REVISION_NEEDED"
            ? { title: "Sent back to the specialist", body: "They have your notes. It returns to this queue when they send it again." }
            : { title: "The founder has been asked", body: "The work stays in review until they decide." },
} as const;

type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * The reviewer's screen: one box over every check, the delivery checks for this
 * kind of work, the service's own checklist, notes, and the four decisions. Approve and Minor
 * fixes stay off until every delivery check is ticked.
 */
export function QaDecisionPanel({
  projectCode,
  def,
  items,
  delivers,
  initialChecked,
  initialDelivery,
  initialNotes,
}: {
  projectCode: string;
  def: QaChecklistDef;
  items: readonly DeliveryCheckItem[];
  /** Nothing is left to pay: approving delivers. */
  delivers: boolean;
  initialChecked: Record<string, boolean>;
  initialDelivery: DeliveryChecklistState;
  initialNotes: string | null;
}) {
  const router = useRouter();
  const [checklist, setChecklist] = React.useState<Record<string, boolean>>(initialChecked);
  const [delivery, setDelivery] = React.useState<DeliveryChecklistState>(initialDelivery);
  const [tickedAll, setTickedAll] = React.useState(false);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notes, setNotes] = React.useState(initialNotes ?? "");
  const [pending, setPending] = React.useState<Decision | null>(null);
  const [confirm, setConfirm] = React.useState<Decision | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [result, setResult] = React.useState<string | null>(null);

  const allPassed = allDeliveryChecksPassed(delivery, items);
  const done = deliveryChecksDone(delivery, items);
  const labels = QA_DECISION_TEXT.labels(delivers);

  const deliveryIds = items.map((i) => i.id);
  const contentIds = def.items.map((i) => i.id);
  const everything = combinedState([groupState(delivery, deliveryIds), groupState(checklist, contentIds)]);
  const totalDone = done + contentIds.filter((id) => checklist[id]).length;

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  /** Both lists in one save, a moment after the last tick. */
  function change(nextDelivery: DeliveryChecklistState, nextChecklist: Record<string, boolean>) {
    setDelivery(nextDelivery);
    setChecklist(nextChecklist);
    if (timer.current) clearTimeout(timer.current);
    setSaveState("saving");
    timer.current = setTimeout(async () => {
      timer.current = null;
      try {
        const res = await fetch(`/api/admin/qa/${projectCode}/checklist`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ checklist: nextChecklist, delivery: nextDelivery }),
        });
        if (!timer.current) setSaveState(res.ok ? "saved" : "error");
      } catch {
        if (!timer.current) setSaveState("error");
      }
    }, 600);
  }

  function toggleEverything() {
    const value = everything !== "all";
    setTickedAll(value);
    change(setAll(delivery, deliveryIds, value), setAll(checklist, contentIds, value));
  }

  async function submit(decision: Decision) {
    if ((decision === "revision" || decision === "escalate" || decision === "minor_fixes") && !notes.trim()) {
      setError(decision === "revision" ? "Add feedback so the worker knows what to fix." : decision === "escalate" ? "Explain why this needs a senior review." : "Say what you fixed.");
      setConfirm(null);
      return;
    }
    // The decision carries the latest ticks, so a save still waiting must not land after it.
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      setSaveState("idle");
    }
    setPending(decision);
    setError(null);
    try {
      const res = await fetch(`/api/admin/qa/${projectCode}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, notes: notes.trim(), checklist, delivery, tickedAll }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; status?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Could not record the decision.");
      setResult(data?.status ?? "IN_QA_REVIEW");
      router.prefetch("/admin/qa");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the decision.");
      setPending(null);
      setConfirm(null);
    }
  }

  if (result) {
    const told = QA_DECISION_TEXT.done(result);
    return (
      <div className="rounded-2xl bg-zone p-5" role="status">
        <p className="flex items-center gap-2 text-base font-semibold text-foreground">
          <LuCheck className="size-5 shrink-0 text-success" aria-hidden />
          {told.title}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{told.body}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/admin/qa" className={buttonVariants({ size: "sm" })}>
            Back to the QA queue
          </Link>
          <Link href={`/admin/projects/${projectCode}`} className={buttonVariants({ size: "sm", variant: "outline" })}>
            Open the project
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div className="rounded-2xl bg-zone p-2 sm:px-3">
          <TickGroup strong state={everything} done={totalDone} total={deliveryIds.length + contentIds.length} disabled={pending !== null} onToggle={toggleEverything}>
            {everything === "all" ? "Untick all" : "Tick all"}
          </TickGroup>
        </div>
        <p className="min-h-5 px-1 text-xs text-muted-foreground" role="status">
          {saveState === "saving" ? (
            "Saving…"
          ) : saveState === "saved" ? (
            <span className="inline-flex items-center gap-1 text-success">
              <LuCheck className="size-3.5" aria-hidden />
              Saved
            </span>
          ) : saveState === "error" ? (
            <span className="inline-flex items-center gap-1 text-danger">
              <LuCircleAlert className="size-3.5" aria-hidden />
              Not saved. Check your connection and tick again.
            </span>
          ) : null}
        </p>
        <div className="rounded-2xl bg-zone p-4 sm:p-5">
          <DeliveryChecklist items={items} state={delivery} onChange={(next) => change(next, checklist)} disabled={pending !== null} />
        </div>
      </div>

      <div className="rounded-2xl bg-zone p-4 sm:p-5">
        <QaChecklist def={def} state={checklist} onChange={(next) => change(delivery, next)} disabled={pending !== null} />
      </div>

      <div>
        <label htmlFor="qa-notes" className="text-[15px] font-semibold text-foreground">
          Notes
        </label>
        <p className="mt-0.5 text-[13px] text-muted-foreground">The specialist reads these if you send the work back. Otherwise they stay on the record.</p>
        <Textarea id="qa-notes" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={pending !== null} className="mt-3 text-sm" />
      </div>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <div>
        <h2 className="text-[15px] font-semibold text-foreground">Reviewer decision</h2>
        {!allPassed ? (
          <p className="mt-1 text-[13px] text-gold">
            {done} of {items.length} delivery checks ticked. You can approve when all of them are.
          </p>
        ) : null}
        {confirm ? (
          <div className="mt-3 rounded-2xl bg-zone p-5 text-sm">
            <p className="font-medium text-foreground">{labels[confirm]}?</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {QA_DECISION_TEXT.confirm(confirm, delivers)}
              {confirm === "minor_fixes" ? ` ${QA_DECISION_TEXT.fixedNote}` : ""}
            </p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" disabled={pending !== null} onClick={() => void submit(confirm)}>
                {pending ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
                Yes, go ahead
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)} disabled={pending !== null}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button className={cn(WRAP, "bg-success text-success-foreground hover:bg-success/90")} disabled={pending !== null || !allPassed} onClick={() => setConfirm("approve")}>
              <LuCheck className="size-4" aria-hidden />
              {labels.approve}
            </Button>
            <Button variant="outline" className={cn(WRAP, "border-gold/40 text-gold hover:bg-gold/10")} disabled={pending !== null} onClick={() => setConfirm("revision")}>
              <LuRotateCcw className="size-4" aria-hidden />
              {labels.revision}
            </Button>
            <Button variant="outline" className={WRAP} disabled={pending !== null || !allPassed} onClick={() => setConfirm("minor_fixes")}>
              <LuWrench className="size-4" aria-hidden />
              {labels.minor_fixes}
            </Button>
            <Button variant="outline" className={cn(WRAP, "border-danger/40 text-danger hover:bg-danger/10")} disabled={pending !== null} onClick={() => setConfirm("escalate")}>
              <LuTriangleAlert className="size-4" aria-hidden />
              {labels.escalate}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
