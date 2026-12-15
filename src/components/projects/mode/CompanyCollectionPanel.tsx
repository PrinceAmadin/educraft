"use client";

import * as React from "react";
import { LuBuilding2, LuCircleCheck, LuCopy, LuDownload, LuFileSearch, LuLoaderCircle, LuSquare, LuTriangleAlert, LuX } from "react-icons/lu";
import { DataFilesPicker } from "@/components/files/DataFilesPicker";
import { Button } from "@/components/ui/button";
import { REPORT_TARGET } from "@/lib/files/paths";
import type { UploadedRef } from "@/lib/files/upload-client";
import type { CollectionView } from "@/lib/services/company-collection";
import type { SecondaryDataStatus } from "@/lib/services/secondary-data";

const POLL_MS = 10_000;
const HEADING: Record<string, string> = {
  WAITING_FILES: "Upload the companies' annual reports",
  PLANNING: "Finding the companies' annual reports",
  COLLECTING: "Reading the companies' accounts",
  READY: "Company figures ready to check",
  STOPPED: "Collection stopped",
  FAILED: "The company figures could not be collected",
};

/**
 * A study of listed companies: the figures being read from their audited
 * accounts, how complete each variable is, and the person's "Use this data".
 * Nothing is written from the figures until someone presses it.
 */
