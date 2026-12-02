"use client";

import * as React from "react";
import { LuTimer } from "react-icons/lu";
import { formatDuration, reportTiming, type TimingInput } from "@/lib/generation/report-timing";
import { formatDateTime } from "@/lib/utils";

/**
 * How long HQ has taken to write this report, live, and the time each chapter took (writing,
 * checks, repairs and rewrites; time waiting for the client's data is shown on its own and left
 * out). The figures come from timestamps already stored, so they can be compared report to report.
 */
export function ReportTimer({ input }: { input: TimingInput }) {
  // The server's first render has no "now" to agree on, so the clock starts after hydration.
  const [now, setNow] = React.useState<number | null>(null);
  const timing = now === null ? null : reportTiming(input, now);
  const running = timing?.status === "running" || timing?.status === "queued";
  React.useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  if (!timing || timing.status === "not_started") return null;

  const headline =
    timing.status === "queued"
      ? `In the queue for ${formatDuration(timing.queueMs)}`
      : timing.status === "running"
        ? `${formatDuration(timing.workMs)} so far`
        : `Written in ${formatDuration(timing.workMs)}`;
  const facts = [
    timing.startedAt ? `Started ${formatDateTime(timing.startedAt)}` : null,
    timing.finishedAt ? `Chapters ready ${formatDateTime(timing.finishedAt)}` : null,
    timing.queueMs != null && timing.queueMs >= 60_000 ? `Queue ${formatDuration(timing.queueMs)}` : null,
    timing.waitingForDataMs > 0 ? `Waiting for the client's data ${formatDuration(timing.waitingForDataMs)} (not counted)` : null,
  ].filter(Boolean);
  const perChapter = timing.chapters.filter((c) => c.readyMs != null);

  return (
    <div className="space-y-2" data-report-timer={timing.status}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
        <LuTimer aria-hidden className="size-4 text-primary" />
        <span className="font-medium">{headline}</span>
        {running ? <span className="text-xs text-muted-foreground">(live)</span> : null}
      </p>
      {facts.length ? <p className="text-xs text-muted-foreground">{facts.join(" · ")}</p> : null}
      {perChapter.length ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
          {perChapter.map((c) => (
            <div key={c.chapter} className="flex gap-1.5">
              <dt className="text-muted-foreground">Chapter {c.chapter}</dt>
              <dd className="font-mono tabular-nums text-foreground" title={c.writeMs != null ? `Writing alone: ${formatDuration(c.writeMs)}; the rest is its checks and fixes` : undefined}>
                {formatDuration(c.readyMs)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
