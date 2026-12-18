"use client";

import * as React from "react";
import { LuChevronDown, LuDownload } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { formatOptions, withFormat, type DownloadFormat } from "@/lib/documents/download-formats";
import { cn } from "@/lib/utils";

/**
 * The format picker (founder, 18 Dec 2026): a small dropdown beside the Download button of an APPROVED
 * document, set to its editable format (.docx, .pptx) with .pdf as the other choice. The server makes
 * and keeps the PDF (src/lib/files/pdf-copies.ts) and refuses it for anything not approved, so this
 * control is only an offer. A file with nothing to choose (a PDF already) gets the plain button.
 *
 * variant "icon": the square download icon used at the end of file rows.
 * variant "button": a labelled Download button (the client's documents, the joined chapters).
 */
export function DownloadWithFormat({
  href,
  fileName,
  title,
  variant = "icon",
  label = "Download",
  buttonClassName,
  className,
}: {
  href: string;
  /** Decides the choices: the original format first. */
  fileName: string;
  /** What is being downloaded, for screen readers. */
  title: string;
  variant?: "icon" | "button";
  label?: React.ReactNode;
  /** Replaces the default look of the download button. */
  buttonClassName?: string;
  className?: string;
}) {
  const options = formatOptions(fileName);
  const [format, setFormat] = React.useState<DownloadFormat>("original");
  const target = options ? withFormat(href, format) : href;

  const button =
    variant === "icon" ? (
      <DownloadLink
        href={target}
        aria-label={`Download ${title}${format === "pdf" ? " as PDF" : ""}`}
        title={format === "pdf" ? "This PDF isn't ready" : undefined}
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[busy]:[&>svg+svg]:hidden",
          buttonClassName,
        )}
      >
        <LuDownload className="size-4" aria-hidden />
      </DownloadLink>
    ) : (
      <DownloadLink
        href={target}
        aria-label={`Download ${title}${format === "pdf" ? " as PDF" : ""}`}
        title={format === "pdf" ? "This PDF isn't ready" : undefined}
        className={cn(
          "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover data-[busy]:[&>svg+svg]:hidden",
          buttonClassName,
        )}
      >
        <LuDownload className="size-4" aria-hidden />
        {label}
      </DownloadLink>
    );

  if (!options) return <span className={cn("inline-flex shrink-0", className)}>{button}</span>;

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      <span className="relative inline-flex">
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value === "pdf" ? "pdf" : "original")}
          aria-label={`File format for ${title}`}
          className="h-11 min-w-[4.75rem] cursor-pointer appearance-none rounded-lg border border-input-border bg-input pl-2.5 pr-7 font-mono text-[13px] text-foreground transition-colors hover:border-border-hover focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <LuChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </span>
      {button}
    </span>
  );
}
