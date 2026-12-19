"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import dynamic from "next/dynamic";
import Link from "next/link";
import { LuEye, LuInfo, LuPencil, LuX } from "react-icons/lu";
import { OLDER_VERSION_TEXT } from "@/lib/documents/edit-rules";
import { isEditable, viewerKind } from "@/lib/documents/viewer-kinds";

const DocumentReader = dynamic(() => import("./DocumentReader").then((m) => m.DocumentReader), { ssr: false });

/**
 * Opens a document over the page, full screen, with Download inside it. Sits beside a Download link and reads
 * the same address. `fileName`, when known, hides it for types HQ has no reader for (ZIP, old Office files).
 */
export function ViewLink({
  href,
  title,
  fileName,
  className,
  children,
  actions,
  editHref,
  older,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title" | "onClick" | "type"> & {
  href: string;
  title: string;
  fileName?: string | null;
  /** Extra buttons for the viewer's bar. */
  actions?: React.ReactNode;
  /** This version may be edited by the viewer (lib/documents/edit-rules.ts documentAccess): Edit in the bar. */
  editHref?: string | null;
  /** An older version: the viewer says it is view only. */
  older?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  if (fileName && !viewerKind(fileName)) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} {...rest}>
        {children ?? (
          <>
            <LuEye className="size-4 shrink-0" aria-hidden />
            View
          </>
        )}
      </button>
      {open ? <DocumentViewer href={href} title={title} fileName={fileName} actions={actions} editHref={editHref && (!fileName || isEditable(fileName)) ? editHref : null} older={older} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The full-screen viewer. The phone's Back button closes it and leaves the page underneath where it was. */
export function DocumentViewer({
  href,
  title,
  fileName,
  actions,
  editHref,
  older,
  onClose,
}: {
  href: string;
  title: string;
  fileName?: string | null;
  actions?: React.ReactNode;
  editHref?: string | null;
  older?: boolean;
  onClose: () => void;
}) {
  const close = React.useRef(onClose);
  close.current = onClose;
  const pushed = React.useRef(false);

  React.useEffect(() => {
    if (!pushed.current) {
      pushed.current = true;
      window.history.pushState({ ...window.history.state, hqViewer: true }, "");
    }
    const back = () => close.current();
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  // Closing with the button or Escape goes back through the same entry, so none is left behind.
  const dismiss = () => (window.history.state?.hqViewer ? window.history.back() : close.current());

  // The page underneath must not scroll while the viewer covers it. Radix's own modal scroll lock is NOT used:
  // it swallowed the wheel and touch scrolling of the Word and PowerPoint readers, so a document could not be
  // scrolled at all (founder, 19 Dec). The editor screen has no such lock, which is why editing scrolled.
  React.useEffect(() => {
    const body = document.body.style;
    const before = body.overflow;
    body.overflow = "hidden";
    return () => {
      body.overflow = before;
    };
  }, []);

  const keepOpen = (event: Event) => event.preventDefault();

  return (
    <DialogPrimitive.Root open modal={false} onOpenChange={(open) => (open ? null : dismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          aria-modal="true"
          onPointerDownOutside={keepOpen}
          onInteractOutside={keepOpen}
          onFocusOutside={keepOpen}
          className="fixed inset-0 z-modal flex flex-col overscroll-contain bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {older ? (
            <p className="flex shrink-0 items-start gap-2 bg-zone px-3 py-2 text-[13px] text-muted-foreground">
              <LuInfo className="mt-0.5 size-4 shrink-0" aria-hidden />
              {OLDER_VERSION_TEXT}
            </p>
          ) : null}
          <DocumentReader
            href={href}
            title={title}
            fileName={fileName}
            className="min-h-0 flex-1"
            actions={
              <>
                {actions}
                {editHref ? (
                  <Link
                    href={editHref}
                    title="Edit in HQ"
                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <LuPencil className="size-4" aria-hidden />
                    <span className="hidden sm:inline">Edit</span>
                  </Link>
                ) : null}
                <DialogPrimitive.Close aria-label="Close" title="Close" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <LuX className="size-5" aria-hidden />
                </DialogPrimitive.Close>
              </>
            }
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