export function CompanyCollectionPanel({
  collection,
  endpoint,
  uploadEndpoint,
  onStatus,
  onRefresh,
}: {
  collection: CollectionView;
  endpoint: string;
  /** Where an annual report (PDF) goes. */
  uploadEndpoint: string;
  onStatus: (status: SecondaryDataStatus) => void;
  onRefresh: () => Promise<void>;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [refs, setRefs] = React.useState<UploadedRef[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [round, setRound] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const running = collection.status === "PLANNING" || collection.status === "COLLECTING";
  const canUse = (collection.status === "READY" || collection.status === "STOPPED") && collection.coverage.some((c) => c.filled > 0);

  const cells = collection.coverage.reduce((n, c) => n + c.rows, 0);
  const share = cells ? Math.round((100 * collection.coverage.reduce((n, c) => n + c.filled, 0)) / cells) : 0;

  const refresh = React.useRef(onRefresh);
  refresh.current = onRefresh;
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh.current();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [running]);

  async function act(body: { action: "use" | "stop" } | { action: "add"; files: UploadedRef[] } | { action: "remove"; id: number }) {
    setBusy(body.action === "remove" ? `remove${body.id}` : body.action);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const answer = await res.json().catch(() => null);
      if (!res.ok) setError(answer?.error ?? "That didn't work. Try again.");
      else {
        onStatus(answer as SecondaryDataStatus);
        if (body.action === "add") {
          setRefs([]);
          setRound((n) => n + 1);
        }
      }
    } catch {
      setError("Could not reach EduCraft. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 border-t border-border/60 pt-4" aria-live="polite">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {running ? <LuLoaderCircle className="size-4 animate-spin text-primary" aria-hidden /> : <LuBuilding2 className="size-4 text-primary" aria-hidden />}
          {HEADING[collection.status] ?? "Company figures"}
        </p>
        {collection.total ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-mono tabular-nums">
              {collection.read} of {collection.total}
            </span>{" "}
            annual reports read, {collection.companies.length} companies.
          </p>
        ) : null}
        {collection.finds && collection.read ? (
          <p className="text-sm text-muted-foreground">
            {[
              collection.found.website ? `${collection.found.website} from the companies' websites` : null,
              collection.found.shared ? `${collection.found.shared} already read for other projects` : null,
              collection.found.upload ? `${collection.found.upload} uploaded here` : null,
            ]
              .filter(Boolean)
              .join(", ")}
            .
          </p>
        ) : null}
        {collection.note ? <p className={`text-sm ${collection.status === "FAILED" ? "text-danger" : "text-muted-foreground"}`}>{collection.note}</p> : null}
      </div>

      {collection.total ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-border/60" role="progressbar" aria-label="Annual reports read" aria-valuemin={0} aria-valuemax={collection.total} aria-valuenow={collection.read}>
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${Math.round((100 * collection.read) / collection.total)}%` }} />
        </div>
      ) : null}

      {collection.finds && !running && (collection.missing.length || collection.refusedSites.length) ? (
        <div className="space-y-2 text-sm">
          <p className="font-medium text-foreground">Reports still needed ({collection.missing.reduce((n, m) => n + m.years.length, 0)})</p>
          <ul className="space-y-1 text-muted-foreground">
            {collection.missing.map((m) => (
              <li key={m.company}>
                <span className="text-foreground">{m.company}:</span> {m.years.join(", ")}
              </li>
            ))}
          </ul>
          {collection.refusedSites.map((r) => (
            <p key={r} className="text-gold">
              {r}
            </p>
          ))}
          {collection.clientRequest ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(collection.clientRequest!)
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2_500);
                  })
                  .catch(() => setError("Could not copy. Select the list and copy it by hand."));
              }}
            >
              {copied ? <LuCircleCheck aria-hidden /> : <LuCopy aria-hidden />}
              {copied ? "Copied" : "Copy a request for the client"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {collection.takesFiles ? (
        <div className="space-y-3">
          <DataFilesPicker key={round} id="company-reports" purpose="report" endpoint={uploadEndpoint} targetId={REPORT_TARGET} label="Choose annual reports (PDF)" max={20} onChange={setRefs} onBusyChange={setUploading} />
          {refs.length ? (
            <Button type="button" onClick={() => void act({ action: "add", files: refs })} disabled={uploading || busy !== null}>
              {busy === "add" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuFileSearch aria-hidden />}
              {uploading ? "Uploading…" : `Read ${refs.length} ${refs.length === 1 ? "report" : "reports"}`}
            </Button>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {collection.finds
              ? "Upload only the reports still needed. EduCraft works out the company and the year by itself, and keeps what it reads for later projects."
              : "Upload one report for each company and year of the study, and for the year before it starts. A report also gives most of the figures for the year before its own, so a missing year can often be covered by the next report. EduCraft works out the company and the year by itself."}
          </p>
        </div>
      ) : null}

      {collection.files.length ? (
        <details className="text-sm" open={collection.files.some((f) => f.state === "failed")}>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">Annual reports uploaded ({collection.files.length})</summary>
          <ul className="divide-y divide-border/60">
            {collection.files.map((f) => (
              <li key={f.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-foreground">{f.company ? `${f.company}, ${f.year}` : f.name}</p>
                  <p className={`break-words text-xs ${f.state === "failed" ? "text-danger" : "text-muted-foreground"}`}>{f.error ?? (f.state === "read" ? `Read · ${f.name}` : "Waiting to be read")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void act({ action: "remove", id: f.id })}
                  disabled={busy !== null}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  aria-label={`Remove ${f.company ? `${f.company} ${f.year}` : f.name}`}
                >
                  {busy === `remove${f.id}` ? <LuLoaderCircle className="size-4 animate-spin" aria-hidden /> : <LuX className="size-4" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!collection.takesFiles && collection.companies.length ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">Companies in the sample</summary>
          <p className="text-muted-foreground">{collection.companies.join(", ")}</p>
          {collection.leftOut.length ? <p className="mt-2 text-muted-foreground">Left out, mostly for missing years: {collection.leftOut.join(", ")}.</p> : null}
          <p className="mt-2 text-muted-foreground">Chapter 3 must describe this sample. To use other companies, supply the data with the template.</p>
        </details>
      ) : null}

      {collection.read && collection.coverage.length ? (
        <ul className="divide-y divide-border/60">
          {collection.coverage.map((c) => (
            <li key={c.symbol} className="flex items-baseline gap-4 py-2 text-sm">
              <span className="w-20 shrink-0 break-words font-mono font-semibold text-foreground">{c.symbol}</span>
              <span className="min-w-0 flex-1 text-foreground">{c.name}</span>
              <span className={`shrink-0 font-mono text-xs tabular-nums ${c.filled < c.rows ? "text-gold" : "text-muted-foreground"}`}>
                {c.filled} of {c.rows}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {!running && (collection.warnings.length || collection.unread.length) ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-gold">
            <LuTriangleAlert className="size-4 shrink-0" aria-hidden />
            {collection.warnings.length + collection.unread.length} to check
          </summary>
          <ul className="list-disc space-y-1 pl-5 text-foreground">
            {[...collection.warnings, ...collection.unread].map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {canUse && share < 70 ? <p className="text-sm text-gold">Only {share}% of the figures are here. Chapter 4 cannot test the model well with the rest missing: upload more reports first.</p> : null}

      {error ? (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {canUse ? (
          <Button type="button" onClick={() => void act({ action: "use" })} disabled={busy !== null}>
            {busy === "use" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuCircleCheck aria-hidden />}
            Use this data
          </Button>
        ) : null}
        {collection.read ? (
          <a href={endpoint} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none">
            <LuDownload className="size-4" aria-hidden />
            Figures with their pages (CSV)
          </a>
        ) : null}
        {running ? (
          <Button type="button" variant="outline" onClick={() => void act({ action: "stop" })} disabled={busy !== null}>
            {busy === "stop" ? <LuLoaderCircle className="animate-spin" aria-hidden /> : <LuSquare aria-hidden />}
            Stop
          </Button>
        ) : null}
      </div>
    </div>
  );
}
