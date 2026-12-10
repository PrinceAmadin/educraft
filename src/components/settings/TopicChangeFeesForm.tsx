"use client";

import * as React from "react";
import { LuLoaderCircle, LuPlus, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/Field";
import { FormActions } from "@/components/forms/FormActions";
import { FormSection } from "@/components/forms/FormSection";
import { validateTopicChangeFees, type TopicChangeFees } from "@/lib/topic-change/rules";

const TEXT = {
  refine: "Refining the topic",
  refineHelp: "Same study, sharper wording (like a supervisor asking for a more specific title).",
  free: "Free refinements per project",
  freeHint: "After these, a refinement is charged as a small expansion.",
  expand: "Expanding the scope",
  expandHelp: "Left empty, an expansion cannot be quoted: the COO sees a note asking you to set it.",
  small: "Small expansion (% of the price)",
  smallHint: "One more variable or objective.",
  large: "Large expansion (% of the price)",
  largeHint: "New data, a new method or a wider population.",
  restart: "New topic (restart fee)",
  restartHelp: "Everything the client paid carries over. On top, the restart fee for the work that cannot be reused, by chapters written. The COO lowers it by the share of the old work that still fits.",
  after: "After this many chapters",
  percent: "% of the price",
  addStep: "Add a step",
  save: "Save the fees",
  saved: "Saved.",
  defaultNote: "These are the starting values you approved on 10 Dec 2026 (restart 10/25/40). Nothing is saved yet.",
};

type Row = { afterChapters: string; percent: string };

export function TopicChangeFeesForm({ initial, isDefault }: { initial: TopicChangeFees; isDefault: boolean }) {
  const [free, setFree] = React.useState(String(initial.freeRefinements));
  const [small, setSmall] = React.useState(initial.expandSmallPercent === null ? "" : String(initial.expandSmallPercent));
  const [large, setLarge] = React.useState(initial.expandLargePercent === null ? "" : String(initial.expandLargePercent));
  const [steps, setSteps] = React.useState<Row[]>(initial.restart.map((s) => ({ afterChapters: String(s.afterChapters), percent: String(s.percent) })));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);

  const num = (s: string): number | null => (s.trim() === "" ? null : Number(s));
  const fees: TopicChangeFees = {
    freeRefinements: Number(free),
    expandSmallPercent: num(small),
    expandLargePercent: num(large),
    restart: steps.map((s) => ({ afterChapters: Number(s.afterChapters), percent: Number(s.percent) })),
  };
  const problems = validateTopicChangeFees(fees);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (problems.length) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/admin/settings/topic-change-fees", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fees) });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Could not save. Try again.");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="max-w-2xl space-y-10">
      {isDefault ? <p className="text-sm text-gold">{TEXT.defaultNote}</p> : null}

      <FormSection title={TEXT.refine} description={TEXT.refineHelp}>
        <Field label={TEXT.free} htmlFor="tcf-free" hint={TEXT.freeHint}>
          <Input id="tcf-free" type="number" inputMode="numeric" min={0} max={5} value={free} onChange={(e) => setFree(e.target.value)} />
        </Field>
      </FormSection>

      <FormSection title={TEXT.expand} description={TEXT.expandHelp}>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={TEXT.small} htmlFor="tcf-small" hint={TEXT.smallHint}>
            <Input id="tcf-small" type="number" inputMode="decimal" min={0} step="0.5" value={small} onChange={(e) => setSmall(e.target.value)} />
          </Field>
          <Field label={TEXT.large} htmlFor="tcf-large" hint={TEXT.largeHint}>
            <Input id="tcf-large" type="number" inputMode="decimal" min={0} step="0.5" value={large} onChange={(e) => setLarge(e.target.value)} />
          </Field>
        </div>
      </FormSection>

      <FormSection title={TEXT.restart} description={TEXT.restartHelp}>
        <div className="space-y-3">
          {steps.map((s, i) => (
            <div key={i} className="flex items-end gap-3">
              <Field label={TEXT.after} htmlFor={`tcf-after-${i}`} className="flex-1">
                <Input
                  id={`tcf-after-${i}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={12}
                  value={s.afterChapters}
                  onChange={(e) => setSteps((all) => all.map((r, j) => (j === i ? { ...r, afterChapters: e.target.value } : r)))}
                />
              </Field>
              <Field label={TEXT.percent} htmlFor={`tcf-pct-${i}`} className="flex-1">
                <Input
                  id={`tcf-pct-${i}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.5"
                  value={s.percent}
                  onChange={(e) => setSteps((all) => all.map((r, j) => (j === i ? { ...r, percent: e.target.value } : r)))}
                />
              </Field>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 1} onClick={() => setSteps((all) => all.filter((_, j) => j !== i))}>
                <LuTrash2 className="size-4" aria-hidden />
              </Button>
            </div>
          ))}
          <Button type="button" variant="ghost" onClick={() => setSteps((all) => [...all, { afterChapters: "", percent: "" }])}>
            <LuPlus className="size-4" aria-hidden />
            {TEXT.addStep}
          </Button>
        </div>
      </FormSection>

      {problems.length ? (
        <ul className="space-y-1 text-sm text-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <FormActions>
        {saved ? <span className="text-sm text-success">{TEXT.saved}</span> : null}
        <Button type="submit" disabled={busy || problems.length > 0}>
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          {TEXT.save}
        </Button>
      </FormActions>
    </form>
  );
}
