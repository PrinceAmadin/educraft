"use client";

import * as React from "react";
import type { LiveEvent } from "@/lib/connect/events";

/**
 * EduCraft Connect in the browser: one connection per signed-in screen (LiveUpdates), heard by any component through
 * `useLive`. While it is connected, screens poll slowly as a safety net; when it drops they poll as before.
 */

const handlers = new Set<(e: LiveEvent) => void>();
const watchers = new Set<(connected: boolean) => void>();
let connected = false;

export function emitLive(event: LiveEvent): void {
  for (const h of [...handlers]) {
    try {
      h(event);
    } catch {
      /* one screen's failure never stops another */
    }
  }
}

export function setLiveConnected(next: boolean): void {
  if (next === connected) return;
  connected = next;
  for (const w of [...watchers]) w(next);
}

/** Run `handler` for each live event; the latest handler is always the one called. */
export function useLive(handler: (e: LiveEvent) => void): void {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => {
    const h = (e: LiveEvent) => ref.current(e);
    handlers.add(h);
    return () => {
      handlers.delete(h);
    };
  }, []);
}

export function useLiveConnected(): boolean {
  const [value, setValue] = React.useState(connected);
  React.useEffect(() => {
    setValue(connected);
    watchers.add(setValue);
    return () => {
      watchers.delete(setValue);
    };
  }, []);
  return value;
}

/** Calls `fn` at most once per `ms` after a burst of events (several changes at once refresh once). */
export function useDebounced(fn: () => void, ms = 400): () => void {
  const ref = React.useRef(fn);
  ref.current = fn;
  const timer = React.useRef<number | null>(null);
  React.useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);
  return React.useCallback(() => {
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      ref.current();
    }, ms);
  }, [ms]);
}
