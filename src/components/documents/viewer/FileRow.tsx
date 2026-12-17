"use client";

import * as React from "react";
import { LuDownload } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { viewerKind } from "@/lib/documents/viewer-kinds";
import { cn } from "@/lib/utils";
import { ViewLink } from "./ViewLink";

/**
 * One file in a list: the row opens it in HQ, the icon at its end downloads it. A type HQ has no reader for
 * downloads from the row itself, as before.
 */
export function FileRow({ href, title, fileName, className, children, extra }: { href: string; title: string; fileName: string; className?: string; children: React.ReactNode; /** More buttons after Download, such as Edit. */ extra?: React.ReactNode }) {
  if (!viewerKind(fileName))
    return (
      <div className="flex items-center gap-1">
        <DownloadLink href={href} className={cn(className, "min-w-0 flex-1")} aria-label={`Download ${title}`}>
          {children}
        </DownloadLink>
        {extra}
      </div>
    );
  return (
    <div className="flex items-center gap-1">
      <ViewLink href={href} title={title} fileName={fileName} className={cn(className, "min-w-0 flex-1 text-left")}>
        {children}
      </ViewLink>
      <DownloadIcon href={href} title={title} />
      {extra}
    </div>
  );
}

export function DownloadIcon({ href, title, className }: { href: string; title: string; className?: string }) {
  return (
    <DownloadLink
      href={href}
      aria-label={`Download ${title}`}
      className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[busy]:[&>svg+svg]:hidden", className)}
    >
      <LuDownload className="size-4" aria-hidden />
    </DownloadLink>
  );
}
