"use client";

import * as React from "react";
import { LuLoaderCircle, LuLock } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { FormActions } from "@/components/forms/FormActions";
import { FormSection } from "@/components/forms/FormSection";

export interface RuleOption {
  id: string;
  title: string;
}
export interface RuleGroup {
  title: string;
  rules: RuleOption[];
}

/** The founder's list of rules a Formatting order must pass. */
export function FormattingRulesForm({ groups, always, told, initial }: { groups: RuleGroup[]; always: RuleOption[]; told: RuleOption[]; initial: string[] }) {
  const [on, setOn] = React.useState(() => new Set(initial));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const total = groups.reduce((n, g) => n + g.rules.length, 0);

  const set = (ids: string[], value: boolean) => {
    setSaved(false);
    setOn((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/admin/settings/formatting-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ required: Array.from(on) }),
      });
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
    <form onSubmit={save} className="max-w-3xl space-y-10">
      <p className="text-sm text-foreground">
        <span className="font-mono tabular-nums">{on.size + always.length}</span> of <span className="font-mono tabular-nums">{total + always.length}</span> rules must pass.
      </p>

      <FormSection title="Always required" description="This is what the service promises, so it cannot be switched off.">
        <ul className="space-y-2 text-sm text-foreground">
          {always.map((r) => (
            <li key={r.id} className="flex items-start gap-2">
              <LuLock className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
              {r.title}
            </li>
          ))}
        </ul>
      </FormSection>

      {groups.map((g) => {
        const ids = g.rules.map((r) => r.id);
        const all = ids.every((id) => on.has(id));
        return (
          <FormSection key={g.title} title={g.title}>
            <div>
              <button type="button" className="min-h-11 text-sm text-primary hover:underline" onClick={() => set(ids, !all)}>
                {all ? "Switch all off" : "Switch all on"}
              </button>
              <ul className="grid gap-x-6 sm:grid-cols-2">
                {g.rules.map((r) => (
                  <li key={r.id}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-sm text-foreground">
                      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={on.has(r.id)} onChange={(e) => set([r.id], e.target.checked)} />
                      {r.title}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </FormSection>
        );
      })}

      <FormSection
        title="Told to the client instead"
        description="Only the student's own words can settle these, and Formatting never writes for the student. They go in the client's free list and never hold up an order."
      >
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          {told.map((r) => (
            <li key={r.id}>{r.title}</li>
          ))}
        </ul>
      </FormSection>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <FormActions>
        <Button type="submit" disabled={busy} className="min-h-12">
          {busy ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
          Save the rules
        </Button>
        {saved ? <p className="text-sm text-success">Saved.</p> : null}
      </FormActions>
    </form>
  );
}
