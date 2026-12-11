"use client";

import * as React from "react";
import { LuCopy, LuEye } from "react-icons/lu";
import { Button } from "@/components/ui/button";

/** Open or copy an online questionnaire's preview link (nothing answered there is saved). */
export function PreviewLink({ path, openLabel, copyLabel, hint }: { path: string; openLabel: string; copyLabel: string; hint: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={path}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-card px-3 text-sm font-semibold text-primary shadow-soft"
        >
          <LuEye className="size-4" aria-hidden />
          {openLabel}
        </a>
        <Button
          variant="outline"
          size="sm"
          className="min-h-10"
          onClick={async () => {
            await navigator.clipboard.writeText(`${window.location.origin}${path}`).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <LuCopy className="size-4" aria-hidden />
          {copied ? "Copied" : copyLabel}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
