"use client";

import * as React from "react";

/**
 * Forms that keep what the client typed (founder, 8 Dec 2026): a phone that
 * discards a backgrounded tab, a reload, or a client who leaves and comes back
 * finds the form where they left it, on the same step.
 *
 * Kept in this browser only (localStorage, `ec:draft:<key>`), for 14 days, and
 * never the password or the terms box. A finished order clears every draft
 * (`clearAllFormDrafts`, on the success page). Uploaded files survive as the
 * links they already are.
 *
 * 10 Dec 2026 (founder): a reload must lose nothing, the password included, and
 * land on the same step at the same place on the page. The password is kept in
 * sessionStorage (`ec:draftpw:<key>`), which survives a reload or a phone
 * dropping the tab but dies with the tab, so it never sits in a shared browser
 * for days. Each step's scroll position is kept with the draft. The payment
 * link token is kept too: a client who comes back on a plain address is sent
 * back to their own link instead of a pay-first form.
 */

export const DRAFT_PREFIX = "ec:draft:";
export const DRAFT_DAYS = 14;
/** Never written to the browser, whatever the form. */
export const DRAFT_NEVER_KEEP = ["password", "passwordConfirm", "agreeTerms", "couponCode"] as const;
export const DRAFT_PW_PREFIX = "ec:draftpw:";

export interface StoredDraft<T> {
  v: 1;
  at: number;
  step: number;
  values: Partial<T>;
  /** A password was typed (kept for this tab only, see `readDraftPassword`). */
  needsPassword?: boolean;
  /** Where the page was scrolled to on each step, by step index. */
  scroll?: Record<string, number>;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Drops what is never kept, and the empty values that would only clutter the store. */
export function draftValues<T extends Record<string, unknown>>(values: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if ((DRAFT_NEVER_KEEP as readonly string[]).includes(k)) continue;
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export function readDraft<T>(key: string, now = Date.now()): StoredDraft<T> | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(DRAFT_PREFIX + key);
    if (!raw) return null;
    const d = JSON.parse(raw) as StoredDraft<T>;
    if (d?.v !== 1 || typeof d.at !== "number" || !d.values || typeof d.values !== "object") return null;
    if (now - d.at > DRAFT_DAYS * 86_400_000) {
      store.removeItem(DRAFT_PREFIX + key);
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

export function writeDraft<T>(
  key: string,
  step: number,
  values: Partial<T>,
  needsPassword = false,
  scroll?: Record<string, number>
): void {
  const store = storage();
  if (!store) return;
  try {
    const d: StoredDraft<T> = {
      v: 1,
      at: Date.now(),
      step,
      values,
      ...(needsPassword ? { needsPassword } : {}),
      ...(scroll && Object.keys(scroll).length ? { scroll } : {}),
    };
    store.setItem(DRAFT_PREFIX + key, JSON.stringify(d));
  } catch {
    // Full or blocked storage: the form simply is not kept.
  }
}

export function clearDraft(key: string): void {
  try {
    storage()?.removeItem(DRAFT_PREFIX + key);
  } catch {
    // nothing to do
  }
  clearDraftPassword(key);
}

function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export interface DraftPassword {
  password: string;
  passwordConfirm: string;
}

/** The password typed on this form, for this tab only (gone when the tab closes). */
export function readDraftPassword(key: string): DraftPassword | null {
  try {
    const raw = tabStorage()?.getItem(DRAFT_PW_PREFIX + key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<DraftPassword>;
    if (typeof d.password !== "string" || !d.password) return null;
    return { password: d.password, passwordConfirm: typeof d.passwordConfirm === "string" ? d.passwordConfirm : "" };
  } catch {
    return null;
  }
}

export function writeDraftPassword(key: string, pw: DraftPassword): void {
  const store = tabStorage();
  if (!store) return;
  try {
    if (!pw.password && !pw.passwordConfirm) store.removeItem(DRAFT_PW_PREFIX + key);
    else store.setItem(DRAFT_PW_PREFIX + key, JSON.stringify(pw));
  } catch {
    // Blocked storage: the password is typed again after a reload.
  }
}

export function clearDraftPassword(key: string): void {
  try {
    tabStorage()?.removeItem(DRAFT_PW_PREFIX + key);
  } catch {
    // nothing to do
  }
}

/** Every kept form in this browser: run once an order has gone through. */
export function clearAllFormDrafts(): void {
  const store = storage();
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k?.startsWith(DRAFT_PREFIX)) keys.push(k);
    }
    for (const k of keys) store.removeItem(k);
  } catch {
    // nothing to do
  }
  const tab = tabStorage();
  if (!tab) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < tab.length; i++) {
      const k = tab.key(i);
      if (k?.startsWith(DRAFT_PW_PREFIX)) keys.push(k);
    }
    for (const k of keys) tab.removeItem(k);
  } catch {
    // nothing to do
  }
}

/**
 * Saves `snapshot()` under `key` whenever `deps` change (throttled), and hands
 * back the draft found on first load. `key` null switches it off.
 */
export function useDraftAutosave<T>(
  key: string | null,
  snapshot: () => { step: number; values: Partial<T>; needsPassword?: boolean; scroll?: Record<string, number> },
  deps: React.DependencyList,
  waitMs = 500
): void {
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = React.useRef(snapshot);
  latest.current = snapshot;
  React.useEffect(() => {
    if (!key) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const s = latest.current();
      writeDraft<T>(key, s.step, s.values, s.needsPassword, s.scroll);
    }, waitMs);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);
  // Leaving the page: write at once, not after the wait.
  React.useEffect(() => {
    if (!key) return;
    const flush = () => {
      const s = latest.current();
      writeDraft<T>(key, s.step, s.values, s.needsPassword, s.scroll);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [key]);
}
