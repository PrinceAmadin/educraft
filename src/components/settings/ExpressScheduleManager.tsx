"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCircleAlert, LuCopy, LuLoaderCircle, LuPencil, LuWandSparkles, LuZap, LuZapOff } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/forms/Field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { generateSchedule, roundTo100, validateSchedule, type ExpressSchedule } from "@/lib/express";
import type { ExpressServiceRow } from "@/lib/services/express-schedules";
import { cn, formatNaira } from "@/lib/utils";

/**
 * Settings > Services > Express charges (founder, 8 Dec 2026). The CEO sets,
 * per service, the fewest days it can be delivered in and a percentage of the
 * base price for EVERY day from there up to one short of the standard
 * turnaround. Each later day must cost less than the day before.
 */
export function ExpressScheduleManager({ services: initial }: { services: ExpressServiceRow[] }) {
  const [services, setServices] = React.useState(initial);
  const [editing, setEditing] = React.useState<ExpressServiceRow | null>(null);
  const router = useRouter();

  const offered = services.filter((s) => s.schedule && s.problems.length === 0).length;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {offered} of {services.length} active services offer express. A service with no schedule offers standard delivery only. Changing a
        schedule never changes an order already placed: every order keeps the day, the percentage and the fee it was sold at.
      </p>
      <ul className="divide-y divide-border/60">
        {services.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium text-foreground">{s.serviceName}</p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                <span className="font-mono">{s.serviceCode}</span> · standard {s.estimatedDays} day{s.estimatedDays === 1 ? "" : "s"} · base{" "}
                <span className="font-mono">{formatNaira(s.basePrice)}</span>
              </p>
              <StatusLine row={s} />
            </div>
            <Button type="button" variant="outline" size="sm" disabled={s.estimatedDays < 2 || s.pricingModel === "QUOTE"} onClick={() => setEditing(s)}>
              <LuPencil className="size-4" aria-hidden />
              {s.schedule ? "Edit" : "Set express"}
            </Button>
          </li>
        ))}
      </ul>

      {editing ? (
        <ScheduleDialog
          key={editing.id}
          row={editing}
          others={services.filter((s) => s.id !== editing.id && s.schedule)}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setServices(next);
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function StatusLine({ row }: { row: ExpressServiceRow }) {
  if (row.pricingModel === "QUOTE") return <p className="mt-1 text-[13px] text-muted-foreground">Priced on request: no express.</p>;
  if (row.estimatedDays < 2) return <p className="mt-1 text-[13px] text-muted-foreground">Standard turnaround is too short for express.</p>;
  if (!row.schedule) {
    return (
      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <LuZapOff className="size-3.5" aria-hidden />
        No express{row.legacyFlatFee ? ` (the old flat fee was ${formatNaira(row.legacyFlatFee)})` : ""}
      </p>
    );
  }
  if (row.problems.length) {
    return (
      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-danger">
        <LuCircleAlert className="size-3.5" aria-hidden />
        Needs fixing, so clients cannot pick express: {row.problems[0]}
      </p>
    );
  }
  const min = row.schedule.minDays;
  const last = row.estimatedDays - 1;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-foreground">
      <LuZap className="size-3.5 text-gold" aria-hidden />
      Express {min}–{last} days:{" "}
      <span className="font-mono">+{row.schedule.percents[String(min)]}%</span> at {min} days down to{" "}
      <span className="font-mono">+{row.schedule.percents[String(last)]}%</span> at {last}
    </p>
  );
}

function ScheduleDialog({
  row,
  others,
  onClose,
  onSaved,
}: {
  row: ExpressServiceRow;
  others: ExpressServiceRow[];
  onClose: () => void;
  onSaved: (services: ExpressServiceRow[]) => void;
}) {
  const standard = row.estimatedDays;
  const last = standard - 1;
  const startMin = row.schedule?.minDays ?? Math.max(1, Math.min(last, Math.ceil(standard / 4)));
  const [minDays, setMinDays] = React.useState(startMin);
  // Percent text per day, kept as typed so "12." is not swallowed mid-entry.
  const [texts, setTexts] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    const source = row.schedule ?? generateSchedule({ minDays: startMin, standardDays: standard, percentAtMin: 75, percentAtLast: 5, shape: "linear" });
    for (const [k, v] of Object.entries(source.percents)) out[k] = String(v);
    return out;
  });
  const [fillAtMin, setFillAtMin] = React.useState("75");
  const [fillAtLast, setFillAtLast] = React.useState("5");
  const [shape, setShape] = React.useState<"linear" | "steep">("linear");
  const [copyFrom, setCopyFrom] = React.useState("");
  const [saving, setSaving] = React.useState<"save" | "off" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const days = React.useMemo(() => {
    const list: number[] = [];
    for (let d = minDays; d < standard; d += 1) list.push(d);
    return list;
  }, [minDays, standard]);

  const schedule: ExpressSchedule = React.useMemo(() => {
    const percents: Record<string, number> = {};
    for (const d of days) {
      const t = texts[String(d)];
      if (t != null && t.trim() !== "") percents[String(d)] = Number(t);
    }
    return { minDays, percents };
  }, [days, texts, minDays]);
  const problems = validateSchedule(schedule, standard);
  const badDays = new Set(problems.map((p) => /^Day (\d+)/.exec(p)?.[1]).filter(Boolean) as string[]);

  function fill() {
    const atMin = Number(fillAtMin);
    const atLast = Number(fillAtLast);
    if (!(atMin > 0) || !(atLast > 0) || atLast >= atMin) {
      setError("To fill every day, the percentage at the fewest days must be above the one at the last day, and both above 0.");
      return;
    }
    setError(null);
    const g = generateSchedule({ minDays, standardDays: standard, percentAtMin: atMin, percentAtLast: atLast, shape });
    setTexts(Object.fromEntries(Object.entries(g.percents).map(([k, v]) => [k, String(v)])));
  }

  function copy(id: string) {
    setCopyFrom(id);
    const src = others.find((o) => o.id === id)?.schedule;
    if (!src) return;
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(src.percents)) next[k] = String(v);
    setMinDays(Math.min(Math.max(1, src.minDays), last));
    setTexts(next);
    setError(null);
  }

  async function send(body: { schedule: ExpressSchedule | null }, mode: "save" | "off") {
    setSaving(mode);
    setError(null);
    try {
      const res = await fetch("/api/admin/settings/services/express", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serviceId: row.id, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; services?: ExpressServiceRow[] };
      if (!res.ok || !data.services) throw new Error(data.error ?? "Could not save. Try again.");
      onSaved(data.services);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Express charges: {row.serviceName}</DialogTitle>
          <DialogDescription>
            Standard delivery is {standard} days at {formatNaira(row.basePrice)}. Set the fewest days you can deliver in, then the percentage
            added to the base price for each day up to {last}. A client who picks fewer days pays more; every later day must cost less than the
            one before it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <Field label="Fewest days" hint={`From 1 to ${last}. Clients cannot pick fewer.`}>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={last}
              value={minDays}
              onChange={(e) => {
                const n = Math.round(Number(e.target.value));
                if (Number.isFinite(n)) setMinDays(Math.min(Math.max(1, n), last));
              }}
            />
          </Field>

          <section className="space-y-3 rounded-2xl bg-zone p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <LuWandSparkles className="size-4 text-primary" aria-hidden />
              Fill every day from two ends
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label={`% at ${minDays} days`}>
                <Input type="number" inputMode="decimal" step="0.5" value={fillAtMin} onChange={(e) => setFillAtMin(e.target.value)} />
              </Field>
              <Field label={`% at ${last} days`}>
                <Input type="number" inputMode="decimal" step="0.5" value={fillAtLast} onChange={(e) => setFillAtLast(e.target.value)} />
              </Field>
              <Field label="Steps">
                <Select value={shape} onChange={(e) => setShape(e.target.value as "linear" | "steep")}>
                  <option value="linear">Even steps</option>
                  <option value="steep">Steeper near the fewest days</option>
                </Select>
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={fill}>
                Fill every day
              </Button>
              {others.length ? (
                <div className="flex min-w-0 items-center gap-2">
                  <LuCopy className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <Select aria-label="Copy from another service" value={copyFrom} onChange={(e) => copy(e.target.value)} className="h-10">
                    <option value="">Copy from another service…</option>
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.serviceName} ({o.estimatedDays} days)
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
            </div>
            <p className="text-[13px] text-muted-foreground">Filling writes every row below; you can then change any single day by hand.</p>
          </section>

          <div>
            <div className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-x-3 px-1 pb-2 text-[12px] text-muted-foreground">
              <span className="meta-label">Delivered in</span>
              <span className="meta-label">% of base price</span>
              <span className="meta-label text-right">Client pays extra</span>
            </div>
            <ul className="divide-y divide-border/50">
              {days.map((d) => {
                const key = String(d);
                const p = Number(texts[key]);
                const extra = Number.isFinite(p) && p > 0 ? roundTo100((row.basePrice * p) / 100) : null;
                const bad = badDays.has(key);
                return (
                  <li key={key} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-x-3 py-1.5">
                    <label htmlFor={`day-${key}`} className="text-sm text-foreground">
                      {d} day{d === 1 ? "" : "s"}
                    </label>
                    <Input
                      id={`day-${key}`}
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      min={0}
                      value={texts[key] ?? ""}
                      aria-invalid={bad || undefined}
                      className={cn("h-11", bad && "ring-2 ring-danger/60")}
                      onChange={(e) => setTexts((t) => ({ ...t, [key]: e.target.value }))}
                    />
                    <span className="min-w-[6.5rem] text-right font-mono text-sm tabular-nums text-foreground">
                      {extra != null ? `+${formatNaira(extra)}` : "—"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          {problems.length ? (
            <div className="flex items-start gap-2 rounded-2xl bg-danger/10 p-3 text-sm text-danger" role="alert">
              <LuCircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {problems.length} to fix before saving: {problems.slice(0, 3).join(" · ")}
                {problems.length > 3 ? ` · and ${problems.length - 3} more` : ""}
              </span>
            </div>
          ) : null}
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            {row.schedule ? (
              <Button type="button" variant="ghost" disabled={saving != null} onClick={() => send({ schedule: null }, "off")}>
                {saving === "off" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuZapOff className="size-4" aria-hidden />}
                Turn express off
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={onClose} disabled={saving != null}>
                Cancel
              </Button>
              <Button type="button" disabled={saving != null || problems.length > 0} onClick={() => send({ schedule }, "save")}>
                {saving === "save" ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuZap className="size-4" aria-hidden />}
                Save express charges
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
