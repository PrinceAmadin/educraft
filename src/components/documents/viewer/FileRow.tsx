"use client";

import * as React from "react";
import { LuDownload } from "react-icons/lu";
import { DownloadLink } from "@/components/shared/DownloadLink";
import { isEditable, viewerKind } from "@/lib/documents/viewer-kinds";
import { cn } from "@/lib/utils";
import { EditLink } from "@/components/documents/editor/EditLink";
import { DownloadWithFormat } from "@/components/documents/DownloadWithFormat";
import { ViewLink } from "./ViewLink";

/**
 * One file in a list: the row opens it in HQ, the icon at its end downloads it. A type HQ has no reader for
 * downloads from the row itself, as before.
 */
export function FileRow({
  href,
  title,
  fileName,
  className,
  children,
  extra,
  editHref,
  older,
  approved,
}: {
  href: string;
  title: string;
  fileName: string;
  className?: string;
  children: React.ReactNode;
  /** More buttons after Download. */
  extra?: React.ReactNode;
  /** This file may be edited here (documentAccess): a pencil after Download, and Edit inside the viewer. */
  editHref?: string | null;
  /** An older version: view only, and the viewer says so. */
  older?: boolean;
  /** An approved document: its download offers the format picker (.docx / .pdf). */
  approved?: boolean;
}) {
  const edit = editHref && isEditable(fileName) ? editHref : null;
  const editIcon = edit ? <EditLink href={edit} title={title} fileName={fileName} /> : null;
  if (!viewerKind(fileName))
    return (
      <div className="flex items-center gap-1">
        <DownloadLink href={href} className={cn(className, "min-w-0 flex-1")} aria-label={`Download ${title}`}>
          {children}
        </DownloadLink>
        {editIcon}
        {extra}
      </div>
    );
  return (
    <div className="flex items-center gap-1">
      <ViewLink href={href} title={title} fileName={fileName} editHref={edit} older={older} className={cn(className, "min-w-0 flex-1 text-left")}>
        {children}
      </ViewLink>
      <DownloadIcon href={href} title={title} fileName={approved ? fileName : undefined} />
      {editIcon}
      {extra}
    </div>
  );
}

/** `fileName` set = an approved document: the format picker sits beside the icon (DownloadWithFormat). */
export function DownloadIcon({ href, title, className, fileName }: { href: string; title: string; className?: string; fileName?: string }) {
  if (fileName) return <DownloadWithFormat href={href} title={title} fileName={fileName} buttonClassName={className} />;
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
