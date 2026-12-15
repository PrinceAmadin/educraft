"use client";

import * as React from "react";
import { LuChevronDown, LuSigma } from "react-icons/lu";
import type { SecondaryDataResponse } from "@/lib/services/secondary-data";

/** The regression and test tables EduCraft computed from the dataset, exactly as Chapter 4 is given them. */
export function EstimationResultsPanel({ estimation, note }: { estimation: SecondaryDataResponse["estimation"]; note: string | null }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  if (!estimation) return note ? <p className="text-sm text-muted-foreground">No estimation results: {note}</p> : null;
  return (
    <div className="space-y-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm font-semibold text-foreground">
        <span className="flex items-center gap-2">
          <LuSigma className="size-4 text-primary" aria-hidden />
          Estimation results ({estimation.tables.length} {estimation.tables.length === 1 ? "table" : "tables"})
        </span>
        <LuChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="space-y-6">
          <p className="text-sm text-muted-foreground">Computed by EduCraft from this dataset. Chapter 4 reports these figures exactly.</p>
          {estimation.tables.map((t) => (
            <ResultTable key={t.title} title={t.title} text={t.text} />
          ))}
          {estimation.notes.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {estimation.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The table text is "a | b | c" lines, a --- line, then rows; a line without bars is a note under it. */
function ResultTable({ title, text }: { title: string; text: string }) {
  const lines = text.split("\n");
  const rows = lines.filter((l) => l.includes(" | ") && !/^-{3}/.test(l)).map((l) => l.split(" | "));
  const under = lines.filter((l) => !l.includes(" | "));
  const [head, ...body] = rows;
  if (!head) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full min-w-max text-left text-xs">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" className="whitespace-nowrap py-2 pr-5 font-medium text-muted-foreground">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {body.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`py-2 pr-5 text-foreground ${j && /^-?[\d.]/.test(c) ? "whitespace-nowrap font-mono tabular-nums" : j ? "max-w-72" : "font-medium"}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {under.map((u) => (
        <p key={u} className="text-xs text-muted-foreground">
          {u}
        </p>
      ))}
    </div>
  );
}
