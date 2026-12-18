"use client";

import * as React from "react";
import { LuCheck, LuCopy } from "react-icons/lu";

/**
 * Copies one value (an account number, an amount) so the client pastes it
 * into their bank app instead of typing it. Shows "Copied" for a moment.
 */
export function CopyValueButton({ value, what }: { value: string; /** Read out by screen readers: "Copy account number". */ what: string }) {
  const [copied, setCopied] = React.useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard blocked (older phones, in-app browsers): a hidden textarea still copies.
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${what} copied` : `Copy ${what}`}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
    >
      {copied ? <LuCheck className="size-4 text-success" aria-hidden /> : <LuCopy className="size-4" aria-hidden />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}
