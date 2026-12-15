"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LuCheck, LuLoaderCircle } from "react-icons/lu";
import { leftInWords, runDuration, runProgress, type RunTiming } from "@/lib/generation/run-progress";
import { cn } from "@/lib/utils";
import { ProgressBar } from "./ProgressBar";

const TEXT = {
  label: "Progress",
  longer: "taking longer than usual",
  leave: "You can leave this page. You will be told when it is ready.",
} as const;

/**
 * The page around a card is drawn on the server, so when a run starts or ends this asks for it again:
 * "What happens now" at the top then says the next step without anybody reloading.
 */
export function useRefreshWhen(key: string | null) {
  const router = useRouter();
  const last = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (key === null) return;
    if (last.current !== null && last.current !== key) router.refresh();
    last.current = key;
  }, [key, router]);
}

/** A writing run as a percentage, its stages, the time so far and about how long is left. */
export function RunProgress({ timing, stages, current, note, warn }: { timing: RunTiming; stages: string[]; current: number; note?: string | null; warn?: string | null }) {
  // The server's clock, carried on with this device's own ticking.
  const [offset, setOffset] = React.useState(0);
  const [now, setNow] = React.useState(() => Date.parse(timing.serverNow));
  React.useEffect(() => setOffset(Date.parse(timing.serverNow) - Date.now()), [timing.serverNow]);
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(t);
  }, [offset]);

  const view = runProgress(timing, now);
  const high = React.useRef({ run: "", percent: 0 });
  if (high.current.run !== timing.startedAt) high.current = { run: timing.startedAt, percent: 0 };
  high.current.percent = Math.max(high.current.percent, view.percent);
  const percent = high.current.percent;

  return (
    <div className="space-y-3 rounded-xl bg-zone p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground" role="status">
        <LuLoaderCircle className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
        {note ?? stages[current]}
      </p>
      <div className="flex max-w-xl items-center gap-3">
        <ProgressBar value={percent} label={TEXT.label} tone={warn ? "gold" : "primary"} className="flex-1" />
        <span className="w-11 shrink-0 text-right font-mono text-sm font-medium tabular-nums text-foreground">{percent}%</span>
      </div>
      <p className="text-[13px] text-muted-foreground">
        <span className="font-mono tabular-nums">{runDuration(view.elapsedMs)}</span> so far · {view.leftMs === null ? TEXT.longer : leftInWords(view.leftMs)}
      </p>
      {stages.length > 1 ? (
        <ol className="space-y-1 text-[13px]">
          {stages.map((s, i) => (
            <li key={s} className={cn("flex items-center gap-2", i === current ? "font-medium text-foreground" : "text-muted-foreground")} aria-current={i === current ? "step" : undefined}>
              {i < current ? <LuCheck className="size-3.5 shrink-0 text-primary" aria-hidden /> : <span aria-hidden className={cn("mx-1 size-1.5 shrink-0 rounded-full", i === current ? "bg-primary" : "bg-foreground/20")} />}
              {s}
            </li>
          ))}
        </ol>
      ) : null}
      {warn ? <p className="text-[13px] text-gold">{warn}</p> : null}
      <p className="text-[13px] text-muted-foreground">{TEXT.leave}</p>
    </div>
  );
}
